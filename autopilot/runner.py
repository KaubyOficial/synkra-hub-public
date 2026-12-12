# -*- coding: utf-8 -*-
"""runner.py — Épico 02 (02.2 código · 02.3 IA). Roda UMA ação como processo filho do daemon.

  * stdout + stderr do filho vão direto para o arquivo de log (NFR6), nunca para a memória: um filho que
    imprime 50 MB não incha o daemon. O caminho fica em `jobs.log_path`.
  * Timeout (`timeout_min` da ação) = `taskkill /T /F` na ÁRVORE (o `claude -p` e o `python -m <comando de código>`
    abrem netos) + falha "timeout".
  * O job sobrevive ao daemon: se o daemon reinicia, o job vivo é reconhecido pelo PID (`OpenProcess`, nunca
    `os.kill(pid, 0)`, que MATA no Windows) e observado até morrer. O rc de um filho que o daemon novo não
    criou não é conhecido: o resultado sai da sonda seguinte ("avançou ou não").
  * IA: o JSON do `claude -p --output-format json` é a última linha `{"type": "result", …}` do log
    (spike 00.3). Vai inteiro para `<log>.resultado.json`; `session_id`, custo e `permission_denials` vão
    para `jobs`. Ferramenta negada NÃO vira erro sozinha (00.3, armadilha 1): vira motivo, e a conferência
    "a etapa avançou?" decide.
"""
from __future__ import annotations

import json
import os
import subprocess
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from . import comando as cmd
from . import segredo
from .estado import agora

TAIL_LINHAS = 40
_CRIAR = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)


def vivo(pid: int | None) -> bool:
    """O processo `pid` está vivo? (OpenProcess no Windows, `kill(pid, 0)` nos outros.)"""
    if not pid:
        return False
    if os.name != "nt":
        try:
            os.kill(int(pid), 0)
            return True
        except OSError:
            return False
    import ctypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    h = k32.OpenProcess(0x1000, False, int(pid))
    if not h:
        return ctypes.get_last_error() == 5
    try:
        c = ctypes.c_ulong()
        return not k32.GetExitCodeProcess(h, ctypes.byref(c)) or c.value == 259
    finally:
        k32.CloseHandle(h)


def criacao(pid: int | None) -> int | None:
    """A hora de criação do processo (FILETIME, 100 ns desde 1601) ou None se não deu para ler.
    PID + criação identificam UM processo; o PID sozinho é reaproveitado pelo Windows."""
    if not pid or os.name != "nt":
        return None
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    h = k32.OpenProcess(0x1000, False, int(pid))          # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return None
    try:
        c, e, k, u = (wintypes.FILETIME() for _ in range(4))
        if not k32.GetProcessTimes(h, ctypes.byref(c), ctypes.byref(e), ctypes.byref(k), ctypes.byref(u)):
            return None
        return (c.dwHighDateTime << 32) | c.dwLowDateTime
    finally:
        k32.CloseHandle(h)


def matar_arvore(pid: int) -> str:
    """`taskkill /T /F` na árvore. Devolve «rc N: saída» (R1-9: o daemon confere se morreu e loga isto)."""
    if os.name == "nt":
        r = subprocess.run(["taskkill", "/PID", str(int(pid)), "/T", "/F"], capture_output=True,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        saida = (r.stdout + r.stderr).decode("utf-8", errors="replace").strip().replace("\r", " ").replace("\n", " ")
        return f"rc {r.returncode}: {saida[:200]}"
    try:
        os.killpg(int(pid), 9)
        return "rc 0"
    except OSError as exc:
        return f"falhou: {exc}"


def tail(arq: Path | str | None, linhas: int = TAIL_LINHAS, teto_bytes: int = 64 * 1024) -> str:
    """As últimas `linhas` do log, lendo só o fim do arquivo (um log de 50 MB não é carregado)."""
    if not arq:
        return ""
    try:
        with open(arq, "rb") as f:
            f.seek(0, 2)
            tam = f.tell()
            f.seek(max(0, tam - teto_bytes))
            bruto = f.read()
    except OSError:
        return ""
    texto = bruto.decode("utf-8", errors="replace").replace("\r\n", "\n")
    return "\n".join(texto.rstrip("\n").split("\n")[-linhas:])


def _ultima_linha_do_filho(t: str) -> str:
    """A última linha que o filho escreveu (não o cabeçalho `====`/`cwd:`/`argv:` do runner), cortada."""
    for ln in reversed((t or "").splitlines()):
        s = ln.strip()
        if s and not s.startswith(("====", "cwd: ", "argv: ")):
            return s[:300]
    return "sem saída nenhuma"


def resultado_ia(arq: Path | str | None) -> dict | None:
    """O JSON final do `claude -p` (a última linha que é um objeto com `type`), ou None."""
    if not arq:
        return None
    try:
        with open(arq, "rb") as f:
            f.seek(0, 2)
            tam = f.tell()
            f.seek(max(0, tam - 8 * 1024 * 1024))
            texto = f.read().decode("utf-8", errors="replace")
    except OSError:
        return None
    for linha in reversed(texto.splitlines()):
        linha = linha.strip()
        if not linha.startswith("{"):
            continue
        try:
            d = json.loads(linha)
        except ValueError:
            continue
        if isinstance(d, dict) and "type" in d:
            return d
    return None


def caminho_log(raiz_logs: Path, projeto: str, item: str, acao: str, quando: datetime | None = None) -> Path:
    quando = quando or datetime.now()
    seguro = lambda s: "".join(c if c.isalnum() or c in "._-" else "_" for c in str(s))
    return Path(raiz_logs) / seguro(projeto) / seguro(item) / f"{seguro(acao)}-{quando:%Y%m%d-%H%M%S}.log"


@dataclass
class Fim:
    """Como um job terminou (antes da conferência pela sonda)."""
    rc: int | None
    falhou: bool
    motivo: str
    tail: str
    ia: dict | None = None
    ainda_vivo: bool = False            # R1-9: timeout cujo kill falhou — o job NÃO foi fechado


#: o que o comando de código imprime quando a `.trava` da pasta está com outra execução: `RECUSADO (TravaOcupada): …`
#: ou `RECUSADO: <mensagem>` com o texto da trava
_TRAVA_TEXTOS = ("outra execução segura", "está sendo gravado por outra execução", "outra execução pegou a trava")


def recusa_por_trava(t: str) -> bool:
    """R1-8: o filho saiu porque outra execução segura a trava (não é falha do job: é "rodando por fora")."""
    t = t or ""
    if "RECUSADO (TravaOcupada)" in t:
        return True
    return any(ln.lstrip().startswith("RECUSADO") and any(x in ln for x in _TRAVA_TEXTOS) for ln in t.splitlines())


class Executor:
    """Dono dos filhos vivos DESTE daemon. Tudo o que importa também vai para o SQLite."""

    def __init__(self, estado, raiz_logs: Path, *, programas: cmd.Programas | None = None,
                 popen=subprocess.Popen, matar=matar_arvore, esta_vivo=vivo, relogio=time.time,
                 criado_em=criacao, segredos=None):
        self.estado = estado
        self._segredos = segredos or segredo.valores_do_processo
        self.raiz_logs = Path(raiz_logs)
        self.programas = programas or cmd.Programas()
        self._popen, self._matar, self._vivo, self._relogio = popen, matar, esta_vivo, relogio
        self._criado_em = criado_em
        self.filhos: dict = {}            # job_id -> Popen
        self.inicio_ts: dict = {}         # job_id -> time.time() do disparo (timeout)

    # ── disparar ─────────────────────────────────────────────────────────────────────────────────────
    def iniciar(self, montado: cmd.Montado, *, projeto: str, item: str, linha=None, etapa=None, assinatura=None,
                pedido_id=None, titulo=None) -> int:
        log = caminho_log(self.raiz_logs, projeto, item, montado.acao)
        log.parent.mkdir(parents=True, exist_ok=True)
        job_id = self.estado.abrir_job(projeto=projeto, item=item, acao=montado.acao, tipo=montado.tipo, linha=linha,
                                       etapa=etapa, assinatura=assinatura, argv=montado.argv, cwd=montado.cwd,
                                       timeout_min=montado.timeout_min, log_path=log, pedido_id=pedido_id,
                                       titulo=titulo)
        cab = (f"==== autopilot job {job_id} · {projeto} {item} · {montado.acao} · {agora()}\n"
               f"cwd: {montado.cwd}\nargv: {json.dumps(montado.argv, ensure_ascii=False)}\n\n")
        with open(log, "ab") as f:
            f.write(cab.encode("utf-8"))
        saida = open(log, "ab")
        try:
            p = self._popen(montado.argv, cwd=montado.cwd, stdout=saida, stderr=subprocess.STDOUT,
                            stdin=subprocess.DEVNULL, env=cmd.ambiente(), creationflags=_CRIAR)
        except (OSError, ValueError) as exc:     # ValueError: argumento que o Windows recusa (06.4)
            saida.close()
            with open(log, "ab") as f:
                f.write(f"\n==== não iniciou: {exc}\n".encode("utf-8"))
            self.estado.atualizar_job(job_id, fim=agora(), rc=None, motivo=f"não iniciou: {exc}",
                                      tail=tail(log))
            return job_id
        saida.close()                    # o filho tem o handle dele
        self.filhos[job_id] = p
        self.inicio_ts[job_id] = self._relogio()
        self.estado.atualizar_job(job_id, pid=p.pid, pid_criado=self._criado_em(p.pid))
        return job_id

    # ── observar ─────────────────────────────────────────────────────────────────────────────────────
    def _inicio_ts(self, job: dict) -> float:
        if job["id"] in self.inicio_ts:
            return self.inicio_ts[job["id"]]
        try:
            return datetime.fromisoformat(job["inicio"]).timestamp()
        except (TypeError, ValueError):
            return self._relogio()

    def _orfao_vivo(self, job: dict) -> bool:
        """Job de um daemon anterior: é ele só se o PID está vivo E nasceu na mesma hora. Sem a hora gravada
        (ou com outra) o PID é de outro programa: o job conta como morto e NUNCA é morto por timeout."""
        pid = job.get("pid")
        if not pid or not self._vivo(pid):
            return False
        gravado = job.get("pid_criado")
        return gravado is not None and self._criado_em(pid) == gravado

    def observar(self) -> list:
        """Fecha no SQLite todo job que terminou ou estourou o tempo. Devolve [(job, Fim)]."""
        fechados = []
        for job in self.estado.jobs_vivos():
            jid = job["id"]
            p = self.filhos.get(jid)
            rc = p.poll() if p is not None else None
            terminou = (p is not None and rc is not None) or (p is None and not self._orfao_vivo(job))
            estourou = (not terminou and job.get("timeout_min")
                        and self._relogio() - self._inicio_ts(job) > float(job["timeout_min"]) * 60)
            if estourou:
                kill = self._matar(int(job["pid"])) if job.get("pid") else None
                if p is not None:
                    try:
                        p.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        pass
                ainda = (p.poll() is None) if p is not None else self._orfao_vivo(job)
                if ainda:
                    # R1-9: o taskkill não matou (acesso negado, árvore que renasce). Fechar o job aqui reabria a
                    # vaga de IA com o 1º ainda rodando (2 `claude -p`). O job SEGUE aberto; o daemon abre 1 parada.
                    motivo = (f"timeout: passou de {job['timeout_min']:g} min e não consegui matar a árvore (pid "
                              f"{job.get('pid')}; taskkill: {str(kill or '')[:200] or 'sem resposta'}) — o job segue "
                              f"contando na vaga; mate o processo à mão e relance")
                    self.estado.atualizar_job(jid, motivo=motivo)
                    fechados.append((self.estado.job(jid), Fim(rc=None, falhou=True, motivo=motivo, tail=tail(
                        job.get("log_path")), ainda_vivo=True)))
                    continue
                fim = self._fechar(job, rc=p.returncode if p is not None else None, motivo_extra=
                                   f"timeout: passou de {job['timeout_min']:g} min — a árvore do processo foi morta")
            elif terminou:
                fim = self._fechar(job, rc=rc if p is not None else None,
                                   motivo_extra="" if p is not None else "o daemon reiniciou com o job vivo: rc desconhecido")
            else:
                continue
            self.filhos.pop(jid, None)
            self.inicio_ts.pop(jid, None)
            fechados.append((self.estado.job(jid), fim))
        return fechados

    def _fechar(self, job: dict, *, rc, motivo_extra: str) -> Fim:
        log = job.get("log_path")
        t = tail(log)
        falhou, motivo, ia = bool(motivo_extra.startswith("timeout")), motivo_extra, None
        if rc not in (0, None):
            falhou, motivo = True, motivo or f"saiu com rc {rc}"
        campos = {}
        if job.get("tipo") == "ia" and not motivo_extra.startswith("timeout"):
            ia = resultado_ia(log)
            if ia is None:
                falhou = rc is not None        # rc desconhecido + sem JSON: decide a sonda
                # 06.2 · exercício 3: sem login / fora do ar, o `claude` imprime 1 linha e sai — ela é o motivo
                ultima = _ultima_linha_do_filho(t)
                rc_txt = f" (rc {rc})" if rc not in (0, None) else ""
                motivo = motivo_extra or (f"o claude não respondeu{rc_txt}: {ultima} — sem o JSON final "
                                          f"(`--output-format json`); confira o login com `claude` no terminal")
            else:
                # com JSON, sessão e custo ficam mesmo se o rc ≠ 0 (o soak mede o custo de tudo, 06.3)
                try:
                    Path(f"{log}.resultado.json").write_bytes(json.dumps(ia, ensure_ascii=False, indent=1).encode("utf-8"))
                except OSError:
                    pass
                campos.update(sessao=ia.get("session_id"), resultado=str(ia.get("result") or "")[:4000],
                              custo_json={k: ia.get(k) for k in ("total_cost_usd", "num_turns", "duration_ms", "usage",
                                                                 "modelUsage") if k in ia})
                negadas = ia.get("permission_denials") or []
                if falhou:
                    pass                       # rc ≠ 0: fica o «saiu com rc N»
                elif ia.get("is_error") or (ia.get("subtype") not in (None, "success")):
                    falhou = True
                    motivo = f"o `claude -p` terminou com erro ({ia.get('subtype')}): {str(ia.get('result') or '')[:300]}"
                elif negadas:
                    nomes = ", ".join(sorted({str(d.get('tool_name')) for d in negadas if isinstance(d, dict)}))
                    motivo = f"ferramenta(s) negada(s) na sessão: {nomes}"
        with open(log, "ab") if log else open(os.devnull, "ab") as f:
            f.write(f"\n==== fim do job: rc {rc} · {agora()}{(' · ' + motivo) if motivo else ''}\n".encode("utf-8"))
        # 06.4: nada de senha/chave no log em disco, no SQLite nem no resultado (o filho escreve cru no arquivo)
        sec = self._segredos()
        if log:
            segredo.redigir_arquivo(log, sec)
            if ia is not None:
                segredo.redigir_arquivo(f"{log}.resultado.json", sec)
        t, motivo = segredo.redigir(t, sec), segredo.redigir(motivo, sec)
        if campos.get("resultado"):
            campos["resultado"] = segredo.redigir(campos["resultado"], sec)
        self.estado.atualizar_job(job["id"], fim=agora(), rc=rc, tail=t, motivo=motivo or None, **campos)
        return Fim(rc=rc, falhou=falhou, motivo=motivo, tail=t, ia=ia)

    def vivos(self) -> int:
        return len(self.estado.jobs_vivos())
