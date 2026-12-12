# -*- coding: utf-8 -*-
"""config_global.py — Épico 03 · 03.7. A tela de ajustes muda o `loops/_global.yaml` CIRURGICAMENTE.

Só duas chaves são da tela: `modos.<projeto>` e `tick_segundos`. A edição troca SÓ o valor da linha certa e
deixa o resto do arquivo byte a byte igual (comentários, ordem, aspas, fim de linha). Sem mudança = arquivo
intocado (nem o mtime muda). `ruamel` não entra: não é byte-idêntico (memória `reference_yaml_edicao_cirurgica`).
O `pausado` não mora no YAML: é o `estado/controle.json` do daemon (`daemon.escrever_controle`).
"""
from __future__ import annotations

import os
import re
from pathlib import Path

from . import arquivo as _arquivo
from .registro import MODOS

ARQUIVO = Path(__file__).resolve().parent.parent / "loops" / "_global.yaml"
TICK_MIN, TICK_MAX = 10, 3600


class ConfigInvalida(ValueError):
    pass


def _linhas(bruto: bytes) -> list:
    return bruto.decode("utf-8").splitlines(keepends=True)


def _bloco_modos(linhas: list) -> tuple:
    """(início, fim) das linhas DENTRO do bloco `modos:` (fim exclusivo)."""
    ini = next((i for i, ln in enumerate(linhas) if re.match(r"^modos:\s*(#.*)?$", ln.rstrip("\r\n"))), None)
    if ini is None:
        raise ConfigInvalida("_global.yaml sem o bloco `modos:`")
    fim = ini + 1
    while fim < len(linhas):
        s = linhas[fim].rstrip("\r\n")
        if s and not s.startswith((" ", "\t")) and not s.startswith("#"):
            break
        fim += 1
    return ini + 1, fim


_MODO_RE = re.compile(r"^(?P<ind>\s+)(?P<chave>[\w-]+):(?P<esp>\s*)(?P<valor>[\w-]+)(?P<resto>\s*(#.*)?)(?P<eol>\r?\n?)$")
_TICK_RE = re.compile(r"^tick_segundos:(?P<esp>\s*)(?P<valor>\d+)(?P<resto>\s*(#.*)?)(?P<eol>\r?\n?)$")


def ler(arquivo: Path | None = None) -> dict:
    linhas = _linhas((arquivo or ARQUIVO).read_bytes())
    ini, fim = _bloco_modos(linhas)
    modos = {}
    for ln in linhas[ini:fim]:
        m = _MODO_RE.match(ln)
        if m:
            modos[m["chave"]] = m["valor"]
    tick = next((int(m["valor"]) for ln in linhas if (m := _TICK_RE.match(ln))), None)
    return {"modos": modos, "tick_segundos": tick}


def escrever(*, modos: dict | None = None, tick_segundos: int | None = None, arquivo: Path | None = None) -> dict:
    """Aplica as mudanças; devolve {mudou: [chaves], config: ler()}. Valida tudo antes de escrever (tudo ou nada)."""
    arq = arquivo or ARQUIVO
    bruto = arq.read_bytes()
    linhas = _linhas(bruto)
    ini, fim = _bloco_modos(linhas)
    atuais = ler(arq)
    mudou = []
    for p, modo in (modos or {}).items():
        if p not in atuais["modos"]:
            raise ConfigInvalida(f"projeto {p!r} não está em `modos` ({', '.join(atuais['modos'])})")
        if modo not in MODOS:
            raise ConfigInvalida(f"modo {modo!r} — use {' | '.join(MODOS)}")
    if tick_segundos is not None and not (isinstance(tick_segundos, int) and TICK_MIN <= tick_segundos <= TICK_MAX):
        raise ConfigInvalida(f"tick_segundos tem de ser inteiro entre {TICK_MIN} e {TICK_MAX}")
    for i in range(ini, fim):
        m = _MODO_RE.match(linhas[i])
        if m and m["chave"] in (modos or {}) and modos[m["chave"]] != m["valor"]:
            linhas[i] = f"{m['ind']}{m['chave']}:{m['esp']}{modos[m['chave']]}{m['resto']}{m['eol']}"
            mudou.append(f"modos.{m['chave']}")
    if tick_segundos is not None:
        for i, ln in enumerate(linhas):
            m = _TICK_RE.match(ln)
            if m and int(m["valor"]) != tick_segundos:
                linhas[i] = f"tick_segundos:{m['esp']}{tick_segundos}{m['resto']}{m['eol']}"
                mudou.append("tick_segundos")
    if mudou:
        # tmp + replace com novas tentativas (R1-11: o daemon lendo o YAML na hora negava o replace → PUT 500)
        _arquivo.gravar(arq, "".join(linhas).encode("utf-8"))
    return {"mudou": mudou, "config": ler(arq)}
