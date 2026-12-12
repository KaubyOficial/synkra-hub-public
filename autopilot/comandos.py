# -*- coding: utf-8 -*-
"""comandos.py — Épico 08 · 08.3. O clique feito no SITE vira a mesma ação que o botão local faz no PC.

O site insere uma linha em `comandos` (só `criado_por, tipo, nome, projeto, item, args`). O trabalhador sem janela:

  1. busca os pendentes, do mais antigo para o mais novo (ordem de `id`);
  2. recusa o que não passa na validação (quem pediu não está em `pessoas`, botão que não existe, texto que começa com
     «-», `titulo_esperado` ausente…) e vence o que esperou mais de 24 h — cada recusa é uma troca CONDICIONAL
     `pendente → erro`, com a mensagem escrita na linha;
  3. PEGA um pedido por vez com `PATCH … ?id=eq.X&status=eq.pendente` (+ `Prefer: return=representation`): só executa se
     voltou EXATAMENTE uma linha. Dois trabalhadores, dois ticks ou um 2º passo nunca executam o mesmo comando;
  4. executa fora do passo do tick (um fio só, um comando por vez, na ordem): `tipo: acao` chama o MESMO
     `acoes.executar` do terminal e da API; `tipo: hub` grava a memória por `tools/comando-hub.ts` (processo curto,
     mesmas rotas do write-back, sem servidor); `tipo: hub` + `nome: config` usa a MESMA função do `PUT /config`;
     `tipo: abrir_link` devolve a URL pública (some em 10 min);
  5. devolve `feito`/`erro` + a mensagem (≤ 500 caracteres, sem segredo e — exceto `abrir_link` — sem URL).

Garantias (decisões da 08.3, detalhe em `docs/nuvem/08-comandos.md`):
  * NUNCA executar duas vezes. O estado local (`estado/comandos-nuvem.json`, gravado ANTES de cada passo) lembra o que foi
    reivindicado, iniciado e entregue. Um comando que ficou `executando` sem ninguém para terminá-lo (PC desligado no
    meio, resposta perdida) vira `erro` «não sei se terminou; confira no hub antes de repetir» — jamais é refeito.
  * Um resultado que a rede não deixou entregar é reenviado depois (o texto está no estado local; nunca uma URL).
  * `executado_em` = a hora (do SERVIDOR) da última mudança de estado feita pelo PC: ao pegar e de novo ao terminar.
  * O vencimento de 24 h e o apagar do link (10 min) usam a hora do servidor (cabeçalho `Date`), não o relógio do PC.
  * Nada aqui derruba o tick nem o batimento: cada comando é isolado e a rodada roda com teto próprio.
"""
from __future__ import annotations

import ipaddress
import json
import logging
import os
import queue
import re
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urlsplit

from . import acoes, arquivo, eventos, nuvem, registro, respostas, segredo, validacao
from .nuvem import Cortado, ErroRede, Http, Passo
from .respostas import RespostaErro

log = logging.getLogger("autopilot.comandos")

# ── tempos ──
INTERVALO_S = 10.0              # a fila é consultada a cada 10 s, ENTRE os ticks também (NFR4: clique executado em ≤ 60 s)
INTERVALO_FALHA_S = 30.0        # rede fora: consulta mais espaçada (nunca bloqueia nada: é um fio à parte)
RODADA_TETO_S = 8.0             # teto total de uma rodada avulsa (conexão pendurada não segura nada)
ENTREGA_TETO_S = 8.0            # teto de uma entrega de resultado feita pelo fio executor
HUB_TETO_S = 25.0               # o processo curto do node (a árvore inteira morre se passar)
SYNC_TETO_S = 4.0
VENCE = timedelta(hours=24)     # «ninguém aprova um item de ontem sem ver»: um pedido que esperou mais que isto vence
LINK_VALE = timedelta(minutes=10)
LINKS_A_CADA_S = 30.0           # de quanto em quanto tempo se apaga o link velho (≤ 10,5 min de vida)
ORFAO = timedelta(hours=1)      # `executando` na nuvem SEM registro local (outro estado/PC): depois disto vira erro
PESSOA_VALE_S = 60.0
RETER_DIAS = 3                  # o estado local guarda o já entregue por tantos dias
SEM_RODADA_RECENTE_S = 3.0      # o passo do tick não repete uma rodada que o fio avulso acabou de fazer

# ── limites ──
LIMITE_LISTA = 30               # pedidos olhados por rodada (um poço de pedidos ruins não trava nem enche a rodada)
MSG_MAX = 500
ARGS_MAX_BYTES = 16_000

# ── textos que o site mostra ──
MSG_VENCEU = "venceu sem o PC ligado"
MSG_NAO_SEI = "não sei se terminou; confira no hub antes de repetir"
MSG_NAO_PEGOU = "o PC perdeu a resposta ao pegar o pedido; nada foi executado — clique de novo"
MSG_DESLIGOU = "o PC desligou antes de começar; nada foi executado — clique de novo"
MSG_LINK_EXPIRADO = "link expirado"
MSG_SO_PC = "esse link só abre no PC"
MSG_LISTA_MUDOU = "a lista mudou desde o clique; recarregue e tente de novo"

TIPOS = ("acao", "hub", "abrir_link")
CAMPOS_ACAO = ("fala", "titulo", "politica", "url", "n", "escopo")
TEXTOS_ACAO = ("fala", "titulo", "politica", "url", "escopo")
#: campos que ELE digita e que o `claude -p` receberia como argumento: um «-» na frente viraria opção (06.4 põe um
#: espaço na frente no caminho local; ONLINE recusamos). Os outros campos já têm regex que não admite «-» na frente.
CAMPOS_SEM_TRACO = ("fala", "titulo")
RE_UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
RE_LINK_NOME = re.compile(r"^[A-Za-z][A-Za-z0-9_]{1,40}$")
RE_HUB_PROJETO = re.compile(r"^[a-z0-9][a-z0-9-]{0,80}$")
RE_TASK_ID = re.compile(r"^([a-z0-9][a-z0-9-]{0,80}):task:(\d{1,5})$")
RE_DATA = re.compile(r"^\d{4}-\d{2}-\d{2}$")
RE_URL_HUB = re.compile(r"^https?://[^\s<>\"']{4,2000}$")
RE_URL_LINK = re.compile(r"^https://[^\s<>\"']{4,500}$")
STATUS_TASK = ("todo", "doing", "done", "blocked")
TIPOS_LINK = ("youtube", "doc", "sheet", "form", "drive", "ac", "site", "repo", "other")
NOMES_HUB = {"task_patch": (("taskId", "titulo_esperado"), ("status", "due")),
             "task_remove": (("taskId", "titulo_esperado"), ()),
             "task_add": (("title",), ("status", "due")),
             "link_add": (("label", "url"), ("type",)),
             "progress_set": (("progress",), ()),
             "config": ((), ("modos", "pausado", "tick_segundos"))}
MSG_HUB_OK = {"task_patch": "tarefa atualizada", "task_remove": "tarefa removida", "task_add": "tarefa adicionada",
              "link_add": "link adicionado", "progress_set": "progresso atualizado"}
#: `localhost` e nomes que só existem dentro de uma rede local
SUFIXOS_LOCAIS = (".local", ".localhost", ".internal", ".lan", ".home", ".corp", ".intranet", ".home.arpa")


class Recusa(Exception):
    """O pedido não passa na validação: a mensagem (em português) vai para a linha, no campo `mensagem`."""


def _relogio_local() -> datetime:
    """O relógio do PC (plano B quando nenhuma resposta do servidor trouxe `Date`). Ponto único para os testes."""
    return datetime.now(timezone.utc)


def _iso_utc(d: datetime) -> str:
    return d.astimezone(timezone.utc).isoformat(timespec="seconds")


def _parse_data(v) -> datetime | None:
    if not isinstance(v, str):
        return None
    try:
        d = datetime.fromisoformat(v.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _q(v: str) -> str:
    return quote(v, safe="")


def _inteiro(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _id_ok(v) -> bool:
    return _inteiro(v) and v > 0


# ══════════════════════════════════════════════════════════════════════════════════════════════════════════
#  validação de UMA linha de `comandos` (pura: nada de rede, nada de disco)
# ══════════════════════════════════════════════════════════════════════════════════════════════════════════
@dataclass
class Pedido:
    id: int
    criado_em: datetime | None
    tipo: str
    nome: str
    projeto: str | None
    item: str | None
    args: dict = field(default_factory=dict)       # já normalizado (acao: {"campos", "escopo"}; hub: os campos aceitos)
    por: str | None = None                          # o NOME de quem pediu (de `pessoas`, não o e-mail)
    por_id: str | None = None


def _texto(v, campo: str, *, max_len: int = 4000, vazio: bool = False) -> str:
    if not isinstance(v, str):
        raise Recusa(f"{campo} tem de ser texto")
    if (not vazio and not v.strip()) or len(v) > max_len:
        raise Recusa(f"{campo} vazio ou longo demais")
    if "\x00" in v:
        raise Recusa(f"{campo} tem um caractere nulo")
    return v


def _sem_marcador_do_bloco(v: str, campo: str) -> str:
    """B-13: texto que vai para o bloco `hub:` da memória do projeto não pode ter quebra de linha nem `<!--`/`-->`: uma linha
    `<!-- hub:end -->` dentro do título cortava o bloco e corrompia o arquivo. (A mesma regra está em `tools/app.ts`.)"""
    if "\n" in v or "\r" in v:
        raise Recusa(f"{campo}: o texto não pode ter quebra de linha")
    if "<!--" in v or "-->" in v:
        raise Recusa(f"{campo}: o texto não pode ter os marcadores «<!--» ou «-->» (eles delimitam o bloco do projeto)")
    return v


def _validar_acao(reg, nome, projeto, item, args: dict) -> dict:
    if not isinstance(projeto, str) or not isinstance(item, str):
        raise Recusa("ação: projeto e item são obrigatórios")
    for k in args:
        if k not in CAMPOS_ACAO:
            raise Recusa(f"campo desconhecido em args: {str(k)[:40]}")
    valores = {k: v for k, v in args.items() if v is not None}
    for k in TEXTOS_ACAO:
        if k in valores and not isinstance(valores[k], str):
            raise Recusa(f"{k} tem de ser texto")
    if "n" in valores and not _inteiro(valores["n"]):
        raise Recusa("n tem de ser número inteiro")
    for k in CAMPOS_SEM_TRACO:
        if k in valores and valores[k].lstrip().startswith("-"):
            raise Recusa(f"{k}: o texto não pode começar com «-» (o comando leria como opção); comece com uma palavra")
    for k in TEXTOS_ACAO:
        if k in valores and "\x00" in valores[k]:
            raise Recusa(f"{k} tem um caractere nulo")
    try:
        campos = validacao.validar_acao(reg, nome, projeto, item, fala=valores.get("fala"), titulo=valores.get("titulo"),
                                        politica=valores.get("politica"), url=valores.get("url"),
                                        escopo=valores.get("escopo"), n=valores.get("n"))
    except RespostaErro as exc:
        raise Recusa(exc.detail) from None
    return {"campos": campos, "escopo": valores.get("escopo")}


def _validar_link(reg, nome, projeto, item, args: dict) -> dict:
    if args:
        raise Recusa("abrir_link não leva args")
    if not isinstance(nome, str) or not RE_LINK_NOME.fullmatch(nome):
        raise Recusa("nome do link inválido")
    if not isinstance(projeto, str) or not validacao.RE_PROJETO.fullmatch(projeto) or projeto not in reg.loops:
        raise Recusa("projeto inválido")
    if not isinstance(item, str) or not validacao.RE_ITEM.fullmatch(item):
        raise Recusa("item inválido")
    return {}


def _data_iso(v, campo: str) -> str:
    if not isinstance(v, str) or not RE_DATA.fullmatch(v):
        raise Recusa(f"{campo} inválido (AAAA-MM-DD)")
    try:
        date.fromisoformat(v)
    except ValueError:
        raise Recusa(f"{campo} inválido (AAAA-MM-DD)") from None
    return v


def _validar_hub(reg, nome, projeto, item, args: dict) -> dict:
    if nome not in NOMES_HUB:
        raise Recusa(f"ajuste desconhecido: {str(nome)[:40]}")
    obrig, opc = NOMES_HUB[nome]
    if item is not None:
        raise Recusa("ajuste do hub não leva item")
    for k in args:
        if k not in obrig + opc:
            raise Recusa(f"campo desconhecido em args: {str(k)[:40]}")
    for k in obrig:
        if k not in args or args[k] is None:
            raise Recusa(f"falta {k}")
    if nome == "config":
        if projeto is not None:
            raise Recusa("config não leva projeto")
        if "tick_segundos" in args:
            raise Recusa("tick_segundos só pode ser mudado no PC")
        out: dict = {}
        if args.get("modos") is not None:
            m = args["modos"]
            if not isinstance(m, dict) or not m:
                raise Recusa("modos tem de ser um objeto {projeto: modo}")
            for p, modo in m.items():
                if not isinstance(p, str) or not isinstance(modo, str) or len(p) > 60 or len(modo) > 60:
                    raise Recusa("modos: projeto e modo são texto")
                if p not in reg.loops:
                    raise Recusa(f"modos: {p[:40]!r} não é um projeto do registro")
                if modo not in registro.MODOS:
                    raise Recusa(f"modos: modo {modo[:40]!r} — use {' | '.join(registro.MODOS)}")
            out["modos"] = dict(m)
        if args.get("pausado") is not None:
            if not isinstance(args["pausado"], bool):
                raise Recusa("pausado tem de ser verdadeiro ou falso")
            out["pausado"] = args["pausado"]
        if not out:
            raise Recusa("config: nada para mudar (modos ou pausado)")
        return out
    # ── ajustes de memória: o projeto é um slug (nunca caminho); quem diz se existe é o node ──
    if not isinstance(projeto, str) or not RE_HUB_PROJETO.fullmatch(projeto):
        raise Recusa("projeto inválido")
    out = {}
    if nome in ("task_patch", "task_remove"):
        tid = args["taskId"]
        m = RE_TASK_ID.fullmatch(tid) if isinstance(tid, str) else None
        if not m or m.group(1) != projeto:
            raise Recusa("taskId inválido (projeto:task:posição)")
        out["taskId"] = tid
        te = args["titulo_esperado"]
        if not isinstance(te, str) or not te.strip() or len(te) > 500 or "\x00" in te:
            raise Recusa("titulo_esperado é obrigatório (o título da tarefa como estava na tela)")
        out["titulo_esperado"] = _sem_marcador_do_bloco(te, "titulo_esperado")
    if nome == "task_patch":
        if args.get("status") is not None:
            if args["status"] not in STATUS_TASK:
                raise Recusa(f"status inválido ({' | '.join(STATUS_TASK)})")
            out["status"] = args["status"]
        if "due" in args:
            out["due"] = None if args["due"] is None else _data_iso(args["due"], "due")
        if "status" not in out and "due" not in out:
            raise Recusa("task_patch: nada para mudar (status ou due)")
    if nome == "task_add":
        out["title"] = _sem_marcador_do_bloco(_texto(args["title"], "title", max_len=300), "title")
        if args.get("status") is not None:
            if args["status"] not in STATUS_TASK:
                raise Recusa(f"status inválido ({' | '.join(STATUS_TASK)})")
            out["status"] = args["status"]
        if args.get("due") is not None:
            out["due"] = _data_iso(args["due"], "due")
    if nome == "link_add":
        out["label"] = _sem_marcador_do_bloco(_texto(args["label"], "label", max_len=200, vazio=True), "label")
        u = args["url"]
        if not isinstance(u, str) or not RE_URL_HUB.fullmatch(u):
            raise Recusa("url inválida (http ou https)")
        out["url"] = u
        if args.get("type") is not None:
            if args["type"] not in TIPOS_LINK:
                raise Recusa(f"type inválido ({' | '.join(TIPOS_LINK)})")
            out["type"] = args["type"]
    if nome == "progress_set":
        p = args["progress"]
        if p != "auto" and not (_inteiro(p) and 0 <= p <= 100):
            raise Recusa('progress inválido (inteiro de 0 a 100 ou "auto")')
        out["progress"] = p
    return out


def validar_linha(linha: dict, reg, por: str | None) -> Pedido:
    """Uma linha de `comandos` → `Pedido`, ou `Recusa`. Confere o TIPO de cada valor (o `CHECK` do banco não basta:
    quem confia só nele executa o que o banco deixou passar). `por` = o nome de `pessoas` (None = não existe)."""
    if por is None:
        raise Recusa("quem pediu não está cadastrado em «pessoas»")
    tipo, nome, projeto, item = linha.get("tipo"), linha.get("nome"), linha.get("projeto"), linha.get("item")
    args = linha.get("args")
    if tipo not in TIPOS:
        raise Recusa("tipo de comando desconhecido")
    if not isinstance(nome, str) or not nome or len(nome) > 200:
        raise Recusa("nome do comando inválido")
    if projeto is not None and not isinstance(projeto, str):
        raise Recusa("projeto tem de ser texto")
    if item is not None and not isinstance(item, str):
        raise Recusa("item tem de ser texto")
    if args is None:
        args = {}
    if not isinstance(args, dict):
        raise Recusa("args tem de ser um objeto")
    try:
        if len(json.dumps(args, ensure_ascii=False)) > ARGS_MAX_BYTES:
            raise Recusa("args grande demais")
    except (TypeError, ValueError):
        raise Recusa("args inválido") from None
    if tipo == "acao":
        norm = _validar_acao(reg, nome, projeto, item, args)
    elif tipo == "abrir_link":
        norm = _validar_link(reg, nome, projeto, item, args)
    else:
        norm = _validar_hub(reg, nome, projeto, item, args)
    return Pedido(id=linha["id"], criado_em=_parse_data(linha.get("criado_em")), tipo=tipo, nome=nome, projeto=projeto,
                  item=item, args=norm, por=por, por_id=str(linha.get("criado_por") or "").lower() or None)


def link_publico(url: str) -> tuple:
    """`(True, "")` se a URL é https e PÚBLICA; senão `(False, motivo)`. Local (127.0.0.1, localhost, rede interna, caminho
    de arquivo) nunca sai do PC."""
    if not isinstance(url, str) or not url.startswith("https://"):
        return False, MSG_SO_PC                                   # http, file:, caminho de disco…
    try:
        u = urlsplit(url)
        host = (u.hostname or "").lower().rstrip(".")
        _ = u.port
    except ValueError:
        return False, MSG_SO_PC
    if not host or u.username or u.password:
        return False, MSG_SO_PC
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
    if ip is not None:
        return (True, "") if ip.is_global else (False, MSG_SO_PC)
    if host == "localhost" or "." not in host or host.endswith(SUFIXOS_LOCAIS):
        return False, MSG_SO_PC                                   # nome de máquina da rede local
    if not RE_URL_LINK.fullmatch(url):
        return False, "esse link é longo demais para entregar online" if len(url) > 500 else MSG_SO_PC
    return True, ""


# ══════════════════════════════════════════════════════════════════════════════════════════════════════════
#  o estado local (`estado/comandos-nuvem.json`)
# ══════════════════════════════════════════════════════════════════════════════════════════════════════════
EM_ANDAMENTO = ("reivindicando", "reivindicado", "executando")
TERMINAIS = ("feito", "erro")


class RegistroLocal:
    """O que ESTE PC já fez com cada comando: `{id: {estado, entregue, mensagem, tipo, por, nome, projeto, item, ts}}`.
    `estado` ∈ reivindicando (o PATCH saiu, a resposta é desconhecida) · reivindicado (a nuvem confirmou, ainda não
    começou) · executando (começou) · feito | erro (terminou; `entregue` diz se a linha já recebeu o resultado).
    Gravado de forma atômica ANTES de cada passo. Nunca guarda URL. Ilegível = vazio (seguro: nada é refeito — a nuvem só
    entrega ao PC o que está `pendente`, e um `executando` sem registro vira erro depois de 1 h)."""

    def __init__(self, arq: Path):
        self.arq = Path(arq)
        self._lock = threading.RLock()
        self._d: dict = {}
        try:
            d = json.loads(self.arq.read_bytes().decode("utf-8"))
            c = d.get("comandos") if isinstance(d, dict) else None
            if isinstance(c, dict):
                self._d = {int(k): v for k, v in c.items() if str(k).isdigit() and isinstance(v, dict)}
        except FileNotFoundError:
            pass
        except (OSError, ValueError):
            log.warning("comandos: %s ilegível — começo sem memória do que já foi feito", self.arq.name)

    def todos(self) -> dict:
        with self._lock:
            return {k: dict(v) for k, v in self._d.items()}

    def obter(self, id_: int) -> dict | None:
        with self._lock:
            v = self._d.get(id_)
            return dict(v) if v is not None else None

    def gravar(self, id_: int, **campos) -> None:
        """Levanta `OSError` se não consegue gravar (quem vai pegar um pedido NÃO o pega sem registro)."""
        with self._lock:
            novo = {**self._d.get(id_, {}), **campos, "ts": datetime.now().astimezone().isoformat(timespec="seconds")}
            antes = self._d.get(id_)
            self._d[id_] = novo
            try:
                self._salvar()
            except OSError:
                if antes is None:
                    self._d.pop(id_, None)
                else:
                    self._d[id_] = antes
                raise

    def apagar(self, id_: int) -> None:
        with self._lock:
            if self._d.pop(id_, None) is not None:
                try:
                    self._salvar()
                except OSError:
                    pass

    def _salvar(self) -> None:
        corte = datetime.now().astimezone() - timedelta(days=RETER_DIAS)
        for k in [k for k, v in self._d.items() if v.get("entregue") and (_parse_data(v.get("ts")) or corte) < corte]:
            del self._d[k]
        corpo = {"versao": 1, "comandos": {str(k): v for k, v in sorted(self._d.items())}}
        self.arq.parent.mkdir(parents=True, exist_ok=True)
        arquivo.gravar(self.arq, json.dumps(corpo, ensure_ascii=False, indent=1).encode("utf-8"))


# ══════════════════════════════════════════════════════════════════════════════════════════════════════════
#  a fila
# ══════════════════════════════════════════════════════════════════════════════════════════════════════════
class Fila:
    """A fila de cliques do site. Um por `Trabalhador` (só o daemon liga). Ver o docstring do módulo."""

    def __init__(self, trab, *, executar=None, memoria: Path | None = None):
        self.t = trab
        self.executar = executar or acoes.executar
        self.memoria = Path(memoria) if memoria else None
        self.local = RegistroLocal(Path(trab.pasta) / "comandos-nuvem.json")
        self._lock = threading.RLock()
        self._em_voo: set = set()                  # ids reivindicados e ainda não terminados NESTE processo
        self._entregando: set = set()
        self._fila: queue.Queue = queue.Queue()
        self._executor: threading.Thread | None = None
        self._poller: threading.Thread | None = None
        self._parar = threading.Event()
        self._acordar = threading.Event()
        self._trava_rodada = threading.Lock()
        self._pessoas: dict = {}                   # uuid -> (nome | None, vale_ate_monotonico)
        self._ref: tuple | None = None             # (hora do servidor, monotônico) — a última que uma resposta trouxe
        self._links_em = float("-inf")
        self._ultima_rodada = 0.0
        self._falhas = 0

    # ── estado em voo ──
    def ocupada(self) -> bool:
        with self._lock:
            return bool(self._em_voo)

    def _agora(self, http: Http | None = None) -> datetime:
        """A hora do servidor (a do último `Date` recebido, andando pelo relógio monotônico). O relógio do PC só entra
        se NENHUMA resposta trouxe a hora."""
        s = http.agora_servidor() if http is not None else None
        if s is not None:
            self._ref = (s, time.monotonic())
            return s
        if self._ref is not None:
            return self._ref[0] + timedelta(seconds=time.monotonic() - self._ref[1])
        return _relogio_local()

    # ── a etapa que o passo do tick roda ──
    def etapa(self, passo: Passo) -> None:
        """Uma rodada dentro do passo do tick, com o prazo que sobra (menos 1 s: o batimento sempre cabe). Se o fio
        avulso acabou de rodar, ou está rodando, pula. Estourar o prazo aqui NÃO derruba o passo: o fio avulso pega
        o que faltou em ≤ 10 s."""
        if self._parar.is_set():
            return
        if self._poller is not None and time.monotonic() - self._ultima_rodada < SEM_RODADA_RECENTE_S:
            return
        if not self._trava_rodada.acquire(blocking=False):
            return
        try:
            self.rodada(passo.http, passo.prazo - 1.0, passo.cancelar)
        except Cortado:
            if passo.cancelar.is_set():
                raise
        finally:
            self._trava_rodada.release()

    # ── a rodada ──
    def rodada(self, http: Http, prazo: float, cancelar: threading.Event) -> None:
        """Uma volta completa. Levanta `ErroRede`/`Cortado` (a rede caiu ou o prazo acabou); o resto de cada comando é
        isolado e nunca sobe."""
        self._ultima_rodada = time.monotonic()
        rows, truncado = self._listar(http, prazo, cancelar)
        agora = self._agora(http)
        self._entregar_locais(http, prazo, cancelar)
        self._recuperar(http, rows, truncado, agora, prazo, cancelar)
        self._apagar_links(http, agora, prazo, cancelar)
        self._processar(http, rows, agora, prazo, cancelar)

    def _json(self, http: Http, metodo: str, caminho: str, corpo, prazo, cancelar, **kw):
        dados = None if corpo is None else json.dumps(corpo, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        st, resp = http.pedir(metodo, caminho, dados, prazo, cancelar, **kw)
        return st, resp

    def _listar(self, http: Http, prazo, cancelar) -> tuple:
        cols = "id,criado_por,criado_em,tipo,nome,projeto,item,args,status,executado_em"
        st, resp = http.pedir("GET", f"/rest/v1/comandos?select={cols}&status=in.(pendente,executando)&order=id.asc"
                              f"&limit={LIMITE_LISTA}", None, prazo, cancelar, max_resposta=2 * 1024 * 1024)
        if st != 200:
            raise ErroRede(f"a fila respondeu {st}")
        try:
            rows = json.loads(resp.decode("utf-8"))
        except ValueError:
            raise ErroRede("a fila respondeu algo que não é JSON") from None
        if not isinstance(rows, list):
            raise ErroRede("a fila respondeu algo que não é uma lista")
        rows = [r for r in rows if isinstance(r, dict) and _id_ok(r.get("id"))]
        return rows, len(rows) >= LIMITE_LISTA

    # ── transição condicional (a base de TUDO: só uma mão vence) ──
    def _transitar(self, http: Http, id_: int, de: str, para: str, mensagem: str | None, agora: datetime, prazo, cancelar,
                   *, filtro: str = "", fresca: bool = False) -> bool:
        """`PATCH comandos?id=eq.X&status=eq.<de>[…]` → `<para>`. Verdadeiro SÓ se voltou exatamente uma linha (a nossa).
        Nunca reenvia sozinho: um PATCH que pode ter chegado não é repetido às cegas (quem chama decide pelo estado)."""
        corpo = {"status": para, "executado_em": _iso_utc(agora)}
        if mensagem is not None:
            corpo["mensagem"] = mensagem
        st, resp = self._json(http, "PATCH", f"/rest/v1/comandos?id=eq.{id_}&status=eq.{de}{filtro}", corpo, prazo, cancelar,
                              prefer="return=representation", reenviar=False, fresca=fresca)
        if st not in (200, 201):
            raise ErroRede(f"a nuvem recusou a troca de estado ({st})")
        try:
            lista = json.loads(resp.decode("utf-8"))
        except ValueError:
            raise ErroRede("a nuvem respondeu algo que não é JSON") from None
        return isinstance(lista, list) and len(lista) == 1

    # ── quem pediu ──
    def _nomes(self, http: Http, ids: list, prazo, cancelar) -> dict:
        """`{uuid: nome | None}` — `None` = não existe em `pessoas`. Uma consulta por rodada (60 s de memória)."""
        agora = time.monotonic()
        validos = {i for i in ids if isinstance(i, str) and RE_UUID.fullmatch(i)}
        faltam = sorted(i.lower() for i in validos if self._pessoas.get(i.lower(), (None, 0))[1] < agora)
        if faltam:
            st, resp = http.pedir("GET", f"/rest/v1/pessoas?select=id,nome&id=in.({','.join(faltam)})", None, prazo, cancelar)
            if st != 200:
                raise ErroRede(f"«pessoas» respondeu {st}")
            try:
                achadas = json.loads(resp.decode("utf-8"))
            except ValueError:
                raise ErroRede("«pessoas» respondeu algo que não é JSON") from None
            nomes = {str(r.get("id")).lower(): r.get("nome") for r in achadas if isinstance(r, dict)
                     and isinstance(r.get("nome"), str) and r["nome"].strip()}
            for i in faltam:
                self._pessoas[i] = (nomes.get(i), agora + PESSOA_VALE_S)
        return {i: self._pessoas.get(i.lower(), (None, 0))[0] for i in ids if isinstance(i, str)}

    # ── os pendentes ──
    def _processar(self, http: Http, rows: list, agora: datetime, prazo, cancelar) -> None:
        pend = [r for r in rows if r.get("status") == "pendente"]
        if not pend:
            return
        corte = agora - VENCE
        nomes = None
        reg = None
        for row in pend:
            if self._parar.is_set() or cancelar.is_set():
                return
            id_ = row["id"]
            with self._lock:
                if id_ in self._em_voo:
                    continue
            rec = self.local.obter(id_)
            if rec is not None:
                if rec.get("estado") == "reivindicando":
                    self.local.apagar(id_)          # o PATCH não chegou (a linha continua pendente): trata como novo
                else:
                    continue                        # já foi nosso (algo estranho): nunca de novo
            try:
                criado = _parse_data(row.get("criado_em"))
                # vence aqui E no PATCH de pegar (`criado_em=gte.corte`)
                if criado is not None and criado < corte:
                    if self._transitar(http, id_, "pendente", "erro", MSG_VENCEU, agora, prazo, cancelar,
                                       filtro=f"&criado_em=lt.{_q(_iso_utc(corte))}"):
                        self._evento_avulso(id_, "venceu", False, tipo=row.get("tipo"), por=self._por_conhecido(row))
                    continue
                if nomes is None:
                    nomes = self._nomes(http, [r.get("criado_por") for r in pend], prazo, cancelar)
                if reg is None:
                    reg = self.t.ctx.reg()
                por = nomes.get(row.get("criado_por")) if isinstance(row.get("criado_por"), str) else None
                try:
                    p = validar_linha(row, reg, por)
                except Recusa as exc:
                    if self._transitar(http, id_, "pendente", "erro", self._limpa(f"recusado: {exc}"), agora, prazo, cancelar):
                        self._evento_avulso(id_, "recusado", False, tipo=row.get("tipo"), por=por)
                    continue
                p.criado_em = criado
                if criado is None:
                    if self._transitar(http, id_, "pendente", "erro", "recusado: o pedido não tem data de criação", agora,
                                       prazo, cancelar):
                        self._evento_avulso(id_, "recusado", False, tipo=p.tipo, por=por)
                    continue
                if self.ocupada():
                    continue                         # um comando por vez: este espera (continua pendente, na ordem)
                self._pegar_e_despachar(http, p, corte, agora, prazo, cancelar)
            except (ErroRede, Cortado):
                raise
            except Exception as exc:                 # noqa: BLE001 — um pedido ruim nunca trava a fila
                log.warning("comando %s: %s", id_, self._limpa(f"{type(exc).__name__}: {exc}"))

    def _por_conhecido(self, row: dict) -> str | None:
        c = row.get("criado_por")
        return self._pessoas.get(c.lower(), (None, 0))[0] if isinstance(c, str) else None

    def _pegar_e_despachar(self, http: Http, p: Pedido, corte: datetime, agora: datetime, prazo, cancelar) -> None:
        """Reivindica (condicional) e despacha. Só executa se a nuvem confirmou EXATAMENTE uma linha."""
        try:                                         # o registro vem ANTES do PATCH: se o PC cair no meio, a volta sabe
            self.local.gravar(p.id, estado="reivindicando", entregue=False, tipo=p.tipo, por=p.por, nome=p.nome,
                              projeto=p.projeto, item=p.item)
        except OSError:
            log.warning("comando %s: não consegui gravar o registro local — não pego o pedido", p.id)
            return
        try:
            pegou = self._transitar(http, p.id, "pendente", "executando", None, agora, prazo, cancelar,
                                    filtro=f"&criado_em=gte.{_q(_iso_utc(corte))}", fresca=True)
        except (ErroRede, Cortado):
            raise                                    # o registro «reivindicando» fica: a próxima rodada decide pela nuvem
        if not pegou:
            self.local.apagar(p.id)                  # outro pegou, ou venceu agora: a próxima rodada vê a linha como está
            return
        with self._lock:
            self._em_voo.add(p.id)
        try:
            self.local.gravar(p.id, estado="reivindicado")
        except OSError:
            pass
        if p.tipo == "abrir_link":                   # barato e sem efeito colateral: roda aqui mesmo
            try:
                self._concluir_link(http, p, prazo, cancelar)
            finally:
                with self._lock:
                    self._em_voo.discard(p.id)
            return
        self._garantir_executor()
        self._fila.put(p)

    # ── abrir_link ──
    def _resolver_link(self, p: Pedido) -> tuple:
        ctx = self.t.ctx
        est = ctx.estado()
        try:
            try:
                reg, lp, it = respostas.achar_item(ctx, est, p.projeto, p.item)
            except RespostaErro as exc:
                return False, self._limpa(exc.detail)
            url = respostas.url_do_link(ctx, reg, lp, it, p.nome)
        finally:
            est.fechar()
        if not (isinstance(url, str) and url.strip()):
            return False, "esse link não existe neste item (a célula não tem hiperlink)"
        ok, motivo = link_publico(url)
        if not ok:
            return False, motivo
        if segredo.redigir(url, self._valores()) != url:
            return False, "esse link carrega um identificador protegido (planilha) e só abre no PC"
        return True, url

    def _concluir_link(self, http: Http, p: Pedido, prazo, cancelar) -> None:
        ok, texto = self._resolver_link(p)
        agora = self._agora(http)
        if ok:
            # a URL nunca vai para o estado local, para o log nem para o evento: só para a linha. Se a entrega falhar
            # (ErroRede sobe), o registro continua «em andamento» e a volta REGERA a URL (não tem efeito colateral).
            self.local.gravar(p.id, estado="executando")
            if self._entregar(http, p.id, "feito", texto, agora, prazo, cancelar):
                self.local.gravar(p.id, estado="feito", entregue=True, mensagem="link entregue")
            self._evento(p, "feito", True)
            return
        self.local.gravar(p.id, estado="erro", entregue=False, mensagem=texto)
        self._evento(p, "erro", False)
        self._entregar(http, p.id, "erro", texto, agora, prazo, cancelar)
        self.local.gravar(p.id, entregue=True)

    def _apagar_links(self, http: Http, agora: datetime, prazo, cancelar) -> None:
        """Link entregue há mais de 10 min vira «link expirado». Deriva do BANCO (`tipo`, `status`, `executado_em`), então
        sobrevive a um recomeço do daemon; roda a cada 30 s (e logo na 1ª rodada)."""
        if time.monotonic() - self._links_em < LINKS_A_CADA_S:
            return
        corte = _iso_utc(agora - LINK_VALE)
        st, _ = self._json(http, "PATCH", f"/rest/v1/comandos?tipo=eq.abrir_link&status=eq.feito&executado_em=lt.{_q(corte)}"
                           f"&mensagem=like.{_q('https://*')}", {"mensagem": MSG_LINK_EXPIRADO}, prazo, cancelar,
                           prefer="return=minimal")
        if st not in (200, 204):
            raise ErroRede(f"não consegui apagar os links velhos ({st})")
        self._links_em = time.monotonic()

    # ── entregar o resultado ──
    def _entregar(self, http: Http, id_: int, estado: str, mensagem: str, agora: datetime, prazo, cancelar) -> bool:
        """`executando → feito|erro` na linha. Verdadeiro = a linha tem o resultado (ou já não está `executando`, ou o
        servidor recusou de vez). `ErroRede` sobe se a rede falhou (o resultado fica no estado local para reenviar)."""
        with self._lock:
            if id_ in self._entregando:
                return False
            self._entregando.add(id_)
        try:
            try:
                if not self._transitar(http, id_, "executando", estado, mensagem, agora, prazo, cancelar):
                    log.info("comando %s: a linha já não estava «executando» — nada a entregar", id_)
            except ErroRede as exc:
                m = re.search(r"\((\d{3})\)", str(exc))
                if m and 400 <= int(m.group(1)) < 500 and int(m.group(1)) not in (401, 403, 408, 429):
                    log.warning("comando %s: a nuvem recusou o resultado (%s) — desisto de entregar", id_, m.group(1))
                    return True
                raise
            return True
        finally:
            with self._lock:
                self._entregando.discard(id_)

    def _entregar_locais(self, http: Http, prazo, cancelar) -> None:
        """Reenvia os resultados que ficaram sem entrega (a rede caiu depois da execução)."""
        for id_, rec in sorted(self.local.todos().items()):
            if rec.get("estado") in TERMINAIS and not rec.get("entregue"):
                with self._lock:
                    if id_ in self._entregando:
                        continue
                if self._entregar(http, id_, rec["estado"], str(rec.get("mensagem") or ""), self._agora(http), prazo, cancelar):
                    self.local.gravar(id_, entregue=True)

    # ── recuperação: o que ficou pelo caminho ──
    def _recuperar(self, http: Http, rows: list, truncado: bool, agora: datetime, prazo, cancelar) -> None:
        por_id = {r["id"]: r for r in rows}
        for id_, rec in sorted(self.local.todos().items()):
            estado = rec.get("estado")
            if estado not in EM_ANDAMENTO:
                continue
            with self._lock:
                if id_ in self._em_voo:
                    continue
            row = por_id.get(id_)
            if row is None:
                if not truncado:
                    self.local.apagar(id_)           # a linha já terminou (outra mão): nada a fazer
                continue
            if row.get("status") == "pendente":
                if estado == "reivindicando":
                    self.local.apagar(id_)           # a reivindicação não chegou: volta a ser um pedido novo
                continue
            # a nuvem diz `executando` e ninguém neste processo o está executando
            if rec.get("tipo") == "abrir_link":
                self._recuperar_link(http, row, rec, prazo, cancelar)
                continue
            msg = {"reivindicando": MSG_NAO_PEGOU, "reivindicado": MSG_DESLIGOU}.get(estado, MSG_NAO_SEI)
            self._fechar_orfao(http, row, msg, rec, agora, prazo, cancelar)
        for id_, row in por_id.items():              # `executando` na nuvem sem registro aqui (outro estado, ou registro perdido)
            if row.get("status") != "executando" or self.local.obter(id_) is not None:
                continue
            with self._lock:
                if id_ in self._em_voo:
                    continue
            desde = _parse_data(row.get("executado_em"))
            if desde is None or agora - desde > ORFAO:
                self._fechar_orfao(http, row, MSG_NAO_SEI, None, agora, prazo, cancelar)

    def _fechar_orfao(self, http: Http, row: dict, msg: str, rec: dict | None, agora: datetime, prazo, cancelar) -> None:
        id_ = row["id"]
        if self._transitar(http, id_, "executando", "erro", msg, agora, prazo, cancelar):
            nome = (rec or {}).get("por") or self._por_conhecido(row)
            self._evento_avulso(id_, "erro", False, tipo=(rec or {}).get("tipo") or row.get("tipo"), por=nome,
                         nome=(rec or {}).get("nome"), projeto=(rec or {}).get("projeto"), item=(rec or {}).get("item"),
                         motivo="recuperado")
        if rec is not None:
            self.local.gravar(id_, estado="erro", entregue=True, mensagem=msg)

    def _recuperar_link(self, http: Http, row: dict, rec: dict, prazo, cancelar) -> None:
        """`abrir_link` não tem efeito colateral: refaz (a URL sai de novo da fonte), em vez de «não sei se terminou»."""
        try:
            reg = self.t.ctx.reg()
            nomes = self._nomes(http, [row.get("criado_por")], prazo, cancelar)
            p = validar_linha(row, reg, nomes.get(row.get("criado_por")))
        except Recusa as exc:
            self._fechar_orfao(http, row, self._limpa(f"recusado: {exc}"), rec, self._agora(http), prazo, cancelar)
            return
        with self._lock:
            self._em_voo.add(p.id)
        try:
            self._concluir_link(http, p, prazo, cancelar)
        finally:
            with self._lock:
                self._em_voo.discard(p.id)

    # ══════════════════════════════════════════════════════════════════════════════════════════════════════
    #  o fio executor (um comando por vez, na ordem)
    # ══════════════════════════════════════════════════════════════════════════════════════════════════════
    def _garantir_executor(self) -> None:
        with self._lock:
            if self._executor is None or not self._executor.is_alive():
                self._executor = threading.Thread(target=self._loop_executor, name="comandos-exec", daemon=True)
                self._executor.start()

    def _loop_executor(self) -> None:
        while True:
            p = self._fila.get()
            if p is None:
                return
            try:
                self._rodar_job(p)
            except Exception as exc:                 # noqa: BLE001 — o fio nunca morre por um comando
                log.warning("comando %s: o fio executor tropeçou: %s", p.id, self._limpa(f"{type(exc).__name__}: {exc}"))
            finally:
                with self._lock:
                    self._em_voo.discard(p.id)
                self._acordar.set()                  # o próximo da fila não espera os 10 s

    def _rodar_job(self, p: Pedido) -> None:
        self._executar_e_entregar(p)

    def _executar_e_entregar(self, p: Pedido) -> None:
        try:
            self.local.gravar(p.id, estado="executando")
        except OSError:
            log.warning("comando %s: sem registro local do início", p.id)
        try:
            ok, msg = self._executar(p)
        except Exception as exc:                     # noqa: BLE001
            ok = False
            msg = f"A ação falhou no PC ({type(exc).__name__}); confira o item no hub antes de repetir."
            log.warning("comando %s: %s", p.id, self._limpa(f"{type(exc).__name__}: {exc}"))
        msg = self._limpa(msg)
        estado = "feito" if ok else "erro"
        try:
            self.local.gravar(p.id, estado=estado, entregue=False, mensagem=msg)
        except OSError:
            log.warning("comando %s: sem registro local do resultado", p.id)
        self._evento(p, estado, ok)
        self._entregar_do_executor(p.id, estado, msg)

    def _entregar_do_executor(self, id_: int, estado: str, msg: str) -> None:
        """O fio executor entrega o resultado já, com a conexão e o teto DELE (o passo do tick nem nota). Se não deu, o
        resultado fica no estado local e a próxima rodada reenvia."""
        http = Http(self.t.cfg)
        cancelar = threading.Event()
        prazo = time.monotonic() + ENTREGA_TETO_S
        timer = threading.Timer(ENTREGA_TETO_S + 1, lambda: (cancelar.set(), http.abortar()))
        timer.daemon = True
        timer.start()
        try:
            if self._entregar(http, id_, estado, msg, self._agora(), prazo, cancelar):
                self.local.gravar(id_, entregue=True)
        except (ErroRede, Cortado) as exc:
            log.warning("comando %s: resultado sem entrega (%s) — reenvio na próxima rodada", id_, self._limpa(str(exc)))
        except OSError:
            pass
        finally:
            timer.cancel()
            http.fechar()

    # ── executar de verdade ──
    def _executar(self, p: Pedido) -> tuple:
        if p.tipo == "acao":
            return self._executar_acao(p)
        if p.nome == "config":
            return self._executar_config(p)
        return self._executar_hub(p)

    def _executar_acao(self, p: Pedido) -> tuple:
        """O MESMO `acoes.executar` do terminal e da API (e a mesma trava por item). O daemon pausado não impede: o botão
        local também não depende dele."""
        ctx = self.t.ctx
        reg = ctx.reg()
        est = ctx.estado()                           # aberto e fechado NESTE fio
        try:
            with ctx.trava_do_item(p.projeto, p.item):
                try:
                    feito = self.executar(reg, est, p.nome, p.projeto, p.item, dict(p.args["campos"]),
                                          escopo=p.args.get("escopo"))
                except acoes.AcaoRecusada as exc:
                    return False, validacao.humanizar(str(exc))
        finally:
            est.fechar()
        eventos.emitir(self.t.pasta, "acao_pedida", projeto=p.projeto, item=p.item, acao=p.nome, ok=feito.ok,
                       pedido_id=getattr(feito, "job_id", None), depois=feito.pedido_id, por=p.por)
        if feito.ok:
            return True, " ".join([feito.mensagem, *feito.linhas])
        motivo = validacao.motivo_da_saida(feito.saida)
        return False, "O comando recusou o pedido — nada foi pedido ao autopilot" + (f". Motivo: {motivo}" if motivo else ".")

    def _executar_config(self, p: Pedido) -> tuple:
        """A MESMA função (e as mesmas regras) do `PUT /autopilot/config`. Pausar/retomar vale — é o poder dos dois."""
        try:
            mudou = validacao.aplicar_config(self.t.ctx, modos=p.args.get("modos"), tick_segundos=None,
                                             pausado=p.args.get("pausado"), por=f"site ({p.por})")
        except RespostaErro as exc:
            return False, exc.detail
        return True, ("ajustes gravados: " + ", ".join(mudou)) if mudou else "nada mudou (já estava assim)"

    def _executar_hub(self, p: Pedido) -> tuple:
        """Grava a memória por `tools/comando-hub.ts`: um processo node curto, sem janela, com teto, que usa as MESMAS
        rotas do write-back (`buildApp().inject`) — sem servidor permanente, sem 2ª implementação das regras de edição."""
        raiz = Path(self.t.raiz)
        node = shutil.which("node") or str(Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "nodejs" / "node.exe")
        tsx = raiz / "node_modules" / "tsx" / "dist" / "cli.mjs"
        if not tsx.exists() or not Path(node).exists():
            return False, "este PC não tem o node para gravar na memória; peça no PC"
        entrada = json.dumps({"memoryDir": str(self.memoria) if self.memoria else None, "nome": p.nome,
                              "projectId": p.projeto, "args": p.args}, ensure_ascii=False).encode("utf-8")
        flags = (0x08000000 | 0x00000200) if os.name == "nt" else 0           # CREATE_NO_WINDOW | NEW_PROCESS_GROUP
        try:
            proc = subprocess.Popen([node, str(tsx), str(raiz / "tools" / "comando-hub.ts")], cwd=str(raiz),
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                    creationflags=flags)
        except OSError as exc:
            return False, f"não consegui iniciar o node ({type(exc).__name__})"
        try:
            saida, _ = proc.communicate(entrada, timeout=HUB_TETO_S)
        except subprocess.TimeoutExpired:
            nuvem._matar_arvore(proc)
            try:
                proc.communicate(timeout=3)
            except (subprocess.TimeoutExpired, OSError, ValueError):
                pass
            return False, "a gravação demorou demais e foi interrompida; confira no hub antes de repetir"
        try:
            r = json.loads(saida.decode("utf-8", "replace").strip().splitlines()[-1])
        except (ValueError, IndexError):
            return False, "a gravação não respondeu direito; confira no hub antes de repetir"
        if not isinstance(r, dict):
            return False, "a gravação não respondeu direito; confira no hub antes de repetir"
        if r.get("ok") is True:
            self._ressincronizar_hub()
            return True, MSG_HUB_OK.get(p.nome, "gravado")
        erro = str(r.get("error") or f"erro {r.get('code')}")
        if r.get("code") == 409 and "mudou" in erro and "arquivo" in erro:
            erro = "o arquivo da memória foi editado no PC durante o pedido; tente de novo"
        return False, erro

    def _ressincronizar_hub(self) -> None:
        """Depois de gravar a memória, refaz o `hub-data.json` JÁ (senão a nuvem só o veria depois do prazo de 5 min do
        passo): o envio do próximo tick sobe a mudança."""
        t = self.t
        if t.hub_data is None or t._sync is None:
            return
        try:
            t._sync(t.raiz, SYNC_TETO_S, hub_data=t.hub_data, velho_s=0)
        except Exception as exc:                     # noqa: BLE001
            log.warning("comandos: o sync depois da gravação falhou: %s", self._limpa(f"{type(exc).__name__}: {exc}"))

    # ══════════════════════════════════════════════════════════════════════════════════════════════════════
    #  texto que vai para a linha, eventos, vida do fio avulso
    # ══════════════════════════════════════════════════════════════════════════════════════════════════════
    def _valores(self) -> list:
        return list(self.t.ctx.segredos()) + segredo.valores_do_processo() + [self.t.cfg.chave.valor()]

    def _limpa(self, texto: str) -> str:
        """O que vai para a linha, o log ou o evento: sem segredo, SEM URL, numa linha, ≤ 500 caracteres."""
        limpo, _ = nuvem.limpar_saida(str(texto), self._valores())
        limpo = " ".join(str(limpo).split())
        return limpo if len(limpo) <= MSG_MAX else limpo[:MSG_MAX - 1].rstrip() + "…"

    def _evento(self, p: Pedido, resultado: str, ok: bool) -> None:
        """`comando_online` no dia: quem pediu (o NOME), o comando e o resultado — nenhum texto livre, nenhuma URL."""
        eventos.emitir(self.t.pasta, "comando_online", comando=p.id, por=p.por, tipo_comando=p.tipo, nome=p.nome, projeto=p.projeto,
                       item=p.item, resultado=resultado, ok=bool(ok))

    def _evento_avulso(self, id_: int, resultado: str, ok: bool, **extra) -> None:
        """O mesmo evento para um pedido que NÃO passou na validação (recusado, vencido, recuperado): só vão os campos
        curtos e seguros (identificadores); o texto do pedido, que é livre, nunca entra."""
        dados: dict = {"comando": id_, "resultado": resultado, "ok": bool(ok)}
        for k, v in extra.items():
            if not (isinstance(v, str) and v):
                continue
            if k in ("por", "motivo") or (k in ("nome", "projeto", "item") and re.fullmatch(r"[A-Za-z0-9._\-]{1,60}", v)):
                dados[k] = v
            elif k == "tipo" and v in TIPOS:
                dados["tipo_comando"] = v
        eventos.emitir(self.t.pasta, "comando_online", **dados)

    # ── o fio avulso (entre os ticks) ──
    def iniciar(self) -> None:
        """Liga a consulta entre ticks. Sem isso só o passo do tick consulta (a cada `tick_segundos`)."""
        with self._lock:
            if self._poller is not None and self._poller.is_alive():
                return
            self._parar.clear()
            self._poller = threading.Thread(target=self._loop_poller, name="comandos-poll", daemon=True)
            self._poller.start()

    def _loop_poller(self) -> None:
        while not self._parar.is_set():
            if not self.t.enviando():                # nunca se sobrepõe ao passo de envio
                self._rodada_avulsa()
            self._acordar.wait(INTERVALO_S if self._falhas == 0 else INTERVALO_FALHA_S)
            self._acordar.clear()

    def _rodada_avulsa(self) -> None:
        if not self._trava_rodada.acquire(blocking=False):
            return
        http = Http(self.t.cfg)
        cancelar = threading.Event()
        prazo = time.monotonic() + RODADA_TETO_S
        timer = threading.Timer(RODADA_TETO_S + 1, lambda: (cancelar.set(), http.abortar()))
        timer.daemon = True
        timer.start()
        try:
            self.rodada(http, prazo, cancelar)
            if self._falhas:
                log.info("comandos: a consulta da fila voltou")
            self._falhas = 0
        except (ErroRede, Cortado) as exc:
            self._falhas += 1
            if self._falhas == 1 or self._falhas % 10 == 0:
                log.warning("comandos: consulta da fila falhou (%s) — seguirei tentando", self._limpa(str(exc)))
        except Exception as exc:                     # noqa: BLE001
            self._falhas += 1
            if self._falhas == 1 or self._falhas % 10 == 0:
                log.warning("comandos: a rodada caiu: %s", self._limpa(f"{type(exc).__name__}: {exc}"))
        finally:
            timer.cancel()
            http.fechar()
            self._trava_rodada.release()

    def encerrar(self, espera_s: float = 20.0) -> None:
        """Saída do daemon: para de pegar pedidos novos e espera (até `espera_s`) o comando que está rodando terminar e
        entregar o resultado. Se não terminar, a linha fica `executando` e a volta a fecha como «não sei se terminou»."""
        self._parar.set()
        self._acordar.set()
        ex, po = self._executor, self._poller
        if ex is not None and ex.is_alive():
            self._fila.put(None)
            ex.join(espera_s)
            if ex.is_alive():
                log.warning("comandos: saí com um comando ainda rodando — ele fica «executando» e a volta o marca como "
                            "«não sei se terminou»")
        if po is not None and po.is_alive():
            po.join(RODADA_TETO_S + 2)
