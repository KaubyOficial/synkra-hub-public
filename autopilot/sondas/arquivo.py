# -*- coding: utf-8 -*-
"""Sonda `arquivo`: o estado de cada item vem de `<raizes.dados>/<projeto>.json` (só leitura).

    {"itens": [{"item": "A.001", "etapa": "rascunho", "titulo": "Texto", "desde": "2026-01-05T09:00:00+00:00"}]}

`etapa` tem de ser uma etapa do loop (o registro avisa quando não é). Um botão com `marca: <etapa>_ok` (ver
`loops/_acoes.yaml`) faz o item passar para a etapa seguinte sem editar o arquivo. É a sonda dos loops de exemplo
(`loops/`); para ler outra fonte, escreva uma sonda parecida e registre-a em `tick.sondas_padrao`.
"""
from __future__ import annotations

import json
from pathlib import Path

from ..modelo import Item, Resultado


def sondar(reg, lp, marcas: dict | None = None) -> Resultado:
    arq = Path(reg.raizes["dados"]) / f"{lp.projeto}.json"
    res = Resultado(projeto=lp.projeto, extra={"fonte": arq.name})
    try:
        dados = json.loads(arq.read_bytes().decode("utf-8"))
        brutos = dados["itens"]
    except (OSError, ValueError, KeyError, TypeError) as exc:
        res.erro = f"{type(exc).__name__}: {exc}"
        return res
    res.leituras = 1
    for d in brutos:
        if not isinstance(d, dict) or not d.get("item") or not d.get("etapa"):
            res.avisos.append(f"item ignorado (precisa de `item` e `etapa`): {str(d)[:80]}")
            continue
        etapa = str(d["etapa"])
        if lp.tem(etapa) and f"{etapa}_ok" in (marcas or {}).get((lp.projeto, str(d["item"])), {}) \
                and lp.etapa(etapa).proximo:
            etapa = lp.etapa(etapa).proximo[0]
        res.itens.append(Item(projeto=lp.projeto, item=str(d["item"]), tipo="video", etapa=etapa,
                              codigo=str(d.get("codigo") or ""), desde=d.get("desde"),
                              detalhe={"titulo": str(d.get("titulo") or "")}))
    return res
