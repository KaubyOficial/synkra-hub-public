# -*- coding: utf-8 -*-
"""console.py — saída UTF-8 mesmo com stdout redirecionado (no Windows ele nasce em cp1252: NFR8)."""
from __future__ import annotations

import sys


def utf8() -> None:
    for fluxo in (sys.stdout, sys.stderr):
        try:
            fluxo.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
