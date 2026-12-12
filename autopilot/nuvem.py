# -*- coding: utf-8 -*-
"""nuvem.py — Épico 08 · 08.2. O PC empurra o estado para o Supabase (o «trabalhador sem janela»).

No fim de cada tick do daemon (pausado ou não, e também se o ciclo lançou exceção) `Trabalhador.passo()`:
  1. monta as MESMAS respostas que a API 5296 devolve (`respostas.montar_*` — nunca HTTP, nunca regra copiada) +
     o `hub-data.json` (rodando o `sync` antes se tiver mais de 5 min) + a chave sintética `/_leitura`;
  2. passa tudo pela saída única `limpar_saida`: segredos (`segredo.redigir_estrutura`, texto a texto) e URLs
     (NENHUMA URL vai no snapshot: o único lugar de uma URL na nuvem é a tabela `links`, passo 5);
  3. compara o hash de cada chave com `estado/nuvem.json` e sobe SÓ as que mudaram (REST, biblioteca padrão);
  4. apaga as linhas que deixaram de existir (item que parou de esperar gente);
  5. LINKS permanentes (decisão de projeto): `montar_links` lê as URLs onde elas moram no PC
     (`estado/links.json` = `Item.privado`, `fontes.json`, `hub-data.json`), deixa passar SÓ o que
     `respostas.link_pode_ir_para_a_nuvem` aceita (https público, que o `segredo.redigir` não altera; a planilha do
     Google bem formada é a única exceção, decisão de projeto; caminho do PC, localhost, rede interna e URL com segredo NUNCA sobem) e `_enviar_links` sobe só o link novo ou mudado e apaga o que sumiu;
  6. atualiza o `batimento`.
Antes de montar o pacote (passo 1) o trabalhador BAIXA a tabela `donos` (épico 09: a troca de dono por etapa), põe em vigor
(`pessoas.usar_donos`) e guarda a cópia com a hora em `estado/donos.json`; com a rede fora usa a última cópia e escreve o
aviso («donos: última cópia de 14:03, sem rede») que a faixa mostra (`/_leitura › donos_aviso`).

Regras que mandam aqui (leia antes de mexer):
  * Teto de 10 s para o PASSO INTEIRO visto pelo tick (prazo total, não timeout por pedido): o trabalho roda num fio
    que o tick espera com `join(prazo)`; passou, o tick segue e o fio é cortado (os sockets fecham). Dois envios
    nunca se sobrepõem (fio anterior vivo = pula). O que não coube fica para o próximo tick (o hash só é gravado
    depois que o servidor ACEITOU, lote a lote).
  * O SQLite é aberto e fechado DENTRO do fio que o usa (uma conexão não atravessa fios).
  * Sem `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (as duas, https) o trabalhador não existe: nenhum fio, nenhum
    `sync`, nenhum arquivo. Só estes dois nomes contam.
  * A chave nunca vai para log, exceção nem resposta: toda mensagem passa por `_sem_chave`.
  * Não segue redirecionamento (a chave iria junto) e fala IPv4 (o IPv6 desta máquina está desligado).
  * Horário: tudo com fuso explícito (`-03:00`). O `gerado_em`/`ultimo_tick`/`dados_de` mudam a cada tick e NÃO entram
    no hash; a hora de leitura certa vem da chave `/_leitura` (ver `docs/nuvem/08-respostas.md`).
"""
from __future__ import annotations

import hashlib
import http.client
import json
import logging
import os
import re
import shutil
import socket
import ssl
import subprocess
import threading
import time
from email.utils import parsedate_to_datetime
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path, PureWindowsPath
from typing import Callable
from urllib.parse import quote, unquote, urlsplit

from . import arquivo, donos, pessoas, registro, respostas, segredo, vista
from .estado import Estado
from .respostas import RAIZ_HUB, RespostaErro, ler_env

log = logging.getLogger("autopilot.nuvem")

VERSAO = "08.3"
TETO_S = 10.0                    # o passo inteiro, visto pelo tick
TETO_APOS_FALHA_S = 3.0          # rede fora: o tick não paga 10 s por minuto à toa (volta a 10 s no 1º sucesso)
FOLGA_S = 0.5                    # o fio termina antes do tick desistir dele
SYNC_VELHO_S = 300               # `hub-data.json` com mais de 5 min: roda o sync antes
SYNC_TETO_S = 4.0                # medido: 0,4 s; se passar disto a árvore de processos morre e segue o arquivo velho
LOTE_BYTES = 400_000
LOTE_LINHAS = 30
#: links permanentes (tabela `links`). Um link que SUMIU da leitura só é apagado depois de tantos passos seguidos sem
#: ele, e nunca num passo cuja leitura veio incompleta (arquivo ilegível, vazio, ou perda de mais da metade de uma vez):
#: uma sonda parcial ou uma falha de leitura não apaga link válido.
LINKS_PASSOS_ANTES_DE_APAGAR = 3
LINKS_LOTE_LINHAS = 200
LINKS_PAGINA = 1000              # o Supabase corta cada resposta em 1000 linhas por padrão: a conferência lê página a página
LINKS_MAX_PAGINAS = 50           # teto de segurança (50 000 linhas); passou disto a conferência não se dá por feita
MAX_LINKS_APAGAR_POR_PASSO = 40
LINKS_ALARME_MINIMO = 5          # menos que isto sumindo de uma vez é faxina normal; mais que a metade do que se conhece nunca é
TEXTO_MAX_BYTES = 512 * 1024     # arquivo inline de item (outline, relatório) que sobe; maior fica só no PC
MAX_APAGAR_POR_PASSO = 40
HUB_DATA = RAIZ_HUB / "src" / "data" / "hub-data.json"

#: mudam a cada tick sem que nada tenha mudado de verdade: ficam FORA do hash (e, no corpo, valem a hora do último envio
#: que mudou a chave). A hora de leitura certa mora em `/_leitura`.
VOLATEIS = frozenset({"gerado_em", "generatedAt", "ultimo_tick", "duracao_ms", "ram_mb", "gc_ms", "dados_de", "segundos"})
CHAVE_LEITURA = "/_leitura"
CHAVE_HUB_DATA = "/api/data"
#: chaves cujo hash é do corpo inteiro (a `/_leitura` É a hora; filtrar o volátil dela a deixaria muda)
SEM_FILTRO = frozenset({CHAVE_LEITURA})


# ── configuração ──────────────────────────────────────────────────────────────────────────────────────
class _Chave(str):
    """A chave de serviço. `repr`/`str` não a mostram — só `.valor()`; assim um `print(config)` ou um log distraído não vaza."""

    def __repr__(self) -> str:
        return "<chave oculta>"

    def __str__(self) -> str:
        return "<chave oculta>"

    def valor(self) -> str:
        return str.__str__(self)


@dataclass(frozen=True)
class Config:
    url: str
    chave: _Chave = field(repr=False)

    @property
    def host(self) -> str:
        return urlsplit(self.url).hostname or ""

    @property
    def jwt_legado(self) -> bool:
        return bool(re.fullmatch(r"eyJ[\w\-]+\.[\w\-]+\.[\w\-]+", self.chave.valor()))


def carregar_config(raiz: Path = RAIZ_HUB, ambiente=None, *, permitir_http: bool = False) -> tuple:
    """`(Config | None, motivo)`. As DUAS variáveis (ambiente do processo primeiro, depois o `.env` do hub — o mesmo leitor
    da API) ou nada. Só os nomes `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`: qualquer outro nome nunca serve."""
    amb = os.environ if ambiente is None else ambiente
    arq = ler_env(Path(raiz) / ".env")
    url = (amb.get("SUPABASE_URL") or arq.get("SUPABASE_URL") or "").strip()
    chave = (amb.get("SUPABASE_SERVICE_ROLE_KEY") or arq.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not url or not chave:
        return None, "sem SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env do hub"
    try:
        u = urlsplit(url)
    except ValueError:
        return None, "SUPABASE_URL inválida"
    if u.scheme != "https" and not (permitir_http and u.scheme == "http"):
        return None, "SUPABASE_URL precisa ser https"
    if not u.hostname or u.username or u.password:
        return None, "SUPABASE_URL inválida (sem host, ou com usuário/senha)"
    base = f"{u.scheme}://{u.netloc}"
    return Config(base, _Chave(chave)), ""


# ── saída única: segredo + URL ────────────────────────────────────────────────────────────────────────
MARCA_LINK = "‹link›"
_FIM_URL = r"""[^\s<>"'`)\]}]*"""
_MD_LINK_RE = re.compile(r"\[([^\]\n]*)\]\(\s*(?:https?://|\bwww\.)" + _FIM_URL + r"\s*\)", re.I)
_URL_RE = re.compile(r"(?:https?://|\bwww\.)" + _FIM_URL + r"|\b127\.0\.0\.1(?::\d+)?(?:/" + _FIM_URL + r")?"
                     r"|\blocalhost(?::\d+(?:/" + _FIM_URL + r")?|/" + _FIM_URL + r")", re.I)
_PONTUACAO_FINAL = ".,;:!?"
_CAMINHO_LOCAL_RE = re.compile(r"[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s\"'<>|]+", re.I)


@dataclass
class Contagem:
    urls: int = 0
    segredos: int = 0
    caminhos_locais: int = 0

    def somar(self, o: "Contagem") -> None:
        self.urls += o.urls
        self.segredos += o.segredos
        self.caminhos_locais += o.caminhos_locais


def _sem_url_no_texto(s: str, c: Contagem) -> str:
    """Tira toda URL de UM texto. `[rótulo](https://…)` fica `rótulo`; um texto que é só a URL vira `""`; no meio de
    uma frase a URL vira `‹link›` (a pontuação final fica). Idempotente."""
    if not s or ("://" not in s and "www." not in s.lower() and "127.0.0.1" not in s and "localhost" not in s.lower()):
        return s
    def md(m):
        c.urls += 1
        return m[1]
    s = _MD_LINK_RE.sub(md, s)
    if _URL_RE.fullmatch(s.strip()):
        c.urls += 1
        return ""
    def solta(m):
        u = m[0]
        fim = u[len(u.rstrip(_PONTUACAO_FINAL)):]
        c.urls += 1
        return MARCA_LINK + fim
    return _URL_RE.sub(solta, s)


def _sem_urls(o, c: Contagem):
    if isinstance(o, str):
        return _sem_url_no_texto(o, c)
    if isinstance(o, dict):
        out = {}
        for k, v in o.items():
            nk = _sem_url_no_texto(k, c) if isinstance(k, str) else k
            while nk in out:
                nk = f"{nk}#"
            out[nk] = _sem_urls(v, c)
        return out
    if isinstance(o, (list, tuple)):
        return [_sem_urls(x, c) for x in o]
    return o


def _conta_caminhos(o) -> int:
    if isinstance(o, str):
        return len(_CAMINHO_LOCAL_RE.findall(o))
    if isinstance(o, dict):
        return sum(_conta_caminhos(v) for v in o.values())
    if isinstance(o, (list, tuple)):
        return sum(_conta_caminhos(x) for x in o)
    return 0


_MARCAS_SEGREDO = (segredo.OCULTO, "‹planilha›", "‹credencial›")


def limpar_saida(obj, valores=()) -> tuple:
    """A ÚNICA função por onde tudo o que sobe NO SNAPSHOT passa: `(obj_limpo, Contagem)`. 1º segredo (texto a texto,
    chaves de dict também), depois URL (nenhuma vai no snapshot; a tabela `links` é o único lugar de uma URL — PRD,
    decisão 1). Os caminhos locais com o nome do usuário só são CONTADOS."""
    c = Contagem()
    antes = json.dumps(obj, ensure_ascii=False, default=str)
    limpo = segredo.redigir_estrutura(obj, valores)
    depois = json.dumps(limpo, ensure_ascii=False, default=str)
    c.segredos = max(0, sum(depois.count(m) - antes.count(m) for m in _MARCAS_SEGREDO))
    limpo = _sem_urls(limpo, c)
    c.caminhos_locais = _conta_caminhos(limpo)
    return limpo, c


# ── hash ──────────────────────────────────────────────────────────────────────────────────────────────
def _sem_volateis(o):
    if isinstance(o, dict):
        return {k: _sem_volateis(v) for k, v in o.items() if k not in VOLATEIS}
    if isinstance(o, list):
        return [_sem_volateis(x) for x in o]
    return o


def hash_da_chave(chave: str, dados) -> str:
    base = dados if chave in SEM_FILTRO else _sem_volateis(dados)
    return hashlib.sha256(json.dumps(base, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                                     default=str).encode("utf-8")).hexdigest()


# ── o pacote: o que subiria ───────────────────────────────────────────────────────────────────────────
def _enc(s: str) -> str:
    """Igual ao `encodeURIComponent` do front (que monta `/itens/<projeto>/<item>`)."""
    return quote(s, safe="!~*'()")


def chave_item(projeto: str, item: str) -> str:
    return f"/autopilot/itens/{_enc(projeto)}/{_enc(item)}"


@dataclass
class Pacote:
    dados: dict = field(default_factory=dict)       # chave -> JSON já limpo (a ordem é a prioridade de envio)
    links: "LinksPacote | None" = None              # None = a leitura dos links falhou: nada sobe e NADA é apagado
    desejadas: set = field(default_factory=set)     # inclui as que falharam ao montar (não se apagam por isso)
    avisos: list = field(default_factory=list)
    contagem: Contagem = field(default_factory=Contagem)
    contagem_por_chave: dict = field(default_factory=dict)
    ms_montagem: float = 0.0
    sync: str = ""

    def bytes_da(self, chave: str) -> int:
        return len(json.dumps(self.dados[chave], ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def _gerar_sync(raiz: Path = RAIZ_HUB, teto_s: float = SYNC_TETO_S, *, hub_data: Path = HUB_DATA,
                velho_s: float = SYNC_VELHO_S, comando=None) -> str:
    """Roda o `sync` (memory/*.md → `hub-data.json`) se o arquivo tem mais de `velho_s`. Chama o `tsx` do `node_modules`
    direto (o `npm run sync` passaria por `npm.cmd` + `cmd.exe`: mais processos, mais tempo, mais janela). Sem janela
    (CREATE_NO_WINDOW), com teto, e a ÁRVORE de processos morre no estouro. Devolve um texto curto do que houve."""
    try:
        idade = time.time() - hub_data.stat().st_mtime
    except OSError:
        idade = float("inf")
    if idade <= velho_s:
        return f"hub-data com {idade:.0f} s: não precisa"
    if comando is None:
        node = shutil.which("node") or str(Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "nodejs" / "node.exe")
        tsx = Path(raiz) / "node_modules" / "tsx" / "dist" / "cli.mjs"
        if not tsx.exists() or not Path(node).exists():
            return "sync indisponível (node ou tsx não achados): sobe o hub-data como está"
        comando = [node, str(tsx), str(Path(raiz) / "tools" / "sync.ts")]
    flags = (0x08000000 | 0x00000200) if os.name == "nt" else 0           # CREATE_NO_WINDOW | NEW_PROCESS_GROUP
    t0 = time.monotonic()
    try:
        p = subprocess.Popen(comando, cwd=str(raiz), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, creationflags=flags)
    except OSError as exc:
        return f"sync não iniciou: {type(exc).__name__}"
    try:
        rc = p.wait(timeout=max(0.2, teto_s))
        return f"sync rodou em {time.monotonic() - t0:.2f} s (rc {rc})"
    except subprocess.TimeoutExpired:
        _matar_arvore(p)
        return f"sync passou de {teto_s:.0f} s: processo e filhos mortos; sobe o hub-data como está"


def _matar_arvore(p: subprocess.Popen) -> None:
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(p.pid), "/T", "/F"], stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=0x08000000, timeout=5)
        else:
            p.kill()
    except (OSError, subprocess.SubprocessError):
        pass
    try:
        p.wait(timeout=2)
    except subprocess.TimeoutExpired:
        pass


def ler_hub_data(hub_data: Path = HUB_DATA):
    try:
        d = json.loads(hub_data.read_bytes().decode("utf-8"))
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


def marcar_titulos_alterados(dados: dict, valores=()) -> int:
    """08.5 (e): o título que a nuvem mostra é o que `limpar_saida` deixou (URL → «‹link›», segredo → «‹oculto›»…), e o
    pedido `task_patch`/`task_remove` leva esse título como `titulo_esperado`, que o PC compara com o ORIGINAL — sempre
    diferente, sempre recusado. Esta marca (`tituloAlterado: true`, só nas tarefas cujo título muda ao passar pela
    saída) deixa o site desligar a edição dessas tarefas («só no PC») em vez de deixar o clique falhar. A checagem do PC
    não muda. Devolve quantas tarefas foram marcadas."""
    n = 0
    for p in (dados or {}).get("projects") or []:
        for t in (p or {}).get("tasks") or []:
            titulo = (t or {}).get("title")
            if isinstance(titulo, str) and limpar_saida(titulo, valores)[0] != titulo:
                t["tituloAlterado"] = True
                n += 1
    return n


# ── texto que NUNCA sobe: só o botão (decisão de projeto) ──────────────────────────────────
#: o roteiro completo e o texto de um post de comunidade não vão para a nuvem: quem precisa revisar abre o botão (roteiro →
#: Doc, post → planilha). Os outros textos (outline, revisão, Faktencheck, narrativa, postagem_md, relatórios) sobem como antes.
#: Este é o ÚNICO ponto do corte e ele é por ESTRUTURA (tipo do item e nome do arquivo), nunca por busca no texto. Só o
#: caminho da nuvem passa por aqui: a API local, o terminal e as telas locais não mudam um byte.
NOMES_DE_ARQUIVO_SO_PELO_BOTAO = frozenset({"roteiro_completo"})
#: palavra de roteiro no NOME do arquivo (a pasta nunca conta). Os arquivos que sobem hoje (outline*, revisao, narrativa,
#: postagem, faktencheck*, relatórios) não têm nenhuma delas; por isso não há lista de «liberados»: um arquivo de roteiro não
#: passa só porque o nome também tem uma palavra liberada (roteiro-revisado.md, roteiro.postagem.md).
_ARQUIVO_DE_ROTEIRO_RE = re.compile(r"roteiro|rascunho|draft|script", re.I)
#: o que sobra do `detalhe` de um post online: números, tipo e data; nada que venha do texto dele (previa, opções, texto…)
DETALHE_DE_POST_QUE_FICA = frozenset({"linha", "tipo_post", "data", "job", "estado_mtime", "etapa_desconhecida",
                                      "montagem_desconhecida"})


def arquivo_so_pelo_botao(a) -> bool:
    """`arquivos[]` de um item: o texto do roteiro completo — pelo nome simbólico (`roteiro_completo`) ou, para um rascunho
    listado sob outro nome, pelo nome do ARQUIVO (roteiro.v2.md, rascunho…). Link (Doc) nunca é bloqueado: é o botão."""
    if not isinstance(a, dict) or a.get("tipo") != "arquivo":
        return False
    if a.get("nome") in NOMES_DE_ARQUIVO_SO_PELO_BOTAO or _ARQUIVO_DE_ROTEIRO_RE.search(str(a.get("nome") or "")):
        return True
    base = PureWindowsPath(str(a.get("caminho") or "")).name         # entende «/» e a barra invertida do Windows
    return bool(_ARQUIVO_DE_ROTEIRO_RE.search(base))


def so_pelo_botao_na_nuvem(dado):
    """Cópia de uma resposta sem o que só se lê pelo botão: tira o arquivo de roteiro de `arquivos[]` (sem `ver`, a tela não
    oferece um «ver» que daria 404) e troca tudo o que veio do texto de um post (item `tipo: post`) por um rótulo neutro que
    o identifica (código e data). A linha do post nunca fica em branco."""
    if isinstance(dado, list):
        return [so_pelo_botao_na_nuvem(x) for x in dado]
    if not isinstance(dado, dict):
        return dado
    out = {}
    for k, v in dado.items():
        if k == "arquivos" and isinstance(v, list):
            out[k] = [so_pelo_botao_na_nuvem(a) for a in v if not arquivo_so_pelo_botao(a)]
        else:
            out[k] = so_pelo_botao_na_nuvem(v)
    if out.get("tipo") == "post" and isinstance(out.get("item"), str) and isinstance(out.get("detalhe"), dict):
        det = {k: v for k, v in out["detalhe"].items() if k in DETALHE_DE_POST_QUE_FICA}
        data = det.get("data")
        det["previa_pt"] = f"post {out['item']}" + (f" · {data[:10]}" if isinstance(data, str) and data else "")
        out["detalhe"] = det
    return out


def _esperando(inbox: dict) -> list:
    """`[(projeto, item)]` dos itens que esperam GENTE: dele, de terceiro (a sócia) e os parados dele. «Ninguém roda»
    (`sem_dono`) não espera ninguém."""
    out, vistos = [], set()
    for g in inbox.get("grupos", []):
        for e in g.get("etapas", []):
            if e.get("sem_dono"):
                continue
            for it in e.get("itens", []):
                k = (g["projeto"], it["item"])
                if k not in vistos:
                    vistos.add(k)
                    out.append(k)
    return out


def montar_pacote(ctx, est, *, valores=(), hub_data: Path | None = HUB_DATA, pausado: bool = False,
                  senha_ligada: bool = False, cancelado: Callable[[], bool] = lambda: False,
                  donos_aviso: str = "") -> Pacote:
    """Monta tudo o que a nuvem mostra, já limpo. Nada de rede aqui."""
    t0 = time.perf_counter()
    pac = Pacote()
    bruto: dict = {}

    def pegar(chave, fn, *a):
        pac.desejadas.add(chave)
        try:
            bruto[chave] = fn(*a)
        except RespostaErro as exc:                               # sumiu entre uma leitura e outra: fica para o próximo
            pac.avisos.append(f"{chave}: {exc.detail}")
        return bruto.get(chave)

    reg = ctx.reg()
    cache = (reg, vista.resultados_do_cache(reg, est))           # o SQLite é lido UMA vez por passo
    ut = vista.ultimo_tick(est)
    info = respostas._daemon_info(ctx.pasta)
    leitura = {"versao": VERSAO, "ultimo_tick": ut, "gerado_em": ut,
               "pausado": bool(pausado), "tick_segundos": info.get("tick_segundos"),
               "dados_de": {p: r.dados_de for p, r in cache[1].items()},
               # épico 09: a troca de dono não pôde ser baixada neste tick ("" = tudo certo) — a faixa do site mostra
               "donos_aviso": donos_aviso or None}
    pac.desejadas.add(CHAVE_LEITURA)
    bruto[CHAVE_LEITURA] = leitura
    pegar("/autopilot/estado", respostas.montar_estado, ctx, est, cache)
    inbox = pegar("/autopilot/inbox", respostas.montar_inbox, ctx, est, cache)
    pegar("/autopilot/botoes", respostas.montar_botoes, ctx)
    pegar("/autopilot/config", respostas.montar_config, ctx, senha_ligada)
    pegar("/autopilot/pendencias", respostas.montar_pendencias, ctx)
    # o que ele/ela LÊ para decidir: o detalhe do item parado em gente + os textos inline (outline, relatório…)
    for p, i in (_esperando(inbox) if inbox else []):
        if cancelado():
            break
        det = pegar(chave_item(p, i), respostas.montar_item, ctx, est, p, i)
        for a in (det or {}).get("arquivos", []):
            ver = a.get("ver")
            if not ver or arquivo_so_pelo_botao(a):                # roteiro: só o botão do Doc (e a chave velha é apagada)
                continue
            pac.desejadas.add(ver)                                # a chave é a rota `ver` exatamente (o front a busca assim)
            try:
                arq = respostas.achar_arquivo(ctx, est, p, i, a["nome"])
                texto = respostas.ler_arquivo(ctx, arq)
            except (RespostaErro, OSError) as exc:
                pac.avisos.append(f"{ver}: {getattr(exc, 'detail', exc)}")
                continue
            if len(texto.encode("utf-8")) > TEXTO_MAX_BYTES:
                pac.avisos.append(f"{ver}: mais de {TEXTO_MAX_BYTES // 1024} KB — fica só no PC")
                continue
            bruto[ver] = {"texto": texto}
    pegar("/autopilot/mapa", respostas.montar_mapa, ctx, est, cache)
    for p in reg.loops:
        pegar(f"/autopilot/projetos/{_enc(p)}/loop", respostas.montar_loop, ctx, est, p, cache)
        pegar(f"/autopilot/projetos/{_enc(p)}/itens", respostas.montar_itens_do_projeto, ctx, est, p, cache)
    pegar("/autopilot/agentes", respostas.montar_agentes, ctx, est)
    hub_cru = None
    if hub_data is not None:
        pac.desejadas.add(CHAVE_HUB_DATA)
        d = ler_hub_data(hub_data)
        if d is not None:
            marcar_titulos_alterados(d, valores)
            bruto[CHAVE_HUB_DATA] = d
            hub_cru = d                                          # só para os links: o snapshot leva a cópia limpa
        else:
            pac.avisos.append("hub-data.json ausente ou ilegível")
    try:
        pac.links = montar_links(ctx, reg, cache[1], hub_cru, valores)
    except Exception as exc:                                     # noqa: BLE001 — links que falham nunca derrubam o resto
        pac.links = None
        pac.avisos.append(f"links: não consegui montar ({type(exc).__name__}) — nada sobe e nada é apagado")
    # a saída única
    for chave, dado in bruto.items():
        limpo, c = limpar_saida(so_pelo_botao_na_nuvem(dado), valores)
        pac.dados[chave] = limpo
        pac.contagem_por_chave[chave] = c
        pac.contagem.somar(c)
    pac.ms_montagem = (time.perf_counter() - t0) * 1000
    return pac


# ── links permanentes (tabela `links`) ────────────────────────────────────────────────────────────────
def chave_link(projeto: str, item: str, nome: str) -> str:
    """A chave do link em `nuvem.json` (sem URL): `projeto/item/nome`, cada parte codificada (a `/` nunca aparece dentro).
    Link de projeto (do `hub-data.json`) tem o item VAZIO: `synkra-hub//synkra-hub%3Alink%3A0`."""
    return "/".join(_enc(x) for x in (projeto, item, nome))


def _partes_da_chave_link(chave: str) -> tuple | None:
    partes = chave.split("/")
    return tuple(unquote(x) for x in partes) if len(partes) == 3 else None


def _chave_e_de_projeto(chave: str) -> bool:
    partes = _partes_da_chave_link(chave)
    return partes is not None and partes[1] == ""


def hash_link(linha: dict) -> str:
    return hashlib.sha256(json.dumps([linha["url"], linha.get("rotulo")], ensure_ascii=False,
                                     separators=(",", ":")).encode("utf-8")).hexdigest()


@dataclass
class LinksPacote:
    """O que a tabela `links` deveria ter agora. `linhas`: `(projeto, item, nome) -> {url, rotulo}`. `itens_completo` /
    `projetos_completo`: a leitura daquele tipo foi inteira (só então um link ausente pode virar candidato a apagar)."""
    linhas: dict = field(default_factory=dict)
    itens_completo: bool = False
    projetos_completo: bool = False
    candidatos: int = 0             # endereços lidos (de item + de projeto)
    so_pc: int = 0                  # https público que o filtro barrou: tem algum segredo dentro (a planilha bem formada NÃO cai aqui)
    locais: int = 0                 # não é https público: caminho do PC, localhost, rede interna, http…
    invalidos: int = 0              # passou no filtro mas não cabe nos limites do banco (campo grande demais)

    @property
    def de_item(self) -> int:
        return sum(1 for k in self.linhas if k[1] != "")

    @property
    def de_projeto(self) -> int:
        return sum(1 for k in self.linhas if k[1] == "")


def ler_links_do_pc(pasta: Path):
    """`estado/links.json` (`{projeto: {item: {nome: url ou caminho}}}`, as URLs de `Item.privado`) ou `None` se ausente ou
    ilegível — diferente de «vazio»: quem decide apagar precisa saber a diferença."""
    try:
        d = json.loads((Path(pasta) / "links.json").read_bytes().decode("utf-8"))
    except (OSError, ValueError):
        return None
    return d if isinstance(d, dict) else None


def montar_links(ctx, reg, resultados, hub, valores=()) -> LinksPacote:
    """O que deveria estar na tabela `links`. Só passa o que `respostas.link_pode_ir_para_a_nuvem` aceita. Nada de rede,
    e nenhuma URL sai daqui para log ou aviso: só contagens."""
    from .comandos import link_publico                      # import tardio: `comandos` importa este módulo
    lk = LinksPacote()
    vistos: set = set()
    try:
        ids_de_planilha = list(ctx.segredos())               # os ids das planilhas dos canais (a origem deles é o registro)
    except Exception:                                        # noqa: BLE001
        ids_de_planilha = []

    def oferecer(chave: tuple, url, rotulo) -> None:
        if not isinstance(url, str) or not url.strip() or chave in vistos:
            return
        vistos.add(chave)
        lk.candidatos += 1
        if not respostas.link_pode_ir_para_a_nuvem(url, valores, ids_de_planilha):
            if link_publico(url)[0]:
                lk.so_pc += 1
            else:
                lk.locais += 1
            return
        projeto, item, nome = chave
        if (not 1 <= len(projeto) <= 200 or len(item) > 200 or not 1 <= len(nome) <= 200
                or (rotulo is not None and len(rotulo) > 300)):
            lk.invalidos += 1                               # o banco recusaria o lote inteiro por causa deste
            return
        lk.linhas[chave] = {"url": url, "rotulo": rotulo}

    mapa = ler_links_do_pc(ctx.pasta)
    if mapa:                                                # vazio ou ilegível = leitura incompleta (não apaga nada)
        lk.itens_completo = True
        for projeto, itens in mapa.items():
            for item, nomes in (itens.items() if isinstance(itens, dict) else ()):
                for nome, url in (nomes.items() if isinstance(nomes, dict) else ()):
                    if isinstance(projeto, str) and isinstance(item, str) and isinstance(nome, str):
                        oferecer((projeto, item, nome), url, None)
    for projeto, res in (resultados or {}).items():         # o Doc de fontes publicado mora no `fontes.json` da produção
        lp = reg.loops.get(projeto)
        for it in (res.itens if lp is not None else ()):
            if it.tipo == "video":
                oferecer((projeto, it.item, "fontes_pub"), respostas.url_fontes_pub(reg, lp, it), None)
    projetos = (hub or {}).get("projects") if isinstance(hub, dict) else None
    if isinstance(projetos, list) and projetos:
        lk.projetos_completo = True
        for pr in projetos:
            if not isinstance(pr, dict) or not isinstance(pr.get("id"), str):
                continue
            for ln in pr.get("links") or []:
                if isinstance(ln, dict) and isinstance(ln.get("id"), str):
                    # o rótulo vai igual ao do snapshot (mesma limpeza): o site confere antes de abrir
                    rotulo = limpar_saida(ln["label"], valores)[0] if isinstance(ln.get("label"), str) else ""
                    oferecer((pr["id"], "", ln["id"]), ln.get("url"), rotulo)
    return lk


# ── estado em disco (`estado/nuvem.json`) ─────────────────────────────────────────────────────────────
class EstadoNuvem:
    """`{versao, chaves: {chave: hash}, orfaos_conferidos}`. Ilegível ou ausente = reenviar tudo."""

    def __init__(self, arq: Path):
        self.arq = Path(arq)
        self.chaves: dict = {}
        self.orfaos_conferidos = False
        self.recomecou = True
        #: links permanentes: `{chave_link: hash(url, rótulo)}` — SÓ o hash, nunca o endereço; `links_ausentes` conta os
        #: passos seguidos sem o link na leitura (só apaga depois de `LINKS_PASSOS_ANTES_DE_APAGAR`)
        self.links: dict = {}
        self.links_ausentes: dict = {}
        self.links_orfaos_conferidos = False
        try:
            d = json.loads(self.arq.read_bytes().decode("utf-8"))
            ch = d.get("chaves") if isinstance(d, dict) else None
            if isinstance(ch, dict) and all(isinstance(k, str) and isinstance(v, str) for k, v in ch.items()):
                self.chaves = dict(ch)
                self.orfaos_conferidos = bool(d.get("orfaos_conferidos"))
                self.recomecou = False
            lk = d.get("links") if isinstance(d, dict) else None
            if isinstance(lk, dict) and all(isinstance(k, str) and isinstance(v, str) for k, v in lk.items()):
                self.links = dict(lk)
                self.links_orfaos_conferidos = bool(d.get("links_orfaos_conferidos"))
                au = d.get("links_ausentes")
                if isinstance(au, dict):
                    self.links_ausentes = {k: v for k, v in au.items() if isinstance(k, str) and isinstance(v, int) and k in self.links}
        except (OSError, ValueError):
            pass

    def gravar(self) -> None:
        d = {"versao": 1, "orfaos_conferidos": self.orfaos_conferidos, "chaves": self.chaves,
             "links": self.links, "links_ausentes": self.links_ausentes, "links_orfaos_conferidos": self.links_orfaos_conferidos}
        arquivo.gravar(self.arq, json.dumps(d, ensure_ascii=False, indent=1, sort_keys=True).encode("utf-8"))


@dataclass
class Plano:
    enviar: list = field(default_factory=list)
    iguais: list = field(default_factory=list)
    apagar: list = field(default_factory=list)


def planejar(pac: Pacote, est: EstadoNuvem) -> tuple:
    """`(Plano, hashes)`. Apaga só o que NÃO é mais desejado (uma chave que falhou ao montar fica como está)."""
    hashes = {k: hash_da_chave(k, v) for k, v in pac.dados.items()}
    pl = Plano()
    for k, h in hashes.items():
        (pl.iguais if est.chaves.get(k) == h else pl.enviar).append(k)
    pl.apagar = sorted(k for k in est.chaves if k not in pac.desejadas)
    return pl, hashes


# ── HTTP (Supabase REST) ──────────────────────────────────────────────────────────────────────────────
class ErroRede(Exception):
    """Falha de rede ou resposta recusada. A mensagem JÁ vem sem a chave."""


class Cortado(Exception):
    """O prazo total do passo acabou (ou o tick desistiu do fio)."""


class _Conexao(http.client.HTTPSConnection):
    """HTTPS por IPv4 (o IPv6 desta máquina está desligado; o AAAA faria o connect esperar à toa)."""

    def connect(self):
        info = socket.getaddrinfo(self.host, self.port, socket.AF_INET, socket.SOCK_STREAM)
        sock = socket.create_connection((info[0][4][0], self.port), self.timeout)
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


class _ConexaoHttp(http.client.HTTPConnection):
    def connect(self):
        info = socket.getaddrinfo(self.host, self.port, socket.AF_INET, socket.SOCK_STREAM)
        self.sock = socket.create_connection((info[0][4][0], self.port), self.timeout)


class Http:
    """Um cliente mínimo do PostgREST do Supabase. Uma conexão reaproveitada dentro do passo; NUNCA segue redirecionamento."""

    def __init__(self, cfg: Config):
        self.cfg = cfg
        u = urlsplit(cfg.url)
        self._https = u.scheme == "https"
        self._host, self._porta = u.hostname, u.port or (443 if self._https else 80)
        self._conn = None
        self._ctx = ssl.create_default_context() if self._https else None
        #: 08.3: a hora do SERVIDOR (cabeçalho `Date` da última resposta) e o relógio monotônico daquele instante —
        #: o relógio do PC pode estar errado; o vencimento de 24 h de um comando se mede contra a hora do servidor
        self.data_servidor: datetime | None = None
        self._mono_data = 0.0

    def agora_servidor(self) -> datetime | None:
        """A hora do servidor AGORA (a do último `Date` + o que passou desde então), em UTC; `None` = nenhuma resposta
        trouxe `Date` (quem chama decide o plano B)."""
        if self.data_servidor is None:
            return None
        from datetime import timedelta
        return self.data_servidor + timedelta(seconds=time.monotonic() - self._mono_data)

    def _cabecalhos(self, corpo: bool, prefer: str | None = None) -> dict:
        k = self.cfg.chave.valor()
        h = {"apikey": k, "Accept": "application/json", "User-Agent": f"synkra-hub-nuvem/{VERSAO}"}
        if self.cfg.jwt_legado:                    # chave nova `sb_secret_…` NÃO é JWT: só o `apikey` (docs do Supabase)
            h["Authorization"] = f"Bearer {k}"
        if corpo:
            h["Content-Type"] = "application/json"
            h["Prefer"] = prefer or "resolution=merge-duplicates,return=minimal"
        return h

    def abortar(self) -> None:
        """Chamado pelo tick quando o prazo estoura: fecha o socket por baixo do fio, que acorda com erro."""
        c = self._conn
        if c is not None:
            try:
                if c.sock is not None:
                    c.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                c.close()
            except OSError:
                pass

    def fechar(self) -> None:
        c, self._conn = self._conn, None
        if c is not None:
            try:
                c.close()
            except OSError:
                pass

    def _nova(self, restante: float):
        if self._https:
            return _Conexao(self._host, self._porta, timeout=restante, context=self._ctx)
        return _ConexaoHttp(self._host, self._porta, timeout=restante)

    def pedir(self, metodo: str, caminho: str, corpo: bytes | None, prazo: float, cancelar: threading.Event,
              max_resposta: int = 64 * 1024, *, prefer: str | None = None, reenviar: bool = True,
              fresca: bool = False) -> tuple:
        """`prefer`: o cabeçalho `Prefer` de um pedido com corpo (padrão: o upsert sem eco). `reenviar=False`: uma
        conexão reaproveitada que caiu NÃO dispara uma 2ª tentativa (o 1º PATCH pode ter chegado — nunca duplicar um
        pedido que não é idempotente). `fresca=True`: começa numa conexão nova (nenhuma conexão velha no caminho)."""
        if fresca:
            self.fechar()
        for tentativa in (0, 1):
            restante = prazo - time.monotonic()
            if restante <= 0 or cancelar.is_set():
                raise Cortado("prazo do passo esgotado")
            try:
                if self._conn is None:
                    self._conn = self._nova(restante)
                self._conn.timeout = restante
                if self._conn.sock is not None:
                    self._conn.sock.settimeout(restante)
                self._conn.request(metodo, caminho, body=corpo, headers=self._cabecalhos(corpo is not None, prefer))
                r = self._conn.getresponse()
                dados = r.read(max_resposta)
                self._anotar_data(r.getheader("Date"))
                if r.will_close:
                    self.fechar()
                break
            except (http.client.RemoteDisconnected, ConnectionResetError, BrokenPipeError) as exc:
                self.fechar()
                if tentativa == 0 and reenviar and not cancelar.is_set():
                    continue                       # conexão reaproveitada que o servidor já tinha fechado: 1 nova tentativa
                raise ErroRede(_sem_chave(f"{type(exc).__name__}", self.cfg)) from None
            except (OSError, http.client.HTTPException, ssl.SSLError) as exc:
                self.fechar()
                if cancelar.is_set() or prazo - time.monotonic() <= 0:
                    raise Cortado("prazo do passo esgotado") from None
                raise ErroRede(_sem_chave(f"{type(exc).__name__}: {exc}", self.cfg)) from None
        if 300 <= r.status < 400:
            raise ErroRede(f"o servidor respondeu {r.status} (redirecionamento) — não sigo: a chave iria junto")
        return r.status, dados

    def _anotar_data(self, cabecalho: str | None) -> None:
        if not cabecalho:
            return
        try:
            d = parsedate_to_datetime(cabecalho)
        except (TypeError, ValueError):
            return
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        self.data_servidor, self._mono_data = d.astimezone(timezone.utc), time.monotonic()


def _sem_chave(texto: str, cfg: Config | None) -> str:
    extra = [cfg.chave.valor()] if cfg is not None else []
    return segredo.redigir(str(texto), extra + segredo.valores_do_processo())[:400]


def _agora_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


# ── o trabalhador ─────────────────────────────────────────────────────────────────────────────────────
@dataclass
class Resultado:
    pulou: str = ""                 # por que nem começou (fio anterior vivo)
    ok: bool = False                # o passo foi até o fim sem erro e sem corte
    cortou: bool = False            # o prazo acabou no meio (o resto fica para o próximo tick)
    erro: str = ""
    enviadas: int = 0
    iguais: int = 0
    apagadas: int = 0
    links_enviados: int = 0         # linhas da tabela `links` que subiram (novas ou mudadas)
    links_apagados: int = 0
    bytes_enviados: int = 0
    pedidos: int = 0
    ms: float = 0.0
    ms_montagem: float = 0.0
    sync: str = ""
    avisos: list = field(default_factory=list)
    contagem: Contagem = field(default_factory=Contagem)


@dataclass
class Passo:
    """O que uma etapa extra (a fila de comandos, 08.3) recebe: o contexto do passo e o prazo que sobra."""
    ctx: object
    est: Estado
    http: Http
    prazo: float                    # `time.monotonic()` absoluto
    cancelar: threading.Event
    pausado: bool

    def restante(self) -> float:
        return self.prazo - time.monotonic()


class Trabalhador:
    def __init__(self, cfg: Config, *, pasta: Path, db: Path, loops: Path | None = None, raiz: Path = RAIZ_HUB,
                 hub_data: Path | None = HUB_DATA, teto_s: float = TETO_S, teto_apos_falha_s: float = TETO_APOS_FALHA_S,
                 sync=_gerar_sync, valores=None, pendencias_arq: Path | None = None, global_yaml: Path | None = None,
                 carregar_registro=None, senha_ligada: bool = False, comandos: bool = False, memoria: Path | None = None,
                 executar=None):
        self.cfg = cfg
        self.pasta, self.db, self.raiz = Path(pasta), Path(db), Path(raiz)
        self.hub_data, self.teto_s, self.teto_apos_falha_s = hub_data, teto_s, teto_apos_falha_s
        self._sync = sync
        self._valores = valores
        self._senha_ligada = senha_ligada
        self.ctx = respostas.Contexto(pasta=self.pasta, db=self.db, loops=loops, pendencias_arq=pendencias_arq,
                                      global_yaml=global_yaml,
                                      carregar_registro=carregar_registro or (lambda: registro.carregar(loops)))
        self.estado_nuvem = EstadoNuvem(self.pasta / "nuvem.json")
        self.etapas: list = []                      # `callable(Passo)`, na ordem, antes do batimento
        #: 08.3 — a fila de cliques do site. SÓ o daemon liga (`comandos=True`): `nuvem --uma-vez`, `--simular` e os testes
        #: de envio não tocam em `comandos` (nenhum pedido, nenhum arquivo). `memoria` = a pasta de memória que o
        #: `tipo: hub` grava (None = a padrão do hub; os testes passam uma temporária); `executar` = o `acoes.executar`.
        self.fila = None
        if comandos:
            from . import comandos as _comandos
            self.fila = _comandos.Fila(self, executar=executar, memoria=memoria)
            self.etapas.append(self.fila.etapa)
        self._fio: threading.Thread | None = None
        self._cancelar = threading.Event()
        self._http: Http | None = None
        self._falhas = 0
        self._log_ok = True
        self._pessoas_conferidas = False
        self.donos_aviso = ""                       # o último aviso da troca de dono ("" = a tabela foi baixada neste tick)
        self._donos_log = ""                        # o último motivo de falha já escrito no log (não repete a cada tick)
        self._aviso_links = ""                      # o último aviso dos links já escrito no log (não repete a cada tick)
        self.ultimo = Resultado()

    # ── o tick chama isto ──
    def passo(self) -> Resultado:
        """Nunca levanta e nunca passa de `teto_s` (3 s depois de uma falha de rede). O trabalho roda num fio."""
        if self._fio is not None and self._fio.is_alive():
            r = Resultado(pulou="o envio anterior ainda não terminou (rede lenta): pulo este tick")
            self._avisar_se_mudou(r)
            return r
        teto = self.teto_s if self._falhas == 0 else min(self.teto_s, self.teto_apos_falha_s)
        cancelar = threading.Event()
        self._cancelar = cancelar
        res = Resultado()
        t0 = time.monotonic()
        prazo = t0 + max(0.2, teto - FOLGA_S)
        http = Http(self.cfg)
        self._http = http
        fio = threading.Thread(target=self._rodar, args=(res, cancelar, prazo, http), name="nuvem", daemon=True)
        self._fio = fio
        fio.start()
        fio.join(teto)
        if fio.is_alive():                          # estourou: o tick segue; o fio acorda com o socket fechado
            cancelar.set()
            http.abortar()
            res.cortou = True
            res.erro = res.erro or f"passou de {teto:.0f} s — o que faltou fica para o próximo tick"
        res.ms = (time.monotonic() - t0) * 1000
        self._contabilizar(res)
        self.ultimo = res
        return res

    def _contabilizar(self, res: Resultado) -> None:
        progresso = res.enviadas > 0 or res.apagadas > 0
        if res.erro and not progresso:
            self._falhas += 1
        elif not res.erro or progresso:
            self._falhas = 0
        self._avisar_se_mudou(res)

    def _avisar_se_mudou(self, res: Resultado) -> None:
        """Um aviso quando a falha começa e a cada 10 falhas seguidas; um aviso quando volta. Nada a cada tick."""
        if res.pulou:
            log.warning("nuvem: %s", res.pulou)
            return
        if res.erro:
            if self._falhas == 1 or (self._falhas and self._falhas % 10 == 0):
                log.warning("nuvem: %s (falha seguida nº %s; o daemon segue normal)", _sem_chave(res.erro, self.cfg),
                            self._falhas)
            self._log_ok = False
        else:
            if not self._log_ok:
                log.info("nuvem: voltou — %s chave(s) enviada(s)", res.enviadas)
            self._log_ok = True

    # ── 08.3: a fila de cliques (só com `comandos=True`) ──
    def enviando(self) -> bool:
        """O fio do envio está vivo (a fila de cliques não se sobrepõe a ele)."""
        return self._fio is not None and self._fio.is_alive()

    def iniciar(self) -> None:
        if self.fila is not None:
            self.fila.iniciar()

    def encerrar(self, espera_s: float = 20.0) -> None:
        if self.fila is not None:
            self.fila.encerrar(espera_s)

    # ── o fio ──
    def _rodar(self, res: Resultado, cancelar: threading.Event, prazo: float, http: Http) -> None:
        est = None
        try:
            from .daemon import ler_controle
            pausado = bool(ler_controle(self.pasta).get("pausado"))
            if self.hub_data is not None and self._sync is not None and not cancelar.is_set():
                folga = prazo - time.monotonic() - 3.0                  # sobra tempo para montar e enviar
                if folga > 0.5:
                    res.sync = self._sync(self.raiz, min(SYNC_TETO_S, folga), hub_data=self.hub_data)
            est = Estado(self.db)                                       # aberto E fechado neste fio
            self._baixar_donos(http, prazo, cancelar)                   # ANTES do pacote: o `dono` de cada item já sai trocado
            valores = list(self._valores() if callable(self._valores) else (self._valores or ()))
            valores += list(self.ctx.segredos()) + segredo.valores_do_processo() + [self.cfg.chave.valor()]
            pac = montar_pacote(self.ctx, est, valores=valores, hub_data=self.hub_data, pausado=pausado,
                                senha_ligada=self._senha_ligada, cancelado=cancelar.is_set, donos_aviso=self.donos_aviso)
            res.avisos, res.contagem, res.ms_montagem, = pac.avisos, pac.contagem, pac.ms_montagem
            self._enviar(pac, res, http, prazo, cancelar)
            if cancelar.is_set():
                raise Cortado("cancelado")
            self._enviar_links(pac, res, http, prazo, cancelar)
            self._conferir_pessoas(http, prazo, cancelar)
            for etapa in self.etapas:
                try:
                    etapa(Passo(ctx=self.ctx, est=est, http=http, prazo=prazo, cancelar=cancelar, pausado=pausado))
                except Cortado:
                    raise
                except Exception as exc:                                # noqa: BLE001 — uma etapa extra nunca tira o batimento
                    res.avisos.append(_sem_chave(f"etapa {getattr(etapa, '__qualname__', '?')}: {type(exc).__name__}: {exc}",
                                                 self.cfg))
                    log.warning("nuvem: %s", res.avisos[-1])
            self._batimento(http, prazo, cancelar, pausado, res)
            res.ok = True
        except Cortado:
            res.cortou = True
            res.erro = res.erro or "prazo do passo esgotado — o que faltou fica para o próximo tick"
        except ErroRede as exc:
            res.erro = str(exc)
        except Exception as exc:                                        # noqa: BLE001 — o tick nunca cai por causa daqui
            res.erro = _sem_chave(f"{type(exc).__name__}: {exc}", self.cfg)
        finally:
            http.fechar()
            if est is not None:
                try:
                    est.fechar()
                except Exception:                                       # noqa: BLE001
                    pass

    def _enviar(self, pac: Pacote, res: Resultado, http: Http, prazo: float, cancelar: threading.Event) -> None:
        plano, hashes = planejar(pac, self.estado_nuvem)
        res.iguais = len(plano.iguais)
        agora_s = _agora_iso()
        lote, bytes_lote = [], 0

        def descarregar():
            nonlocal lote, bytes_lote
            if not lote:
                return
            corpo = json.dumps([{"chave": k, "dados": pac.dados[k], "atualizado_em": agora_s} for k in lote],
                                ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            st, resp = http.pedir("POST", "/rest/v1/snapshot?on_conflict=chave", corpo, prazo, cancelar)
            res.pedidos += 1
            if st not in (200, 201, 204):
                raise ErroRede(_sem_chave(f"o servidor recusou o envio ({st}): {resp[:200].decode('utf-8', 'replace')}",
                                          self.cfg))
            for k in lote:                                              # SÓ agora o hash vale: o servidor aceitou
                self.estado_nuvem.chaves[k] = hashes[k]
            self.estado_nuvem.gravar()
            res.enviadas += len(lote)
            res.bytes_enviados += len(corpo)
            lote, bytes_lote = [], 0

        for k in plano.enviar:
            n = pac.bytes_da(k)
            if lote and (bytes_lote + n > LOTE_BYTES or len(lote) >= LOTE_LINHAS):
                descarregar()
            lote.append(k)
            bytes_lote += n
        descarregar()
        # linhas que não existem mais (item que parou de esperar gente): apaga — nada fica velho na nuvem
        orfaos = []
        if not self.estado_nuvem.orfaos_conferidos:
            orfaos = self._orfaos_na_nuvem(pac, http, prazo, cancelar)
        for k in (plano.apagar + orfaos)[:MAX_APAGAR_POR_PASSO]:
            st, resp = http.pedir("DELETE", "/rest/v1/snapshot?chave=eq." + quote(k, safe=""), None, prazo, cancelar)
            res.pedidos += 1
            if st not in (200, 204):
                raise ErroRede(_sem_chave(f"o servidor recusou apagar ({st}): {resp[:200].decode('utf-8', 'replace')}",
                                          self.cfg))
            self.estado_nuvem.chaves.pop(k, None)
            res.apagadas += 1
            self.estado_nuvem.gravar()

    # ── a troca de dono por etapa (épico 09 · 09.1) ──
    COLUNAS_DONOS = "projeto,etapa,dono,quem,prazo_dias,responsavel,atualizado_por,atualizado_em"

    def _baixar_donos(self, http: Http, prazo: float, cancelar: threading.Event) -> None:
        """Baixa a tabela `donos` (a exceção por `(projeto, etapa)`; tabela vazia = o padrão do registro em tudo), põe em
        vigor e guarda a cópia com a hora. NUNCA levanta por causa da tabela: rede fora / servidor recusando = usa a última
        cópia (`estado/donos.json`) e deixa o aviso em `self.donos_aviso`; sem cópia nenhuma vale o padrão do registro. Só o
        prazo do passo (`Cortado`) sobe, como em toda etapa. A tabela ainda não criada (migração 0002 por rodar) é lida como
        vazia, sem aviso: é um estado de instalação, não uma falha."""
        try:
            st, resp = http.pedir("GET", f"/rest/v1/donos?select={self.COLUNAS_DONOS}&limit=5000", None, prazo, cancelar,
                                  max_resposta=2 * 1024 * 1024)
        except ErroRede as exc:
            self._donos_da_copia("sem rede", _sem_chave(str(exc), self.cfg))
            return
        if st == 404 and (b"PGRST205" in resp or b"42P01" in resp):        # a tabela ainda não existe na nuvem
            self._donos_em_vigor([], None)
            self._donos_registrar("a tabela `donos` ainda não existe na nuvem (rode a migração 0002) — vale o padrão do registro")
            return
        linhas = None
        if st == 200:
            try:
                linhas = json.loads(resp.decode("utf-8"))
            except ValueError:
                linhas = None
        if not isinstance(linhas, list):
            motivo = f"a nuvem recusou a leitura ({st})" if st != 200 else "a nuvem devolveu um formato que não entendo"
            self._donos_da_copia(motivo, _sem_chave(f"{motivo}: {resp[:200].decode('utf-8', 'replace')}", self.cfg))
            return
        self._donos_em_vigor(linhas, _agora_iso())
        self._donos_registrar("")

    def _donos_em_vigor(self, linhas: list, quando: str | None) -> None:
        """A tabela baixada passa a valer e vira a cópia local. Disco que não deixa gravar NÃO tira a troca de vigor (só o
        «sem rede» de depois fica sem cópia) e vai ao log."""
        pessoas.usar_donos(linhas)
        self.donos_aviso = ""
        try:
            donos.gravar_copia(self.pasta, linhas, quando, "")
        except OSError as exc:
            self._donos_registrar(f"não gravei estado/donos.json ({type(exc).__name__}): sem rede, a próxima subida usa o padrão")

    def _donos_da_copia(self, motivo: str, detalhe: str) -> None:
        """O download falhou: a ÚLTIMA cópia (com a hora) passa a valer e a faixa avisa; sem cópia, o padrão do registro."""
        c = donos.ler_copia(self.pasta)
        pessoas.usar_donos(c.linhas if c.quando else [])
        self.donos_aviso = donos.aviso_sem_rede(c, motivo)
        try:
            donos.gravar_copia(self.pasta, c.linhas if c.quando else [], c.quando, self.donos_aviso)
        except OSError:
            pass
        self._donos_registrar(f"{self.donos_aviso} ({detalhe})")

    def _donos_registrar(self, texto: str) -> None:
        """Uma linha no `daemon.log` quando o motivo MUDA (não a cada tick); `""` = voltou ao normal."""
        if texto == self._donos_log:
            return
        if texto:
            log.warning("nuvem: %s", texto)
        elif self._donos_log:
            log.info("nuvem: a tabela `donos` voltou a ser baixada")
        self._donos_log = texto

    # ── links permanentes ──
    def _avisar_links(self, res: Resultado, texto: str) -> None:
        """Um aviso dos links (sem URL, sem chave): vai ao resultado e UMA vez ao log (de novo só se o texto mudar)."""
        texto = _sem_chave(texto, self.cfg)
        res.avisos.append(texto)
        if texto != self._aviso_links:
            log.warning("nuvem: %s (o resto do envio segue normal)", texto)
        self._aviso_links = texto

    def _enviar_links(self, pac: Pacote, res: Resultado, http: Http, prazo: float, cancelar: threading.Event) -> None:
        """A tabela `links`: sobe só o que é novo ou mudou e apaga o que sumiu. Uma recusa do servidor (tabela ainda sem
        a migração, 4xx/5xx) ou uma falha de rede aqui vira AVISO: o snapshot, a fila e o batimento seguem. Só o prazo do
        passo (`Cortado`) sobe, como em qualquer outra etapa. Leitura que falhou (`pac.links is None`) = nada sobe e nada
        é apagado."""
        if pac.links is None:
            return
        antes = len(res.avisos)
        try:
            self._sincronizar_links(pac.links, res, http, prazo, cancelar)
        except ErroRede as exc:
            self._avisar_links(res, f"links: {exc}")
        if len(res.avisos) == antes:
            self._aviso_links = ""

    def _sincronizar_links(self, lk: LinksPacote, res: Resultado, http: Http, prazo: float, cancelar: threading.Event) -> None:
        est = self.estado_nuvem
        desejadas = {chave_link(*k): (k, linha) for k, linha in lk.linhas.items()}
        hashes = {ks: hash_link(linha) for ks, (_, linha) in desejadas.items()}
        if not est.links_orfaos_conferidos:
            self._orfaos_links(est, http, prazo, cancelar, res)       # falhou? segue: o envio e o sumiço dos conhecidos não dependem dele
        # 1) o que é novo ou mudou
        enviar = [ks for ks, h in hashes.items() if est.links.get(ks) != h]
        agora_s = _agora_iso()
        for i in range(0, len(enviar), LINKS_LOTE_LINHAS):
            lote = enviar[i:i + LINKS_LOTE_LINHAS]
            corpo = json.dumps([{"projeto": k[0], "item": k[1], "nome": k[2], "url": linha["url"], "rotulo": linha["rotulo"],
                                 "atualizado_em": agora_s} for k, linha in (desejadas[ks] for ks in lote)],
                               ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            st, _ = http.pedir("POST", "/rest/v1/links?on_conflict=projeto,item,nome", corpo, prazo, cancelar)
            res.pedidos += 1
            if st not in (200, 201, 204):                   # o corpo da resposta NÃO entra em lugar nenhum (pode ecoar a linha)
                self._avisar_links(res, f"links: o servidor recusou o envio ({st})")
                return
            for ks in lote:                                 # SÓ agora o hash vale: o servidor aceitou
                est.links[ks] = hashes[ks]
                est.links_ausentes.pop(ks, None)
            est.gravar()
            res.links_enviados += len(lote)
            res.bytes_enviados += len(corpo)
        # 2) o que sumiu
        mudou = False
        for ks in [k for k in est.links_ausentes if k in hashes or k not in est.links]:
            est.links_ausentes.pop(ks)                      # voltou (ou já se foi): a contagem recomeça
            mudou = True
        ausentes = [ks for ks in est.links if ks not in hashes]
        elegiveis = []
        for projeto_kind, completo in ((True, lk.projetos_completo), (False, lk.itens_completo)):
            do_tipo = [ks for ks in ausentes if _chave_e_de_projeto(ks) == projeto_kind]
            conhecidos = sum(1 for ks in est.links if _chave_e_de_projeto(ks) == projeto_kind)
            if not do_tipo or not completo:                 # leitura ilegível, vazia ou sem o hub-data: não apaga nem conta
                continue
            if len(do_tipo) > max(LINKS_ALARME_MINIMO, conhecidos // 2):
                self._avisar_links(res, f"links: {len(do_tipo)} de {conhecidos} {'de projeto' if projeto_kind else 'de item'} "
                                        f"sumiram de uma vez — leitura parcial, nada é apagado")
                continue
            elegiveis += do_tipo
        for ks in elegiveis:
            est.links_ausentes[ks] = est.links_ausentes.get(ks, 0) + 1
            mudou = True
        prontos = [ks for ks in elegiveis if est.links_ausentes[ks] >= LINKS_PASSOS_ANTES_DE_APAGAR][:MAX_LINKS_APAGAR_POR_PASSO]
        for ks in prontos:
            p = _partes_da_chave_link(ks)
            if p is None:
                est.links.pop(ks, None)
                est.links_ausentes.pop(ks, None)
                continue
            q = "&".join(f"{c}=eq.{quote(v, safe='')}" for c, v in zip(("projeto", "item", "nome"), p))
            st, _ = http.pedir("DELETE", f"/rest/v1/links?{q}", None, prazo, cancelar)
            res.pedidos += 1
            if st not in (200, 204):
                self._avisar_links(res, f"links: o servidor recusou apagar ({st})")
                break
            est.links.pop(ks, None)
            est.links_ausentes.pop(ks, None)
            res.links_apagados += 1
            mudou = True
        if mudou:
            est.gravar()

    def _orfaos_links(self, est: EstadoNuvem, http: Http, prazo: float, cancelar: threading.Event, res: Resultado) -> bool:
        """Depois de um recomeço (sem `nuvem.json`) a tabela pode ter linhas que o PC já não deseja: lista as chaves UMA vez
        e as põe no estado (hash vazio = «existe lá, conteúdo desconhecido»), para a rotina de sumiço tratar como qualquer
        outra — com a mesma cautela. Falha aqui = aviso e tenta de novo no próximo passo (devolve falso)."""
        achadas: list = []
        offset = 0                                          # avança pelo que o servidor DEVOLVEU, não por um tamanho fixo
        for _ in range(LINKS_MAX_PAGINAS):                  # página a página, em ordem estável, até uma página VAZIA
            st, resp = http.pedir("GET", f"/rest/v1/links?select=projeto,item,nome&order=projeto,item,nome"
                                         f"&limit={LINKS_PAGINA}&offset={offset}", None, prazo, cancelar,
                                  max_resposta=2 * 1024 * 1024)
            if st != 200:
                self._avisar_links(res, f"links: não consegui conferir a tabela ({st})")
                return False
            try:
                linhas = json.loads(resp.decode("utf-8"))
            except ValueError:
                linhas = None
            if not isinstance(linhas, list):
                self._avisar_links(res, "links: a tabela voltou num formato que não entendo")
                return False
            if not linhas:
                break
            achadas += linhas
            offset += len(linhas)                           # um servidor que corta em 500 não perde as linhas 500–999
        else:                                               # o teto de páginas acabou sem página vazia: não se dá por conferido
            self._avisar_links(res, f"links: a tabela passa de {LINKS_MAX_PAGINAS * LINKS_PAGINA} linhas — conferência incompleta")
            return False
        for r in achadas:                                   # só agora, com todas as páginas lidas, o estado muda
            if isinstance(r, dict) and all(isinstance(r.get(c), str) for c in ("projeto", "item", "nome")):
                est.links.setdefault(chave_link(r["projeto"], r["item"], r["nome"]), "")
        est.links_orfaos_conferidos = True
        est.gravar()
        return True

    def _conferir_pessoas(self, http: Http, prazo: float, cancelar: threading.Event) -> None:
        """08.5: a regra «de quem é a pendência» (`pessoas.dono_do_item`) usa os apelidos de `autopilot/pessoas.py`; o site
        casa quem entrou pela tabela `pessoas`. UMA vez por subida do daemon confere as duas e, se divergirem, escreve uma
        linha no `daemon.log` — assim não existe uma segunda cópia que se afasta em silêncio. Falha de rede tenta no
        próximo tick; qualquer outra resposta encerra a conferência (nunca vira pedido a cada minuto)."""
        if self._pessoas_conferidas:
            return
        try:
            st, resp = http.pedir("GET", "/rest/v1/pessoas?select=nome,apelidos", None, prazo, cancelar)
        except ErroRede:
            return
        self._pessoas_conferidas = True
        if st != 200:
            log.warning("nuvem: não consegui conferir a tabela `pessoas` (%s) — a regra da pendência por pessoa usa só "
                        "autopilot/pessoas.py", st)
            return
        try:
            linhas = json.loads(resp.decode("utf-8"))
        except ValueError:
            linhas = None
        if not isinstance(linhas, list):
            log.warning("nuvem: a tabela `pessoas` voltou num formato que não entendo — conferência pulada")
            return
        for frase in pessoas.diferencas(linhas):
            log.warning("nuvem: pessoas: %s", _sem_chave(frase, self.cfg))

    def _orfaos_na_nuvem(self, pac: Pacote, http: Http, prazo: float, cancelar: threading.Event) -> list:
        """Depois de um recomeço (sem `nuvem.json`) a nuvem pode ter linhas de itens que já não esperam: lista as chaves
        UMA vez e devolve as que o PC não deseja mais. Falha aqui = tenta de novo no próximo passo."""
        st, resp = http.pedir("GET", "/rest/v1/snapshot?select=chave&limit=5000", None, prazo, cancelar,
                              max_resposta=2 * 1024 * 1024)
        if st != 200:
            return []
        try:
            na_nuvem = [r["chave"] for r in json.loads(resp.decode("utf-8")) if isinstance(r, dict)]
        except (ValueError, KeyError):
            return []
        self.estado_nuvem.orfaos_conferidos = True
        self.estado_nuvem.gravar()
        return sorted(k for k in na_nuvem if k not in pac.desejadas)

    def _batimento(self, http: Http, prazo: float, cancelar: threading.Event, pausado: bool, res: Resultado) -> None:
        corpo = json.dumps([{"id": 1, "visto_em": _agora_iso(), "daemon": "pausado" if pausado else "solto",
                             "versao": VERSAO}]).encode("utf-8")
        st, resp = http.pedir("POST", "/rest/v1/batimento?on_conflict=id", corpo, prazo, cancelar)
        res.pedidos += 1
        if st not in (200, 201, 204):
            raise ErroRede(_sem_chave(f"o servidor recusou o batimento ({st}): {resp[:200].decode('utf-8', 'replace')}",
                                      self.cfg))


def do_ambiente(*, pasta: Path, db: Path, loops: Path | None = None, raiz: Path = RAIZ_HUB, **kw) -> Trabalhador | None:
    """O trabalhador do daemon, ou `None` (variáveis ausentes = desligado: nenhum fio, nenhum sync, nenhum arquivo)."""
    cfg, motivo = carregar_config(raiz)
    if cfg is None:
        log.debug("nuvem desligada: %s", motivo)
        return None
    senha = bool(os.environ.get("SYNKRA_TOKEN") or ler_env(Path(raiz) / ".env").get("SYNKRA_TOKEN"))
    kw.setdefault("senha_ligada", senha)             # o `/config` diz o mesmo que a API local diria
    return Trabalhador(cfg, pasta=pasta, db=db, loops=loops, raiz=raiz, **kw)


# ── à mão: python -m autopilot nuvem --uma-vez [--simular] ───────────────────────────────────────────
def _linha_de_links(lk: "LinksPacote | None", est: "EstadoNuvem") -> str:
    """A linha da simulação sobre os links: SÓ contagens, nunca um endereço."""
    if lk is None:
        return "links: não consegui montar (veja o aviso) — nada subiria e nada seria apagado"
    sobem = sum(1 for k, linha in lk.linhas.items() if est.links.get(chave_link(*k)) != hash_link(linha))
    chaves = {chave_link(*k) for k in lk.linhas}
    apagar = sum(1 for ks in est.links if ks not in chaves)
    return (f"links: {sobem} subiriam agora ({lk.de_item} de item + {lk.de_projeto} de projeto, no total que pode subir) · "
            f"{lk.so_pc + lk.locais} ficam só no PC ({lk.so_pc} https com segredo dentro, {lk.locais} locais: "
            f"caminho do PC, localhost ou rede interna) · {lk.invalidos} grande(s) demais · {apagar} a apagar da nuvem "
            f"(só depois de {LINKS_PASSOS_ANTES_DE_APAGAR} leituras seguidas sem o link)")


def simular(*, pasta: Path, db: Path, loops: Path | None = None, raiz: Path = RAIZ_HUB, hub_data: Path = HUB_DATA,
            detalhes: bool = False) -> str:
    """O que SUBIRIA, sem subir nada: não grava arquivo (nem o `nuvem.json`), não roda o sync, não faz rede nem sonda."""
    from .daemon import ler_controle
    if not Path(db).exists():
        return f"sem banco em {db}: nada a simular"
    senha = bool(os.environ.get("SYNKRA_TOKEN") or ler_env(Path(raiz) / ".env").get("SYNKRA_TOKEN"))
    t = Trabalhador(Config("https://exemplo.invalido", _Chave("x")), pasta=pasta, db=db, loops=loops, raiz=raiz,
                    hub_data=hub_data, senha_ligada=senha)
    donos.sincronizar_do_disco(pasta)            # só LÊ a última cópia da tabela `donos`: o `dono` simulado é o que subiria
    est = Estado(db)
    try:
        valores = list(t.ctx.segredos()) + segredo.valores_do_processo()
        pac = montar_pacote(t.ctx, est, valores=valores, hub_data=hub_data,
                            pausado=bool(ler_controle(pasta).get("pausado")), senha_ligada=senha)
    finally:
        est.fechar()
    plano, _ = planejar(pac, EstadoNuvem(Path(pasta) / "nuvem.json"))
    tot = sum(pac.bytes_da(k) for k in pac.dados)
    sobe = sum(pac.bytes_da(k) for k in plano.enviar)
    out = [f"SIMULAÇÃO (nada sobe, nada é gravado) · {_agora_iso()}",
           f"montagem: {pac.ms_montagem:.0f} ms · {len(pac.dados)} chave(s) · {tot / 1024:.1f} KB no total",
           f"subiriam agora: {len(plano.enviar)} chave(s), {sobe / 1024:.1f} KB · iguais ao último envio: "
           f"{len(plano.iguais)} · a apagar da nuvem: {len(plano.apagar)}",
           f"saída limpa: {pac.contagem.urls} URL(s) removida(s) · {pac.contagem.segredos} trecho(s) de segredo redigido(s)"
           f" · {pac.contagem.caminhos_locais} caminho(s) local(is) com C:\\Users\\… mantido(s) (só contados)"]
    out.append(_linha_de_links(pac.links, EstadoNuvem(Path(pasta) / "nuvem.json")))
    for a in pac.avisos[:10]:
        out.append(f"  aviso: {a}")
    if detalhes:
        for k in sorted(pac.dados, key=lambda x: -pac.bytes_da(x)):
            c = pac.contagem_por_chave[k]
            out.append(f"  {pac.bytes_da(k):>8} B  {'↑' if k in plano.enviar else '='}  {k}"
                       + (f"  [urls {c.urls}, segredos {c.segredos}, caminhos {c.caminhos_locais}]"
                          if (c.urls or c.segredos or c.caminhos_locais) else ""))
    return "\n".join(out)
