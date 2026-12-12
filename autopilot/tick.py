# -*- coding: utf-8 -*-
"""tick.py — um tick completo: as sondas de todos os projetos fora de `pausado`, o registro preenche o ator
de cada item, e o SQLite guarda o estado + histórico (stories 01.4–01.7).

O tick só LÊ as fontes (nada é disparado aqui). O daemon do Épico 02 (`daemon.py`) chama `rodar` em laço e
decide/dispara depois, com o resultado.
"""
from __future__ import annotations

import json
import logging
import time
import traceback
from dataclasses import dataclass, field
from pathlib import Path

from . import arquivo, eventos
from .estado import Estado, agora, casa_item
from .modelo import Resultado, completar

log = logging.getLogger("autopilot.tick")

#: Épico 03: as URLs dos itens (o `Item.privado`) para o redirecionamento `/autopilot/abrir/…` da API. Fica FORA do
#: SQLite e de toda resposta JSON (regra do 01: link é nome simbólico); a API só a lê para mandar o navegador lá.
LINKS = "links.json"


def gravar_links(pasta: Path, resultados: dict) -> None:
    """`estado/links.json` = {projeto: {item: {nome: url ou caminho}}}, reescrito inteiro a cada tick."""
    mapa = {p: {it.item: dict(it.privado) for it in res.itens if it.privado} for p, res in resultados.items()
            if not res.erro}
    antigo = {}
    try:
        antigo = json.loads((Path(pasta) / LINKS).read_bytes().decode("utf-8"))
    except (OSError, ValueError):
        pass
    for p, res in resultados.items():         # sonda com erro: fica o último mapa conhecido do projeto
        if res.erro and p in antigo:
            mapa[p] = antigo[p]
    try:
        arquivo.gravar(Path(pasta) / LINKS, json.dumps(mapa, ensure_ascii=False).encode("utf-8"))   # R1-11
    except OSError:
        pass                              # fica o mapa do tick anterior (os links mudam pouco)


@dataclass
class Tick:
    inicio: str
    segundos: float = 0.0
    resultados: dict = field(default_factory=dict)      # projeto -> Resultado (itens já completados)
    por_sonda: dict = field(default_factory=dict)       # projeto -> segundos
    leituras: dict = field(default_factory=dict)        # projeto -> nº de leituras
    pausados: list = field(default_factory=list)


def sobrepor(estado: Estado, res: Resultado) -> None:
    """Épico 02: põe no item o que o AUTOPILOT sabe e a fonte não: a parada aberta dele (origem `autopilot`)
    e o job vivo (`detalhe.job`). Parada da fonte (painel, narração abortada) tem precedência e fica."""
    paradas = estado.paradas_abertas(res.projeto)
    vivos = [j for j in estado.jobs_vivos() if j["projeto"] == res.projeto]
    for it in res.itens:
        linha = (it.detalhe or {}).get("linha") if it.tipo in ("video", "titulo") else None
        titulo = (it.detalhe or {}).get("titulo")
        # R2-06: pelo nome ou pelo título gravado; a linha sozinha só para registro antigo (sem título)
        casa = lambda x, it=it, linha=linha, titulo=titulo: casa_item(x, it.item, linha, titulo)
        par = next((x for x in paradas if casa(x)), None)
        if par is not None and it.parada is None:
            it.parada = {"origem": "autopilot", "id": par["id"], "acao": par.get("acao"), "quando": par["quando"],
                         "erro": par["erro"], "log": par.get("log_path"), "rc": par.get("rc")}
        job = next((x for x in vivos if casa(x)), None)
        if job is not None:
            it.detalhe["job"] = {"id": job["id"], "acao": job["acao"], "tipo": job["tipo"], "desde": job["inicio"],
                                 "pid": job.get("pid")}


def sondas_padrao() -> dict:
    """As sondas disponíveis, por nome (`sonda:` do YAML). Cada uma é `fn(reg, loop, marcas=…) -> Resultado`, só leitura.
    `marcas` = {(projeto, item): {chave: quando}}. Para ligar uma fonte nova: escreva a sonda em `autopilot/sondas/`,
    registre-a aqui e use o nome em `loops/<projeto>.yaml`."""
    def arquivo_json(reg, lp, marcas=None):
        from .sondas import arquivo as s
        return s.sondar(reg, lp, marcas)
    return {"arquivo": arquivo_json}


def projetos_ativos(reg) -> list:
    return [p for p, lp in reg.loops.items() if lp.modo != "pausado"]


def rodar(reg, estado: Estado, *, sondas: dict | None = None) -> Tick:
    """Um tick. `sondas` = {nome: fn(reg, loop, marcas=…) -> Resultado}; o padrão é `sondas_padrao()` (testes injetam as suas)."""
    t0 = time.time()
    tk = Tick(inicio=agora())
    ativos = projetos_ativos(reg)
    tk.pausados = [p for p in reg.loops if p not in ativos]
    sondas = sondas_padrao() if sondas is None else sondas
    marcas = estado.marcas_quando()
    lidos: dict = {}
    for p in ativos:
        lp = reg.loops[p]
        fn = sondas.get(lp.sonda)
        if fn is None:
            continue                      # fica `inativo: sem sonda para o tipo …` (abaixo)
        t1 = time.time()
        try:
            res = fn(reg, lp, marcas=marcas)
            res.projeto = p
        except Exception as exc:          # sonda que cai não derruba o tick
            res = Resultado(projeto=p, erro=f"{type(exc).__name__}: {exc}",
                            extra={"traceback": traceback.format_exc(limit=4)[-1500:]})
        tk.por_sonda[p] = round(time.time() - t1, 2)
        tk.leituras[p] = res.leituras
        lidos[p] = res
    for p in ativos:                      # projeto pausado não é gravado nem mostrado (nem que a sonda o leia)
        lp = reg.loops[p]
        res = lidos.get(p) or Resultado(projeto=p, inativo=f"sem sonda para o tipo {lp.tipo!r}")
        tk.resultados[p] = res
        for it in res.itens:
            completar(it, lp)
    for p, res in tk.resultados.items():
        sobrepor(estado, res)
        for item, de, para in estado.gravar_resultado(res):
            eventos.emitir(estado.pasta, "item_mudou", projeto=p, item=item, de=de, para=para)
    gravar_links(estado.pasta, tk.resultados)
    tk.segundos = time.time() - t0
    estado.gravar_tick(tk.inicio, tk.segundos, {"por_sonda": tk.por_sonda, "leituras": tk.leituras,
                                               "itens": sum(len(r.itens) for r in tk.resultados.values())})
    return tk
