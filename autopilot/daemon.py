# -*- coding: utf-8 -*-
"""daemon.py — Épico 02 · 02.1 (+ 02.3/02.5). O orquestrador sempre ligado.

Um CICLO = observar os jobs (fecha os que terminaram; falha vira parada) → tick (as sondas leem o real) →
conferir os jobs verdes contra a sonda nova (não andou = parada) → decidir → disparar → `daemon.json`.

Arquivos em `synkra-hub/estado/` (git-ignored):
  daemon.lock    um daemon só (NFR4): trava do SISTEMA segurada pelo arquivo aberto (morre com o processo;
                 06.1 · R1-1). O JSON {pid, inicio, host, criado} dentro é só informação para a tela.
  controle.json  {pausado, por, quando}: a ENTRADA do daemon (pausar/retomar). Lido a cada ciclo. Nasce
                 `pausado: true` pelo `scripts/registrar-task.ps1`: reiniciar o PC nunca liga o disparo sozinho.
  daemon.json    a SAÍDA: último tick, duração, itens, jobs vivos, pausado (o que a UI do Épico 03 lê).
  parar          pedido de parada limpa: o daemon registra os filhos
                 vivos como órfãos no log, solta o lock e sai 0. Os filhos FICAM (o comando de código retoma sozinho).
  logs/daemon.log  o log do próprio daemon (rotativo, 3 × 5 MB).
"""
from __future__ import annotations

import gc
import json
import logging
import logging.handlers
import os
import socket
import sqlite3
import time
import traceback
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from . import comando as cmd
from . import eventos
from . import decisor as dc
from . import arquivo, donos, registro, segredo
from .estado import PASTA_ESTADO, Estado, agora
from .runner import Executor, recusa_por_trava as runner_recusa_por_trava, vivo

log = logging.getLogger("autopilot.daemon")
logging.getLogger("autopilot").addHandler(logging.NullHandler())   # sem o daemon (testes, terminal): silêncio


# ── lock ──────────────────────────────────────────────────────────────────────────────────────────────
# 06.1 · R1-1: o lock é uma TRAVA DO SISTEMA (LockFile no Windows, flock fora) num byte bem depois do fim do
# `daemon.lock`, segurada pelo arquivo aberto a vida inteira do daemon. Morreu o processo, o Windows solta —
# não existe mais "lock órfão" para assumir (era ali a corrida: dois inícios liam o mesmo dono morto, e o 2º
# apagava o lock novo do 1º), nem PID reaproveitado (um lock velho com o MEU PID, ou o de outro python vivo,
# fazia o daemon não subir). O JSON dentro do arquivo é só informação para a tela: {pid, inicio, host, criado}.
_BYTE_TRAVA = 1 << 30            # o JSON mora nos primeiros bytes; a trava, longe deles (leitura nunca esbarra)
_SEGURADOS: dict = {}            # str(caminho) -> arquivo aberto (a trava vive enquanto ele estiver aberto)


class JaRoda(RuntimeError):
    def __init__(self, dono: dict):
        self.dono = dono
        inicio = dono.get("inicio") or ""
        try:
            hhmm = datetime.fromisoformat(inicio).strftime("%d/%m %H:%M")
        except (TypeError, ValueError):
            hhmm = inicio or "?"
        super().__init__(f"já roda (pid {dono.get('pid')} desde {hhmm})")


def _imagem(pid: int) -> str:
    """O caminho do executável do PID (Windows), ou '' se não deu para ler."""
    if os.name != "nt":
        return ""
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    h = k32.OpenProcess(0x1000, False, int(pid))
    if not h:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(1024)
        n = wintypes.DWORD(1024)
        return buf.value if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)) else ""
    finally:
        k32.CloseHandle(h)


def dono_vivo(dono: dict | None, *, esta_vivo=vivo, imagem=_imagem) -> bool:
    """Heurística por PID (só informação desde o R1-1 — quem decide é a trava do sistema)."""
    if not dono or not dono.get("pid"):
        return False
    pid = int(dono["pid"])
    if not esta_vivo(pid):
        return False
    img = imagem(pid).lower()
    return not img or "python" in Path(img).name     # PID reaproveitado por outro programa = lock órfão


def ler_lock(pasta: Path) -> dict | None:
    try:
        d = json.loads((Path(pasta) / "daemon.lock").read_bytes().decode("utf-8"))
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


def _travar(f) -> bool:
    """Tenta a trava do sistema SEM esperar. True = é minha agora."""
    try:
        if os.name == "nt":
            import msvcrt
            f.seek(_BYTE_TRAVA)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except OSError:
        return False


def _destravar(f) -> None:
    try:
        if os.name == "nt":
            import msvcrt
            f.seek(_BYTE_TRAVA)
            msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)
    except OSError:
        pass


def _abrir_lock(arq: Path):
    fd = os.open(arq, os.O_RDWR | os.O_CREAT | getattr(os, "O_BINARY", 0), 0o644)
    return os.fdopen(fd, "r+b", buffering=0)


def daemon_vivo(pasta: Path = PASTA_ESTADO) -> dict | None:
    """O dono do lock se algum processo segura a trava (o terminal e a API usam isto). Testa pela trava, não
    pelo PID: tenta pegá-la sem esperar; conseguiu = ninguém segura (solta na hora e devolve None)."""
    arq = Path(pasta) / "daemon.lock"
    chave = str(arq.resolve()) if arq.exists() else None
    if chave is None:
        return None
    if chave in _SEGURADOS:                          # sou eu (o próprio daemon, ou um teste no mesmo processo)
        return ler_lock(pasta) or {"pid": os.getpid(), "inicio": None}
    try:
        f = _abrir_lock(arq)
    except OSError:
        return ler_lock(pasta) or {"pid": None, "inicio": None}
    try:
        if _travar(f):
            _destravar(f)
            return None
        return ler_lock(pasta) or {"pid": None, "inicio": None}
    finally:
        f.close()


def tomar_lock(pasta: Path, *, esta_vivo=None, imagem=None, tentativas: int = 5) -> Path:
    """Um daemon só (NFR4). `esta_vivo`/`imagem` ficam por compatibilidade (a trava do sistema decide)."""
    arq = Path(pasta) / "daemon.lock"
    arq.parent.mkdir(parents=True, exist_ok=True)
    chave = str(arq.resolve())
    if chave in _SEGURADOS:
        raise JaRoda(ler_lock(pasta) or {"pid": os.getpid()})
    f = _abrir_lock(arq)
    for i in range(tentativas):                  # um `daemon_vivo` de outro processo segura por microssegundos
        if _travar(f):
            break
        time.sleep(0.2 * (i + 1))
    else:
        f.close()
        raise JaRoda(ler_lock(pasta) or {"pid": "?"})
    from .runner import criacao
    info = {"pid": os.getpid(), "inicio": agora(), "host": socket.gethostname(), "criado": criacao(os.getpid())}
    f.seek(0)
    f.truncate(0)
    f.write(json.dumps(info).encode("utf-8"))
    try:
        os.fsync(f.fileno())
    except OSError:
        pass
    _SEGURADOS[chave] = f
    return arq


def soltar_lock(pasta: Path) -> None:
    arq = Path(pasta) / "daemon.lock"
    f = _SEGURADOS.pop(str(arq.resolve()), None)
    if f is None:
        return
    _destravar(f)
    f.close()
    try:
        arq.unlink()
    except OSError:                              # outro processo lendo agora: o arquivo fica, sem trava = livre
        pass


# ── controle (entrada) e daemon.json (saída) ──────────────────────────────────────────────────────────
def ler_controle(pasta: Path) -> dict:
    """{} = sem controle.json (o 1º início cria). Existe e não lê = PAUSADO (R1-2: falhar FECHADO — escrita
    cortada ou lida no meio não pode virar "despausado" e soltar os disparos)."""
    arq = Path(pasta) / "controle.json"
    erro = None
    for i in range(4):
        try:
            d = json.loads(arq.read_bytes().decode("utf-8"))
            if isinstance(d, dict):
                return d
            erro = "não é um objeto JSON"
        except FileNotFoundError:
            return {}
        except (OSError, ValueError) as exc:
            erro = f"{type(exc).__name__}: {exc}"
        time.sleep(0.05 * (i + 1))
    log.warning("controle.json ilegível (%s) — conta como PAUSADO", erro)
    return {"pausado": True, "por": f"controle.json ilegível ({erro}) — conta como pausado", "quando": None,
            "ilegivel": True}


def escrever_controle(pasta: Path, *, pausado: bool, por: str) -> dict:
    d = {"pausado": bool(pausado), "por": por, "quando": agora()}
    Path(pasta).mkdir(parents=True, exist_ok=True)
    arquivo.gravar(Path(pasta) / "controle.json", json.dumps(d, ensure_ascii=False, indent=1).encode("utf-8"))
    return d


def _gravar_json(arq: Path, obj) -> None:
    arquivo.gravar(arq, json.dumps(obj, ensure_ascii=False, indent=1, default=str).encode("utf-8"))


# ── o ciclo ───────────────────────────────────────────────────────────────────────────────────────────
@dataclass
class Ciclo:
    inicio: str
    segundos: float = 0.0
    pausado: bool = False
    fechados: list = field(default_factory=list)       # [(job, Fim)]
    verificados: list = field(default_factory=list)    # [(job_id, veredito)]
    paradas_novas: list = field(default_factory=list)  # [parada_id]
    disparos: list = field(default_factory=list)       # [(Disparo, job_id | None, argv | None)]
    decisao: object = None
    tick: object = None
    erro: str = ""
    ram: dict | None = None                            # {ws, pico_ws, privada} em MB, no fim do ciclo
    gc_ms: float = 0.0


def ler_memoria() -> dict | None:
    """A RAM deste processo em MB: {ws, pico_ws, privada} (Windows, K32GetProcessMemoryInfo). None fora dele ou
    se a leitura falhar. 06.3/06.6 medem o daemon em repouso × com job pelo SQLite (tabela `ciclos`).
    Medido 02/11: o daemon vivo chegou a 1,83 GB de pico (objetos do googleapiclient presos em ciclos de
    referência) — o `gc.collect()` do fim de cada ciclo é a salvaguarda; a causa sai na sonda."""
    if os.name != "nt":
        return None
    import ctypes
    from ctypes import wintypes

    class _PMC(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t),
                    ("PrivateUsage", ctypes.c_size_t)]
    try:
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.GetCurrentProcess.restype = wintypes.HANDLE          # sem isto o handle -1 é truncado e tudo dá 0
        k32.GetCurrentProcess.argtypes = []
        k32.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PMC), wintypes.DWORD]
        k32.K32GetProcessMemoryInfo.restype = wintypes.BOOL
        pmc = _PMC()
        pmc.cb = ctypes.sizeof(_PMC)
        if not k32.K32GetProcessMemoryInfo(k32.GetCurrentProcess(), ctypes.byref(pmc), pmc.cb):
            return None
    except (OSError, AttributeError):
        return None
    mb = lambda b: round(b / (1024 * 1024), 1)
    return {"ws": mb(pmc.WorkingSetSize), "pico_ws": mb(pmc.PeakWorkingSetSize), "privada": mb(pmc.PrivateUsage)}


def _achar(resultados: dict, projeto: str, item: str, linha, titulo: str | None = None) -> object | None:
    """O item do job na sonda nova: pelo nome; senão pelo TÍTULO (o K.L36 virou K.007); a linha sozinha só vale
    para job antigo, sem título gravado (R2-06: uma linha apagada acima desloca todo mundo)."""
    res = resultados.get(projeto)
    if res is None:
        return None
    for it in res.itens:
        if it.item == item:
            return it
    for it in res.itens:
        if it.tipo not in ("video", "titulo"):
            continue
        if titulo and (it.detalhe or {}).get("titulo") == titulo:
            return it
        if not titulo and linha is not None and (it.detalhe or {}).get("linha") == linha:
            return it
    return None


#: o comando recusou porque OUTRA execução segura a pasta (`.trava`): não é falha do job, é "rodando por
#: fora" — o item espera e tenta na vez seguinte (R1-8). 3 recusas seguidas na última hora = parada.
RECUSAS_TRAVA_MAX = 3


class Orquestrador:
    """O daemon sem o laço (testável): `ciclo()` faz uma volta inteira."""

    def __init__(self, estado: Estado, *, carregar_registro=None, sondar=None, executor: Executor | None = None,
                 pasta: Path | None = None, travas_de=None, programas: cmd.Programas | None = None, relogio=time.time,
                 memoria=ler_memoria):
        self._memoria = memoria
        self.estado = estado
        self.pasta = Path(pasta or estado.pasta)
        self._carregar = carregar_registro or (lambda: registro.carregar())
        if sondar is None:
            from . import tick
            sondar = lambda reg, est: tick.rodar(reg, est)
        self._sondar = sondar
        self.executor = executor or Executor(estado, self.pasta / "logs", programas=programas)
        self.programas = self.executor.programas
        self._travas_de = travas_de or self._travas_padrao
        self._relogio = relogio
        self.reg = None

    def _travas_padrao(self, tk):
        g = (self.reg.globais if self.reg else {}) or {}
        producao = (self.reg.raizes if self.reg else {}).get("producao")
        fresco = float(g.get("fresco_min", 15) or 15)
        return dc.Travas(Path(producao) if producao else None, sessoes_dir=dc.SESSOES_CLAUDE, janela_min=fresco,
                         excluir=self.estado.sessoes_do_autopilot(), vivas_dir=dc.SESSOES_VIVAS)

    def _registro(self):
        try:
            self.reg = self._carregar()
        except registro.RegistroInvalido as exc:
            if self.reg is None:
                raise
            log.error("registro inválido — sigo com o anterior:\n%s", exc)
        return self.reg

    # ── falhas ───────────────────────────────────────────────────────────────────────────────────────
    def _parada(self, job: dict | None, *, projeto, item, etapa, erro, acao=None, rc=None, tail=None, linha=None,
                titulo=None) -> int:
        pid = self.estado.abrir_parada(projeto=projeto, item=item, etapa=etapa or "?", erro=erro, acao=acao, rc=rc,
                                       tail=tail, log_path=(job or {}).get("log_path"),
                                       job_id=(job or {}).get("id"), linha=linha,
                                       titulo=titulo or (job or {}).get("titulo"))
        self.estado.sobrepor_parada(projeto, item, {"origem": "autopilot", "id": pid, "acao": acao, "quando": agora(),
                                                    "erro": erro, "log": (job or {}).get("log_path"), "rc": rc})
        log.warning("⛔ parada #%s %s %s (%s): %s", pid, projeto, item, acao, erro)
        eventos.emitir(self.estado.pasta, "parada", id=pid, projeto=projeto, item=item, etapa=etapa, acao=acao,
                       erro=erro[:300])
        return pid

    def _recusa_por_trava(self, c: Ciclo, job: dict, fim) -> bool:
        """R1-8: o filho de código saiu porque a `.trava` estava com outro. True = tratado (sem parada)."""
        if job.get("tipo") != "codigo" or not runner_recusa_por_trava(fim.tail):
            return False
        desde = datetime.fromtimestamp(self._relogio() - 3600).astimezone().isoformat(timespec="seconds")
        antes = [j for j in self.estado.jobs_do_item(job["projeto"], job["item"], limite=10)
                 if j["id"] != job["id"] and j.get("verificado") == "trava" and (j.get("inicio") or "") >= desde]
        if len(antes) + 1 >= RECUSAS_TRAVA_MAX:
            return False                     # vira parada (abaixo), com o motivo da trava
        self.estado.atualizar_job(job["id"], verificado="trava")
        log.info("job %s %s %s: o comando recusou por trava ocupada — tento na vez seguinte", job["id"],
                 job["projeto"], job["item"])
        return True

    def _fechar_jobs(self, c: Ciclo) -> None:
        for job, fim in self.executor.observar():
            c.fechados.append((job, fim))
            log.info("job %s %s %s %s terminou: rc %s%s", job["id"], job["projeto"], job["item"], job["acao"],
                     fim.rc, f" · {fim.motivo}" if fim.motivo else "")
            eventos.emitir(self.estado.pasta, "job_fim", id=job["id"], projeto=job["projeto"], item=job["item"],
                           acao=job["acao"], rc=fim.rc, falhou=bool(fim.falhou))
            if getattr(fim, "ainda_vivo", False):
                # R1-9: o kill do timeout falhou — o job segue aberto (ocupa a vaga); a parada sai 1 vez só
                if not any(p.get("job_id") == job["id"] for p in self.estado.paradas_abertas(job["projeto"])):
                    c.paradas_novas.append(self._parada(job, projeto=job["projeto"], item=job["item"],
                                                        etapa=job["etapa"], erro=fim.motivo, acao=job["acao"],
                                                        tail=fim.tail, linha=job.get("linha")))
                continue
            if fim.falhou and self._recusa_por_trava(c, job, fim):
                continue
            if fim.falhou:
                erro = fim.motivo
                if job.get("tipo") == "codigo" and runner_recusa_por_trava(fim.tail):
                    erro = (f"o comando recusou {RECUSAS_TRAVA_MAX}× na última hora porque outra execução segura a "
                            f"trava da pasta (`.trava`) — confira quem está rodando; depois relance")
                c.paradas_novas.append(self._parada(job, projeto=job["projeto"], item=job["item"], etapa=job["etapa"],
                                                    erro=erro, acao=job["acao"], rc=fim.rc, tail=fim.tail,
                                                    linha=job.get("linha")))
                self.estado.atualizar_job(job["id"], verificado="falhou")

    def _redispararia(self, job: dict, it) -> bool:
        """Job da ETAPA (não pedido) que deixou o item na mesma etapa, com a mesma ação: mexeu em arquivo mas não
        saiu dela — o próximo ciclo dispararia a mesma ação de novo = retry escondido (Q7). Prova 02.7, 29/10: o
        `/roteiro` parou no 6b (estado.json `escrito`), a assinatura mudou e o job 4 nasceu 9 s depois do 3."""
        if job.get("pedido_id") or it.etapa != job.get("etapa"):
            return False
        try:
            e = self.reg.loops[job["projeto"]].etapa(it.etapa)
        except (KeyError, AttributeError):
            return False
        # a etapa tem guarda própria contra o redisparo (`quando:`, ex. `espera_min`): a guarda segurando = andou, não é retry
        return bool(e.acao) and e.acao == job.get("acao") and dc._condicoes(e, it, time.time()) is None

    def _verificar(self, c: Ciclo, resultados: dict) -> None:
        """02.3: job verde que não fez o item andar = parada "terminou sem avançar — ler o log"."""
        for job in self.estado.jobs_a_verificar():
            res = resultados.get(job["projeto"])
            if res is None or res.erro:
                continue                       # sonda sem leitura: confere no próximo ciclo
            it = _achar(resultados, job["projeto"], job["item"], job.get("linha"), job.get("titulo"))
            if it is None:
                veredito = "saiu"              # o item deixou a etapa (ex.: o lote virou posts no gate)
            elif dc.assinatura(it) != job.get("assinatura") and not self._redispararia(job, it):
                veredito = f"avançou → {it.etapa}"
            else:
                extra = f" ({job['motivo']})" if job.get("motivo") else ""
                c.paradas_novas.append(self._parada(
                    job, projeto=job["projeto"], item=it.item, etapa=it.etapa, acao=job["acao"], rc=job.get("rc"),
                    tail=job.get("tail"), linha=job.get("linha"), titulo=(it.detalhe or {}).get("titulo"),
                    erro=f"terminou sem avançar — ler o log{extra}"))
                it.parada = {"origem": "autopilot", "erro": "terminou sem avançar"}
                veredito = "parou"
            self.estado.atualizar_job(job["id"], verificado=veredito)
            c.verificados.append((job["id"], veredito))

    # ── disparo ──────────────────────────────────────────────────────────────────────────────────────
    def _disparar(self, c: Ciclo, reg, d: dc.Disparo) -> None:
        it, lp = d.item, reg.loops[d.projeto]
        linha = (it.detalhe or {}).get("linha")
        titulo = (it.detalhe or {}).get("titulo")
        # o pedido é consumido ANTES do processo nascer: uma queda no meio nunca o deixa aberto para um 2º disparo
        # (o job dele já existe ou já falhou: nos dois casos ele não volta sozinho — Q7)
        if d.pedido_id:
            self.estado.consumir_pedido(d.pedido_id, None)
        try:
            m = cmd.montar(reg, d.acao, cmd.valores_do_item(reg, lp, it, d.valores), self.programas)
        except cmd.ComandoInvalido as exc:
            pid = self._parada(None, projeto=d.projeto, item=it.item, etapa=it.etapa, acao=d.acao, linha=linha,
                               titulo=titulo, erro=f"não deu para montar o comando: {exc}")
            c.paradas_novas.append(pid)
            c.disparos.append((d, None, None))
            return
        jid = self.executor.iniciar(m, projeto=d.projeto, item=it.item, linha=linha, etapa=it.etapa,
                                    assinatura=dc.assinatura(it), pedido_id=d.pedido_id, titulo=titulo)
        if d.pedido_id:
            self.estado.ligar_pedido(d.pedido_id, jid)
        job = self.estado.job(jid)
        if job.get("fim"):                     # nem iniciou (programa não achado…)
            c.paradas_novas.append(self._parada(job, projeto=d.projeto, item=it.item, etapa=it.etapa, acao=d.acao,
                                                linha=linha, erro=job.get("motivo") or "o processo não iniciou"))
            self.estado.atualizar_job(jid, verificado="falhou")
        else:
            it.detalhe["job"] = {"id": jid, "acao": d.acao, "tipo": m.tipo, "desde": job["inicio"], "pid": job.get("pid")}
            log.info("▶ job %s %s %s %s (%s) pid %s", jid, d.projeto, it.item, d.acao, d.motivo, job.get("pid"))
            eventos.emitir(self.estado.pasta, "job_inicio", id=jid, projeto=d.projeto, item=it.item, acao=d.acao,
                           tipo_job=m.tipo, etapa=it.etapa)
        c.disparos.append((d, jid, m.argv))

    def _conferir_antes_de_disparar(self, c: Ciclo) -> None:
        """R1-3: a sonda leva dezenas de segundos. Se ele PAUSOU, ou tirou o projeto do autônomo, enquanto ela lia,
        o ciclo não dispara — relê o controle e o registro imediatamente antes do 1º processo nascer."""
        if not c.decisao.disparos:
            return
        ctl = ler_controle(self.pasta)
        try:
            reg2 = self._carregar()
        except registro.RegistroInvalido:
            reg2 = self.reg
        ficam = []
        for d in c.decisao.disparos:
            lp2 = reg2.loops.get(d.projeto) if reg2 else None
            if ctl.get("pausado"):
                c.decisao.bloqueios[d.item.chave] = "daemon pausado durante a leitura deste ciclo (você pausou agora)"
            elif lp2 is None or lp2.modo != "autonomo":
                c.decisao.bloqueios[d.item.chave] = (f"o projeto saiu do autônomo durante a leitura deste ciclo "
                                                     f"(modo {getattr(lp2, 'modo', '?')})")
            else:
                ficam.append(d)
        if ctl.get("pausado"):
            c.pausado = True
        c.decisao.disparos = ficam

    def ciclo(self, *, simular: bool = False) -> Ciclo:
        t0 = self._relogio()
        c = Ciclo(inicio=agora())
        reg = self._registro()
        ctl = ler_controle(self.pasta)
        c.pausado = bool(ctl.get("pausado"))
        donos.sincronizar_do_disco(self.pasta)       # épico 09: a troca de dono (última cópia) vale ANTES de decidir o que dispara
        if not simular:
            self._fechar_jobs(c)
        tk = self._sondar(reg, self.estado)
        c.tick = tk
        if not simular:
            self._verificar(c, tk.resultados)
        c.decisao = dc.elegiveis(reg, tk.resultados, self.estado, travas=self._travas_de(tk), pausado=c.pausado,
                                 agora_ts=self._relogio())
        if not simular:
            for ped in c.decisao.pedidos_orfaos:
                log.warning("pedido #%s (%s %s %s) sem item na sonda — descartado", ped["id"], ped["projeto"],
                            ped["item"], ped["acao"])
                self.estado.consumir_pedido(ped["id"], None, motivo="o item saiu da sonda")
            for ped, motivo in c.decisao.pedidos_vencidos:
                log.warning("pedido #%s (%s %s %s) descartado: %s", ped["id"], ped["projeto"], ped["item"],
                            ped["acao"], motivo)
                self.estado.consumir_pedido(ped["id"], None, motivo=motivo)
            self._conferir_antes_de_disparar(c)
        for d in c.decisao.disparos:
            if simular:
                lp = reg.loops[d.projeto]
                try:
                    m = cmd.montar(reg, d.acao, cmd.valores_do_item(reg, lp, d.item, d.valores), self.programas)
                    c.disparos.append((d, None, m.argv))
                except cmd.ComandoInvalido as exc:
                    c.disparos.append((d, None, [f"(não monta: {exc})"]))
            else:
                self._disparar(c, reg, d)
        c.segundos = self._relogio() - t0
        if not simular:
            self._status(c)
        return c

    def _status(self, c: Ciclo) -> None:
        """A saída do ciclo. Nunca derruba o ciclo (R1-11): o disparo já aconteceu; falha de disco vira log."""
        tk = c.tick
        t_gc = time.perf_counter()
        gc.collect()                           # salvaguarda de RAM (ver `ler_memoria`)
        c.gc_ms = round((time.perf_counter() - t_gc) * 1000, 1)
        try:
            c.ram = self._memoria()
        except Exception:                      # noqa: BLE001 — medir nunca derruba o ciclo
            c.ram = None
        vivos = self.estado.jobs_vivos()
        try:
            self.estado.gravar_ciclo(inicio=c.inicio, segundos=c.segundos, ram=c.ram, gc_ms=c.gc_ms,
                                     jobs_vivos=len(vivos), ia_vivos=sum(1 for j in vivos if j["tipo"] == "ia"),
                                     disparos=len(c.disparos))
        except sqlite3.Error as exc:
            log.warning("registro do ciclo (RAM) não gravado: %s", exc)
        try:
            _gravar_json(self.pasta / "daemon.json", {
                "pid": os.getpid(), "ultimo_tick": c.inicio, "duracao_ms": int(c.segundos * 1000),
                "tick_segundos": (self.reg.globais.get("tick_segundos") if self.reg else None),
                "itens": sum(len(r.itens) for r in tk.resultados.values()) if tk else 0,
                "jobs_vivos": [{k: j.get(k) for k in ("id", "projeto", "item", "acao", "tipo", "inicio", "pid")}
                               for j in self.estado.jobs_vivos()],
                "pausado": c.pausado, "disparos": [[d.projeto, d.item.item, d.acao] for d, _, _ in c.disparos],
                # R3-6: por que cada item NÃO disparou (a tela mostra «seu pedido espera: …»)
                "bloqueios": {f"{p}|{i}": m for (p, i), m in ((c.decisao.bloqueios if c.decisao else {}) or {}).items()},
                "paradas_novas": c.paradas_novas, "paradas_abertas": len(self.estado.paradas_abertas()),
                "ram_mb": c.ram, "gc_ms": c.gc_ms, "erro": c.erro or None})
        except (OSError, sqlite3.Error) as exc:
            log.warning("daemon.json não gravado neste ciclo: %s", exc)
        eventos.emitir(self.estado.pasta, "tick", inicio=c.inicio, duracao_ms=int(c.segundos * 1000),
                       pausado=c.pausado, disparos=len(c.disparos), paradas_novas=len(c.paradas_novas))
        dia = c.inicio[:10]
        if dia != getattr(self, "_rotacao_dia", None):
            self._rotacao_dia = dia
            try:
                eventos.rodar_rotacao(self.estado.pasta)
            except OSError as exc:
                log.warning("rotação dos eventos falhou: %s", exc)
            try:                               # 06.2 · exercício 8: a cópia de onde o banco novo se refaz
                self.estado.snapshot(dia)
            except (OSError, sqlite3.Error) as exc:
                log.warning("cópia diária do banco falhou: %s", exc)


# ── o laço ────────────────────────────────────────────────────────────────────────────────────────────
class FormatoRedigido(logging.Formatter):
    """06.4: o `daemon.log` leva motivo de parada e erro de ciclo — texto que veio do filho. Sai redigido."""

    def format(self, record):
        return segredo.redigir(super().format(record), segredo.valores_do_processo())


def configurar_log(pasta: Path) -> Path:
    arq = Path(pasta) / "logs" / "daemon.log"
    arq.parent.mkdir(parents=True, exist_ok=True)
    h = logging.handlers.RotatingFileHandler(arq, maxBytes=5 * 1024 * 1024, backupCount=3, encoding="utf-8")
    h.setFormatter(FormatoRedigido("%(asctime)s %(levelname)s %(message)s", "%Y-%m-%d %H:%M:%S"))
    raiz = logging.getLogger("autopilot")
    if not any(isinstance(x, logging.handlers.RotatingFileHandler) for x in raiz.handlers):
        raiz.addHandler(h)
    raiz.setLevel(logging.INFO)
    return arq


def _registrar_orfaos(estado: Estado, motivo: str) -> list:
    vivos = estado.jobs_vivos()
    for j in vivos:
        log.warning("órfão (%s): job %s %s %s %s pid %s — fica rodando; o próximo daemon o observa pelo PID",
                    motivo, j["id"], j["projeto"], j["item"], j["acao"], j.get("pid"))
    return vivos


def _passo_nuvem(nuvem) -> None:
    """08.2: o fim de cada tick empurra o estado para a nuvem (`nuvem.Trabalhador.passo`: teto de 10 s, nunca levanta).
    Roda com o daemon pausado e também quando o ciclo caiu; ciclo SIMULADO não passa por aqui (não vai pelo `laco`)."""
    if nuvem is None:
        return
    try:
        r = nuvem.passo()
        if r.enviadas or r.apagadas or r.links_enviados or r.links_apagados:   # tick sem mudança não escreve linha
            log.info("nuvem: %s chave(s) subiram (%s iguais, %s apagadas) · links +%s −%s em %.1f s%s", r.enviadas, r.iguais,
                     r.apagadas, r.links_enviados, r.links_apagados, r.ms / 1000, f" · {r.erro}" if r.erro else "")
    except Exception as exc:      # noqa: BLE001 — a nuvem nunca derruba o daemon
        log.error("nuvem: o passo caiu: %s", type(exc).__name__)


def laco(orq: Orquestrador, *, uma_vez: bool = False, dormir=time.sleep, max_ciclos: int | None = None,
         nuvem=None) -> int:
    """Roda ciclos até o arquivo `parar` aparecer. Exceção num ciclo não derruba o daemon. `nuvem` (08.2) = o
    trabalhador que sobe o estado no fim de cada tick; `None` = o daemon de sempre."""
    parar = orq.pasta / "parar"
    n = 0
    while True:
        n += 1
        try:
            c = orq.ciclo()
            log.info("ciclo %s: %.1f s · %s disparo(s) · %s parada(s) nova(s)%s", n, c.segundos, len(c.disparos),
                     len(c.paradas_novas), " · ⏸ pausado" if c.pausado else "")
        except Exception as exc:      # noqa: BLE001 — o daemon sobrevive a qualquer ciclo
            log.error("ciclo %s caiu: %s\n%s", n, exc, traceback.format_exc(limit=6))
            try:
                _gravar_json(orq.pasta / "daemon.json", {"pid": os.getpid(), "ultimo_tick": agora(),
                                                         "erro": f"{type(exc).__name__}: {exc}"})
            except OSError:
                pass
        _passo_nuvem(nuvem)
        if uma_vez or (max_ciclos and n >= max_ciclos):
            return 0
        espera = int((orq.reg.globais.get("tick_segundos") if orq.reg else 60) or 60)
        for _ in range(espera):
            if parar.exists():
                break
            dormir(1)
        if parar.exists():
            _registrar_orfaos(orq.estado, "parada pedida")
            try:
                parar.unlink()
            except FileNotFoundError:
                pass
            log.info("parada limpa pedida — saio")
            return 0


def principal(*, uma_vez: bool = False, pausado: bool = False, pasta: Path | None = None, db: Path | None = None,
              loops: Path | None = None) -> int:
    pasta = Path(pasta or PASTA_ESTADO)
    configurar_log(pasta)
    try:
        tomar_lock(pasta)
    except JaRoda as exc:
        print(f"autopilot: {exc}")
        return 0
    estado = Estado(db or pasta / "autopilot.db")
    trabalhador = None
    try:
        if pausado:
            escrever_controle(pasta, pausado=True, por="daemon --pausado")
        elif not (pasta / "controle.json").exists():
            escrever_controle(pasta, pausado=True, por="1º início (sem controle.json): nasce pausado")
        (pasta / "parar").unlink(missing_ok=True)
        orfaos = _registrar_orfaos(estado, "daemon reiniciou")
        fechados = estado.fechar_botoes_orfaos()          # B-14: toque de botão sem `fim` = execução que morreu junto
        if fechados:
            log.warning("%s toque(s) de botão ficaram abertos de antes e foram fechados como órfãos", fechados)
        log.info("daemon no ar: pid %s · %s job(s) vivo(s) de antes · controle %s", os.getpid(), len(orfaos),
                 ler_controle(pasta))
        orq = Orquestrador(estado, carregar_registro=lambda: registro.carregar(loops), pasta=pasta)
        from . import comandos, nuvem            # 08.2: sem SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY no .env = None
        # 08.3: só o daemon executa os cliques do site (`comandos=True`); `nuvem --uma-vez` e os testes de envio, não
        trabalhador = nuvem.do_ambiente(pasta=pasta, db=estado.caminho, loops=loops, comandos=True)
        if trabalhador is not None:
            log.info("nuvem ligada: %s (teto de %.0f s por tick; cliques do site a cada %.0f s)", trabalhador.cfg.host,
                     trabalhador.teto_s, comandos.INTERVALO_S)
            trabalhador.iniciar()
        if trabalhador is None:                  # desligada: a MESMA chamada de antes da 08.2
            return laco(orq, uma_vez=uma_vez)
        return laco(orq, uma_vez=uma_vez, nuvem=trabalhador)
    finally:
        if trabalhador is not None:              # 08.3: espera o clique que está rodando terminar e entregar o resultado
            try:
                trabalhador.encerrar()
            except Exception as exc:             # noqa: BLE001 — a saída do daemon nunca falha por causa da nuvem
                log.error("nuvem: o encerramento caiu: %s", type(exc).__name__)
        estado.fechar()
        soltar_lock(pasta)
