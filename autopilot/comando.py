# -*- coding: utf-8 -*-
"""comando.py — Épico 02 (02.2/02.3). De uma AÇÃO NOMEADA do registro a um argv pronto para o subprocesso.

Regras (NFR3, NFR8, FR17):
  * O comando do YAML é partido em argumentos ANTES de trocar os placeholders. Assim um valor com espaço
    (o título, a fala dele, `C:\\caminho com espaço`) fica UM argumento só, e nunca existe `shell=True`.
    `{flags}` sozinho num argumento vira as flags do `claude -p` (várias).
  * `python` = o `python.exe` do MESMO Python que roda o autopilot (o do sistema),
    nunca o `pythonw.exe` do daemon (filho sem console precisa de stdout de verdade).
  * `claude` = caminho absoluto, achado uma vez: o PATH do Task Scheduler não é o do terminal dele.
  * O ambiente do filho é o do daemon MENOS as variáveis da sessão do Claude Code (`CLAUDECODE`,
    `CLAUDE_CODE_*`…): um `claude -p` que as herda acha que é sub-sessão de outra. Mais
    `PYTHONIOENCODING=utf-8` e `PYTHONUTF8=1` (o padrão do `claim_task.py`).
"""
from __future__ import annotations

import os
import shlex
import shutil
import sys
from dataclasses import dataclass, field
from pathlib import Path

from . import registro

#: variáveis de sessão do Claude Code que NÃO podem chegar a um filho (prefixos e nomes exatos)
_SESSAO_PREFIXOS = ("CLAUDE_CODE_",)
_SESSAO_NOMES = ("CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT", "AI_AGENT")


class ComandoInvalido(ValueError):
    """A ação não pôde virar argv (placeholder sem valor, programa não achado…)."""


def _claude_padrao() -> str:
    achado = shutil.which("claude")
    if achado:
        return achado
    cand = Path(os.environ.get("USERPROFILE") or Path.home()) / ".local" / "bin" / "claude.exe"
    return str(cand) if cand.is_file() else ""


def _python_padrao() -> str:
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe":
        exe = exe.with_name("python.exe")
    return str(exe)


@dataclass
class Programas:
    """O que os nomes `python` e `claude` do YAML viram. Injetável nos testes (prefixo = lista de argv)."""
    python: list = field(default_factory=lambda: [_python_padrao()])
    claude: list = field(default_factory=lambda: [_claude_padrao()])

    def prefixo(self, nome: str) -> list | None:
        v = {"python": self.python, "claude": self.claude}.get(nome)
        if v is not None and (not v or not v[0]):
            raise ComandoInvalido(f"o programa {nome!r} não foi achado (PATH nem %USERPROFILE%\\.local\\bin)")
        return list(v) if v is not None else None


@dataclass
class Montado:
    argv: list
    cwd: str
    timeout_min: float
    tipo: str               # ia | codigo
    acao: str


#: campos que ELE digita (botão, terminal): o valor é texto, nunca opção de linha de comando
CAMPOS_LIVRES = ("fala", "titulo", "politica", "url")


def argv(comando: str, valores: dict, flags: str = "", programas: Programas | None = None) -> list:
    programas = programas or Programas()
    try:
        partes = shlex.split(comando, posix=True)
    except ValueError as exc:
        raise ComandoInvalido(f"comando mal formado {comando!r}: {exc}") from None
    out = []
    for i, tok in enumerate(partes):
        if tok == "{flags}":
            out += shlex.split(flags, posix=True)
            continue
        try:
            v = registro.resolver(tok, valores)
        except registro.PlaceholderInvalido as exc:
            raise ComandoInvalido(str(exc).strip("'\"")) from None
        if isinstance(v, str) and "\x00" in v:
            raise ComandoInvalido("o texto tem um caractere nulo (\\0) — apague e digite de novo")
        # 06.4: «- ajuste o bloco 3» (lista) ou «--dangerously-skip-permissions» num argumento SÓ dele viraria
        # opção do `claude`/argparse. Um espaço na frente faz o programa ler como texto (o sentido não muda)
        if tok.strip("{}") in CAMPOS_LIVRES and tok.startswith("{") and tok.endswith("}") and str(v).startswith("-"):
            v = " " + str(v)
        if i == 0:
            pre = programas.prefixo(v)
            if pre is not None:
                out += pre
                continue
        out.append(v)
    return out


def montar(reg, nome_acao: str, valores: dict, programas: Programas | None = None) -> Montado:
    a = reg.acoes.get(nome_acao)
    if a is None:
        raise ComandoInvalido(f"ação {nome_acao!r} não existe no registro")
    tipo = a.get("tipo")
    base = {**reg.valores_base(), **{k: v for k, v in valores.items() if v is not None}}
    try:
        cwd = registro.resolver(a.get("cwd") or "{workspace}", base)
    except registro.PlaceholderInvalido as exc:
        raise ComandoInvalido(str(exc)) from None
    return Montado(argv=argv(a["comando"], base, reg.globais.get("claude_flags", ""), programas), cwd=cwd,
                   timeout_min=float(a.get("timeout_min") or 10), tipo=tipo, acao=nome_acao)


def ambiente(base: dict | None = None) -> dict:
    env = dict(os.environ if base is None else base)
    for k in list(env):
        if k in _SESSAO_NOMES or any(k.startswith(p) for p in _SESSAO_PREFIXOS):
            del env[k]
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    return env


def valores_do_item(reg, loop, item, extra: dict | None = None) -> dict:
    """Os placeholders que dependem do item (`registro.PLACEHOLDERS`). Valor ausente fica de fora: a ação que
    precisar dele falha no `resolver` com a mensagem certa, nunca com um argumento vazio."""
    d = item.detalhe or {}
    v = {"slug": loop.slug or None}
    if item.codigo:
        v["codigo"] = item.codigo
        v["pasta"] = item.codigo.rstrip(".")
    if d.get("n") is not None:
        v["n"] = d["n"]
    if d.get("linha") is not None:
        v["linha"] = d["linha"]
    v.update({k: x for k, x in (extra or {}).items() if x is not None})
    return v
