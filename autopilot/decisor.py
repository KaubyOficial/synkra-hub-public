# -*- coding: utf-8 -*-
"""decisor.py — Épico 02 · 02.4. O que PODE disparar agora, e por que o resto não.

Um item dispara a ação da sua etapa só se TODAS valerem:
  1. o projeto está em `modo: autonomo` (observar = só mostra; pausado = nem sonda) e o daemon não está pausado;
  2. a etapa é de ator `codigo` ou `ia` e tem `acao` (etapa `observa`/humano/terceiro NUNCA dispara: Q4);
  3. o item não tem parada (nem da sonda, nem do autopilot: Q7, sem retry) nem job vivo;
  4. as condições `quando:` da etapa valem (`espera_min`: o item já passou N minutos na etapa);
  5. nada roda por fora: nenhuma `.trava` viva na pasta do projeto ou do item (`raizes.producao`), nenhuma mexida
     recente no arquivo do item que não foi do autopilot (`detalhe.estado_mtime`), nenhuma sessão do Claude Code dele
     rodando à mão o mesmo slash command;
  6. há vaga: 1 IA no total, 1 código por projeto (`_global.yaml › limites`), 1 job por item;
     ação de `escopo: projeto` (o pos-gate) = 1 disparo por projeto;
  7. a etapa não foi POSTA em uma pessoa ou num terceiro (tabela `donos`, épico 09): trocada para Alex, Sam ou terceiro ela
     NÃO dispara mesmo tendo `acao` — quem é o dono faz (ou espera). Sem troca, ou trocada para «automático», vale o resto
     desta lista: o automático nunca passa por cima do modo do projeto nem do daemon pausado (1);
  8. se o projeto tem `_global.yaml › so_itens`, o item está na lista (liberação controlada: "só o próximo").
Os `pedidos` (o `depois` de um botão dele) passam na frente, com as mesmas regras 3, 5 e 6 (não a 7 nem a 8: o botão
é ele pedindo, item por item).
Ordem entre os elegíveis: o mais antigo na etapa primeiro, com rodízio entre projetos (4.6) — um projeto com 5
itens não segura os outros.
"""
from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from . import pessoas
from .estado import casa_item

#: chaves de `detalhe` que mudam sem o item avançar (não entram na assinatura)
_VOLATEIS = ("job", "aguardando", "estado_mtime")


@dataclass
class Disparo:
    projeto: str
    item: object                        # modelo.Item
    acao: str
    valores: dict = field(default_factory=dict)
    pedido_id: int | None = None
    motivo: str = ""                    # "etapa X" | "pedido de <botão>"


@dataclass
class Decisao:
    disparos: list = field(default_factory=list)
    bloqueios: dict = field(default_factory=dict)      # (projeto, item) -> motivo legível
    pedidos_orfaos: list = field(default_factory=list)  # pedido cujo item sumiu
    pedidos_vencidos: list = field(default_factory=list)  # [(pedido, motivo)]: a etapa do pedido já passou (R1-5)


#: onde o Claude Code guarda as conversas (uma pasta por projeto, um `.jsonl` por sessão) — R1-7
SESSOES_CLAUDE = Path(os.environ.get("USERPROFILE") or Path.home()) / ".claude" / "projects"
#: o registro das sessões VIVAS do Claude Code: `<pid>.json` = {pid, sessionId, kind, procStart (hora de criação do
#: processo, o mesmo FILETIME do `runner.criacao`)} — enquanto o `claude.exe` dele vive, a sessão existe
SESSOES_VIVAS = Path(os.environ.get("USERPROFILE") or Path.home()) / ".claude" / "sessions"
#: sessão viva cuja conversa não mexe há mais que isto = terminal esquecido aberto: deixa de segurar
SESSAO_VIVA_MAX_H = 12
_CMD_RE = re.compile(r"<command-name>(/[\w-]+)</command-name>(?:\s*<command-args>([^<]*)</command-args>)?")
#: a `.trava` vazia/ilegível mais nova que isto está SENDO GRAVADA (o `trava.py` espera o mesmo: ILEGIVEL_S)
TRAVA_ILEGIVEL_S = 60
#: quanto de cada conversa recente a guarda lê (o começo, onde o comando costuma estar, e o fim)
_LER_INICIO, _LER_FIM = 2 * 1024 * 1024, 512 * 1024


_SLASH_RE = re.compile(r"claude\s+-p\s+[\"']?(/[\w-]+)")


def comando_da_acao(acao: dict | None) -> str | None:
    """O slash command que ELE rodaria à mão no lugar desta ação (`claude -p "/rascunho …"` → `/rascunho`), ou None."""
    m = _SLASH_RE.search((acao or {}).get("comando") or "")
    return m.group(1) if m else None


def _trechos(arq: Path) -> list:
    try:
        tam = arq.stat().st_size
        with open(arq, "rb") as f:
            if tam <= _LER_INICIO + _LER_FIM:
                return [f.read()]
            ini = f.read(_LER_INICIO)
            f.seek(tam - _LER_FIM)
            return [ini, f.read()]
    except OSError:
        return []


def _texto_do_usuario(rec: dict) -> str:
    """O que ELE digitou neste registro da conversa (texto, nunca resultado de ferramenta)."""
    if rec.get("type") != "user" or rec.get("isSidechain") or rec.get("entrypoint") not in (None, "cli"):
        return ""
    c = (rec.get("message") or {}).get("content")
    if isinstance(c, str):
        return c
    if isinstance(c, list):
        return "\n".join(x.get("text") or "" for x in c if isinstance(x, dict) and x.get("type") == "text")
    return ""


def assinatura(item) -> str:
    """Etapa + detalhe estável: se não mudar depois de um job "verde", o job não fez o item andar."""
    d = {k: v for k, v in (item.detalhe or {}).items() if k not in _VOLATEIS}
    return json.dumps({"etapa": item.etapa, "detalhe": d}, ensure_ascii=False, sort_keys=True, default=str)


def _ts(iso: str | None) -> float | None:
    if not iso:
        return None
    try:
        return datetime.fromisoformat(iso).timestamp()
    except (TypeError, ValueError):
        return None


class Travas:
    """As travas de quem trabalha por fora (`.trava` do projeto e do item, em `raiz_producao`) e as sessões do Claude Code
    dele — só leitura (FR18)."""

    def __init__(self, raiz_producao: Path | None, *, vivo=None, sessoes_dir: Path | None = None,
                 janela_min: float = 15, excluir=(), relogio=time.time, vivas_dir: Path | None = None,
                 criado_em=None, viva_max_h: float = SESSAO_VIVA_MAX_H):
        self.raiz = Path(raiz_producao) if raiz_producao else None
        if vivo is None:
            from .runner import vivo as v
            vivo = v
        self._vivo = vivo
        self.sessoes_dir = Path(sessoes_dir) if sessoes_dir else None
        self.janela_min = float(janela_min or 0)
        self.excluir = set(excluir or ())
        self._relogio = relogio
        self._recentes = None              # [(mtime, arquivo)] das conversas recentes — 1 varredura por ciclo
        self.vivas_dir = Path(vivas_dir) if vivas_dir else None
        if criado_em is None:
            from .runner import criacao as criado_em
        self._criado_em = criado_em
        self.viva_max_h = float(viva_max_h or 0)
        self._vivas = None                 # [(pid, arquivo da conversa)] das sessões interativas vivas

    def _dono(self, arq: Path):
        try:
            bruto = arq.read_bytes()
        except FileNotFoundError:
            return None
        except OSError:
            bruto = b""
        try:
            d = json.loads(bruto.decode("utf-8"))
            return d if self._vivo(int(d["pid"])) else None
        except (ValueError, KeyError, TypeError):
            # R1-8: vazia/ilegível e recente = alguém está gravando a trava agora (o trava.py diz o mesmo)
            try:
                idade = time.time() - arq.stat().st_mtime
            except OSError:
                return None
            return {"rotulo": "sendo gravada agora", "pid": "?", "desde": f"há {idade:.0f} s"} \
                if idade < TRAVA_ILEGIVEL_S else None

    def ocupado(self, loop, item) -> str | None:
        if self.raiz is not None and loop.slug:
            pastas = [self.raiz / loop.slug]
            if item.codigo:
                pastas.append(self.raiz / loop.slug / item.codigo.rstrip("."))
            for pasta in pastas:
                dono = self._dono(pasta / ".trava")
                if dono:
                    return (f"rodando por fora: trava em {pasta.name} ({dono.get('rotulo')!r}, pid "
                            f"{dono.get('pid')}, desde {dono.get('desde')})")
        return None

    def _conversas_recentes(self) -> list:
        if self._recentes is None:
            self._recentes = []
            limite = self._relogio() - self.janela_min * 60
            try:
                projetos = list(os.scandir(self.sessoes_dir))
            except OSError:
                projetos = []
            for proj in projetos:
                if not proj.is_dir():
                    continue
                try:
                    for e in os.scandir(proj.path):
                        if e.name.endswith(".jsonl"):
                            mt = e.stat().st_mtime
                            if mt >= limite and Path(e.name).stem not in self.excluir:
                                self._recentes.append((mt, Path(e.path)))
                except OSError:
                    continue
        return self._recentes

    def _sessoes_vivas(self) -> list:
        """[(pid, conversa)] das sessões INTERATIVAS do Claude Code com o processo vivo — PID **e** hora de criação
        iguais ao registro (PID reaproveitado não conta), conversa mexida há menos de `viva_max_h`."""
        if self._vivas is not None:
            return self._vivas
        self._vivas = []
        if self.vivas_dir is None or self.sessoes_dir is None:
            return self._vivas
        try:
            regs = [e.path for e in os.scandir(self.vivas_dir) if e.name.endswith(".json")]
        except OSError:
            return self._vivas
        limite = self._relogio() - self.viva_max_h * 3600
        for caminho in regs:
            try:
                d = json.loads(Path(caminho).read_bytes().decode("utf-8"))
                pid, sid = int(d["pid"]), str(d["sessionId"])
            except (OSError, ValueError, KeyError, TypeError):
                continue
            if d.get("kind") not in (None, "interactive") or sid in self.excluir or not self._vivo(pid):
                continue
            criado = self._criado_em(pid)
            if d.get("procStart") and criado is not None and str(criado) != str(d["procStart"]):
                continue                    # outro processo herdou o PID
            for proj in self._projetos():
                arq = Path(proj) / f"{sid}.jsonl"
                try:
                    if arq.stat().st_mtime >= limite:
                        self._vivas.append((pid, arq))
                    break
                except OSError:
                    continue
        return self._vivas

    def _projetos(self) -> list:
        if getattr(self, "_pastas", None) is None:
            try:
                self._pastas = [e.path for e in os.scandir(self.sessoes_dir) if e.is_dir()]
            except OSError:
                self._pastas = []
        return self._pastas

    @staticmethod
    def _ultimo_comando(arq: Path) -> tuple | None:
        """(comando, argumento) do ÚLTIMO slash command que ELE digitou na conversa, ou None."""
        ultimo = None
        for bruto in _trechos(arq):
            if b"<command-name>" not in bruto:
                continue
            for ln in bruto.split(b"\n"):
                if b"<command-name>" not in ln:
                    continue
                try:
                    rec = json.loads(ln.decode("utf-8", errors="replace"))
                except ValueError:
                    continue
                if not isinstance(rec, dict):
                    continue
                for m in _CMD_RE.finditer(_texto_do_usuario(rec)):
                    ultimo = (m.group(1), (m.group(2) or "").strip())
        return ultimo

    @staticmethod
    def _arg_e_deste_item(arg: str, item) -> bool | None:
        """O argumento do slash command (linha «14» ou código «a.005») aponta para ESTE item? None = não dá para
        saber (sem argumento, ou num formato estranho): quem chama segura o canal inteiro."""
        a = (arg or "").strip().split()[0] if (arg or "").strip() else ""
        if not a:
            return None
        if a.isdigit():
            linha = (item.detalhe or {}).get("linha")
            return None if linha is None else int(a) == int(linha)
        m = re.fullmatch(r"([A-Za-z]+)\.?(\d{1,4})\.?", a)
        if not m:
            return None
        cod = (item.codigo or item.item or "").rstrip(".")
        mi = re.fullmatch(r"([A-Za-z]+)\.(\d+)", cod)
        if not mi:
            return False                     # o título ainda sem código não é o vídeo que ele abriu pelo código
        return m.group(1).upper() == mi.group(1).upper() and int(m.group(2)) == int(mi.group(2))

    def sessao_viva(self, loop, item, comando: str | None) -> str | None:
        """Sessão interativa do Claude Code VIVA cujo último comando digitado é o desta etapa — segura enquanto o
        `claude.exe` dele estiver aberto, sem janela de tempo (fechou o terminal = libera)."""
        if not comando:
            return None
        for pid, arq in self._sessoes_vivas():
            ult = self._ultimo_comando(arq)
            if not ult or ult[0] != comando:
                continue
            if self._arg_e_deste_item(ult[1], item) is False:
                continue                     # a sessão dele é de OUTRO vídeo do canal
            alvo = f"{comando} {ult[1]}".strip()
            return (f"rodando por fora: a sua sessão do Claude Code com «{alvo}» está aberta (pid {pid}) — o autopilot "
                    f"não dispara por cima; feche a sessão quando terminar")
        return None

    def sessao_manual(self, loop, item, comando: str | None) -> str | None:
        """R1-7: uma conversa INTERATIVA do Claude Code (dele), mexida há menos de `janela_min`, em que ELE digitou o
        mesmo slash command da ação (`comando_da_acao`) = ele está rodando à mão: o daemon não dispara
        por cima. A guarda do `estado.json` (FR18) não via a pesquisa/escrita longa, que passa > 15 min sem tocar
        nele. Conversa de `claude -p` (entrypoint ≠ cli) e as sessões dos jobs do autopilot não contam.
        02/11: antes da janela, a sessão VIVA (`sessao_viva`) — sessão aberta e parada há mais de 15 min também segura."""
        viva = self.sessao_viva(loop, item, comando)
        if viva:
            return viva
        if self.sessoes_dir is None or not self.janela_min or not comando:
            return None
        alvo = f"<command-name>{comando}</command-name>"
        agulha = alvo.encode("utf-8")
        for mt, arq in sorted(self._conversas_recentes(), reverse=True):
            for bruto in _trechos(arq):
                if agulha not in bruto:
                    continue
                for ln in bruto.split(b"\n"):
                    if agulha not in ln:
                        continue
                    try:
                        rec = json.loads(ln.decode("utf-8", errors="replace"))
                    except ValueError:
                        continue
                    if isinstance(rec, dict) and alvo in _texto_do_usuario(rec):
                        if rec.get("sessionId") in self.excluir:
                            continue
                        minutos = (self._relogio() - mt) / 60
                        return (f"rodando por fora: sessão do Claude Code com {comando} ativa há {minutos:.0f} min "
                                f"(conversa {arq.stem[:8]}) — espero {self.janela_min:g} min sem mexida nela")
        return None


def _condicoes(etapa, item, agora_ts: float) -> str | None:
    """None = todas valem; senão, o motivo da 1ª que falhou."""
    for q in etapa.quando:
        if isinstance(q, tuple) and q[0] == "espera_min":
            desde = _ts(item.desde)
            if desde is None or agora_ts - desde < q[1] * 60:
                falta = q[1] - (agora_ts - desde) / 60 if desde else q[1]
                return f"espera {q[1]:g} min na etapa (faltam {falta:.0f} min)"
    return None


def _fresco(item, estado, fresco_min: float, agora_ts: float) -> str | None:
    """FR18: arquivo do item (`detalhe.estado_mtime`) mexido há < fresco_min e NÃO pelo autopilot = sessão manual dele."""
    if not fresco_min:
        return None
    mt = (item.detalhe or {}).get("estado_mtime")
    if not mt or agora_ts - float(mt) > fresco_min * 60:
        return None
    toque = _ts(estado.ultimo_toque(item.projeto, item.item, (item.detalhe or {}).get("linha")))
    if toque is not None and toque >= float(mt) - 120:
        return None
    return (f"rodando por fora: o arquivo do item mudou há {(agora_ts - float(mt)) / 60:.0f} min sem o "
            f"autopilot (sessão manual?) — espero {fresco_min:g} min de calma")


def na_lista(item, lista) -> bool:
    """`so_itens` do projeto: None = todos valem; senão o item tem de estar na lista."""
    return lista is None or item.item in lista


def _rodizio(candidatos: list) -> list:
    """Mais antigo primeiro dentro do projeto; projetos alternados (o mais antigo de cada um abre a volta)."""
    por_p: dict = {}
    for c in sorted(candidatos, key=lambda c: (c[0], c[1].item.desde or "9999", c[1].item.item)):
        por_p.setdefault(c[1].projeto, []).append(c)
    filas = sorted(por_p.values(), key=lambda f: (f[0][0], f[0][1].item.desde or "9999"))
    out = []
    while any(filas):
        for f in filas:
            if f:
                out.append(f.pop(0))
    return out


def elegiveis(reg, resultados: dict, estado, *, travas: Travas, pausado: bool = False,
              agora_ts: float | None = None, trocas: dict | None = None) -> Decisao:
    """`trocas`: as linhas da tabela `donos` (`pessoas.montar_trocas`); None = as que valem agora (`pessoas.trocas_ativas()`)."""
    agora_ts = agora_ts or time.time()
    trocas = pessoas.trocas_ativas() if trocas is None else trocas
    dec = Decisao()
    lim = reg.globais.get("limites") or {}
    ia_total, cod_proj = int(lim.get("ia_total", 1)), int(lim.get("codigo_por_projeto", 1))
    fresco_min = float(reg.globais.get("fresco_min", 15) or 0)
    so_itens = reg.globais.get("so_itens") or {}
    vivos = estado.jobs_vivos()
    # job que terminou e ainda não foi conferido pela sonda (ela falhou neste tick) segura o item: sem isto o
    # item seria disparado de novo antes de se saber se o 1º andou (= retry escondido, contra o Q7)
    segurando = vivos + estado.jobs_a_verificar()
    vivos_ia = sum(1 for j in vivos if j["tipo"] == "ia")
    vivos_cod: dict = {}
    for j in vivos:
        if j["tipo"] == "codigo":
            vivos_cod[j["projeto"]] = vivos_cod.get(j["projeto"], 0) + 1
    acoes_vivas = {(j["projeto"], j["acao"]) for j in vivos}
    paradas = estado.paradas_abertas()
    paradas_acao = {(p["projeto"], p.get("acao")) for p in paradas}
    pedidos = estado.pedidos_abertos()
    com_pedido = {(p["projeto"], p["item"]) for p in pedidos}
    itens = {(p, it.item): it for p, r in resultados.items() for it in r.itens}
    aceitos: set = set()      # R1-10: 1 job por item vale também DENTRO do ciclo (dois pedidos no mesmo item)

    def ocupado(it) -> str | None:
        linha = (it.detalhe or {}).get("linha")
        titulo = (it.detalhe or {}).get("titulo")
        # R2-06: job pelo nome, ou pelo TÍTULO gravado no disparo (o A.L1 virou A.006); linha só para job antigo
        if any(j["projeto"] == it.projeto and casa_item(j, it.item, linha, titulo) for j in segurando):
            return "job vivo (ou à espera da conferência) neste item"
        if (it.projeto, it.item) in aceitos:
            return "já sai um job neste item neste ciclo"
        if estado.parada_do_item(it.projeto, it.item, linha, titulo=titulo):
            return "parada aberta (relance com `python -m autopilot relancar`)"
        if it.parada is not None:
            return "parada da fonte (" + str(it.parada.get("origem") or "?") + ")"
        return None

    candidatos = []           # (prioridade, Disparo)
    # 1) pedidos (o `depois` de um botão dele)
    for ped in pedidos:
        it = itens.get((ped["projeto"], ped["item"]))
        lp = reg.loops.get(ped["projeto"])
        if it is None or lp is None:
            dec.pedidos_orfaos.append(ped)
            continue
        if ped.get("etapa") and it.etapa != ped["etapa"]:
            # R1-5: pedido feito em «aprovar o outline» com o item já na escrita = o botão era de uma etapa que passou
            dec.pedidos_vencidos.append((ped, f"o pedido era da etapa {ped['etapa']} e o item já está em {it.etapa}"))
            continue
        if lp.modo != "autonomo":
            dec.bloqueios[it.chave] = f"pedido {ped['acao']} espera: projeto em modo {lp.modo}"
            continue
        motivo = ocupado(it)
        if motivo:
            dec.bloqueios[it.chave] = f"pedido {ped['acao']} espera: {motivo}"
            continue
        candidatos.append((0, Disparo(projeto=it.projeto, item=it, acao=ped["acao"], valores=dict(ped["valores"]),
                                      pedido_id=ped["id"], motivo=f"pedido #{ped['id']} ({ped.get('por') or 'botão'})")))
    # 2) a ação da etapa (pedido vencido não segura a etapa: ele é descartado neste ciclo)
    vencidos = {(p["projeto"], p["item"]) for p, _ in dec.pedidos_vencidos} - \
        {(p["projeto"], p["item"]) for p in pedidos if p not in [v for v, _ in dec.pedidos_vencidos]}
    por_escopo = set()
    for p, res in resultados.items():
        lp = reg.loops.get(p)
        if lp is None:
            continue
        for it in res.itens:
            if it.fim or it.ator not in ("ia", "codigo") or not lp.tem(it.etapa):
                continue
            e = lp.etapa(it.etapa)
            if not e.acao:
                continue                  # `observa`: outro sistema roda
            if lp.modo != "autonomo":
                continue                  # observar: a tela mostra, o daemon não toca (FR16)
            ef = pessoas.efetivo_da_etapa(p, e.id, e.ator, e.quem, e.fim, True, trocas=trocas)
            if ef.trocado and ef.dono != "maquina":
                # 09.1: a etapa foi posta numa pessoa ou num terceiro — ela não dispara sozinha
                nome = f"terceiro ({ef.quem})" if ef.dono == "terceiro" else pessoas.PESSOAS[ef.dono]["nome"]
                dec.bloqueios[it.chave] = f"etapa {e.id} está com {nome} (tabela `donos`): não dispara sozinha"
                continue
            if not na_lista(it, so_itens.get(p)):
                dec.bloqueios[it.chave] = f"fora de `so_itens.{p}` no _global.yaml (só {', '.join(so_itens[p])} dispara)"
                continue
            if pausado:
                dec.bloqueios[it.chave] = "daemon pausado (`python -m autopilot retomar`)"
                continue
            if (p, it.item) in com_pedido - vencidos:
                continue
            motivo = ocupado(it) or _condicoes(e, it, agora_ts)
            a = reg.acoes.get(e.acao) or {}
            if not motivo and a.get("escopo") == "projeto":
                if (p, e.acao) in acoes_vivas:
                    motivo = f"{e.acao} já roda neste projeto"
                elif (p, e.acao) in paradas_acao:
                    motivo = f"{e.acao} tem parada aberta neste projeto"
                elif (p, e.acao) in por_escopo:
                    motivo = f"{e.acao} sai 1× por projeto (trata todos os itens da etapa)"
            if motivo:
                dec.bloqueios[it.chave] = motivo
                continue
            if a.get("escopo") == "projeto":
                por_escopo.add((p, e.acao))
            candidatos.append((1, Disparo(projeto=p, item=it, acao=e.acao, motivo=f"etapa {it.etapa}")))
    if pausado:
        for _, d in candidatos:
            dec.bloqueios[d.item.chave] = "daemon pausado (`python -m autopilot retomar`)"
        return dec
    # 3) trava/fresco, vaga e ordem
    for _, d in _rodizio(candidatos):
        it, lp = d.item, reg.loops[d.projeto]
        tipo = (reg.acoes.get(d.acao) or {}).get("tipo")
        sessao = getattr(travas, "sessao_manual", None)
        comando = comando_da_acao(reg.acoes.get(d.acao))
        motivo = ("já sai um job neste item neste ciclo" if (it.projeto, it.item) in aceitos else None) \
            or travas.ocupado(lp, it) \
            or (_fresco(it, estado, fresco_min, agora_ts) if d.pedido_id is None else None) \
            or (sessao(lp, it, comando) if sessao is not None and d.pedido_id is None else None)
        if not motivo and tipo == "ia" and vivos_ia >= ia_total:
            motivo = f"aguardando vaga de IA ({vivos_ia}/{ia_total} ocupada)"
        if not motivo and tipo == "codigo" and vivos_cod.get(d.projeto, 0) >= cod_proj:
            motivo = f"aguardando vaga de código no projeto ({vivos_cod[d.projeto]}/{cod_proj} ocupada)"
        if not motivo and tipo not in ("ia", "codigo"):
            motivo = f"a ação {d.acao!r} não é ia/codigo (botão não dispara sozinho)"
        if motivo:
            dec.bloqueios[it.chave] = motivo
            continue
        if tipo == "ia":
            vivos_ia += 1
        else:
            vivos_cod[d.projeto] = vivos_cod.get(d.projeto, 0) + 1
        aceitos.add((it.projeto, it.item))
        dec.disparos.append(d)
    return dec
