# -*- coding: utf-8 -*-
"""Base dos testes do autopilot: sys.path, pasta temporária e o registro de exemplo (`loops/`).

Nenhum teste daqui chama o `claude` nem lê uma fonte real: as sondas são falsas ou leem `examples/dados`.
"""
from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
from dataclasses import replace
from datetime import date
from pathlib import Path

RAIZ_HUB = Path(__file__).resolve().parent.parent
if str(RAIZ_HUB) not in sys.path:
    sys.path.insert(0, str(RAIZ_HUB))

FIXTURES = Path(__file__).resolve().parent / "fixtures"
HOJE = date(2026, 1, 6)


def gravar(arq: Path, obj) -> Path:
    arq.parent.mkdir(parents=True, exist_ok=True)
    arq.write_bytes((json.dumps(obj, ensure_ascii=False) if not isinstance(obj, str) else obj).encode("utf-8"))
    return arq


class TmpCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="autopilot-teste-"))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)


def registro_so(*projetos, pasta: Path | None = None):
    """O registro de exemplo (`loops/`), com os projetos da lista em `autonomo` e o resto `pausado` (o tick não os
    sonda). O modo e `so_itens` do `_global.yaml` são ajustes de quem usa: o teste não depende deles."""
    from autopilot import registro
    reg = registro.carregar(pasta)
    loops = {p: replace(lp, modo="autonomo" if p in projetos else "pausado") for p, lp in reg.loops.items()}
    globais = {k: v for k, v in reg.globais.items() if k != "so_itens"}
    return replace(reg, loops=loops, globais=globais)
