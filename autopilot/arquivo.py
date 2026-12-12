# -*- coding: utf-8 -*-
"""arquivo.py — Épico 06 · R1-11. Gravar um arquivo que OUTRO processo lê, sem nunca deixá-lo pela metade.

No Windows o `os.replace` falha com `PermissionError [WinError 5]` quando outro processo está com o destino
aberto naquele instante (a API lendo `daemon.json`/`links.json`, o daemon lendo `_global.yaml`). Medido no
06.1 (R1-11): com um leitor apertado, 185 de 187 trocas falharam. Uma nova tentativa alguns ms depois passa.
"""
from __future__ import annotations

import os
import time
from pathlib import Path

TENTATIVAS = 10
ESPERA_S = 0.05


def substituir(tmp: Path | str, destino: Path | str, tentativas: int = TENTATIVAS, espera_s: float = ESPERA_S) -> None:
    """`os.replace` com novas tentativas no PermissionError. Na última falha, apaga o tmp e levanta."""
    for i in range(tentativas):
        try:
            os.replace(tmp, destino)
            return
        except PermissionError:
            if i == tentativas - 1:
                Path(tmp).unlink(missing_ok=True)
                raise
            time.sleep(espera_s * (i + 1))


def gravar(arq: Path | str, dados: bytes, **kw) -> None:
    """tmp ao lado + `substituir`: quem lê vê o arquivo velho inteiro ou o novo inteiro, nunca um pedaço."""
    arq = Path(arq)
    tmp = arq.with_name(f"{arq.name}.{os.getpid()}.tmp")
    tmp.write_bytes(dados)
    substituir(tmp, arq, **kw)
