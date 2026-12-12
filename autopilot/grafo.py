# -*- coding: utf-8 -*-
"""grafo.py — Épico 04 · 04.1. O grafo do loop de um projeto, já posicionado, para a tela só desenhar.

Derivação PURA do registro (`loops/*.yaml`) + dos itens do último tick: mudar o YAML muda o mapa; o front não
interpreta YAML nem calcula layout.

Layout em camadas (esquerda → direita), em coordenadas de GRADE (coluna `x`, linha `y`; o front converte em px):
  * linha 0   = a ESPINHA do loop principal: da 1ª etapa, segue sempre o 1º `proximo` até a etapa `fim`;
  * linha -1  = os DESVIOS do principal (etapa fora da espinha, ex.: «Material reprovado», «Montagem parada»),
                na coluna da etapa da espinha que leva até ela (ou logo antes da que vem depois dela);
  * linha 1.. = um ramo por sub-loop (`short`) e, num canal, o loop próprio da comunidade (`<slug>-comunidade`),
                ancorado no nó de onde nasce (short em `montagem.rodando`, comunidade em `publicar`) e puxado para a
                esquerda quando passaria da largura do principal (o mapa não cresce para a direita).
  Uma etapa `fim` fora da espinha (ex.: «Short descartado») vai para o fim da linha do seu ramo.

Arestas: `principal` (segue o fluxo), `ramo` (âncora → 1ª etapa do ramo), `retorno` (volta: vai para uma coluna
anterior, ou de um desvio de volta à espinha).

Fichas: um item = uma ficha no nó da sua etapa. Etapa que não existe no grafo vira aviso (não explode).
Nada de URL nem caminho: a ficha leva o mesmo que o `to_json` do item já leva (NFR3).
"""
from __future__ import annotations

from .pessoas import dono_do_item, efetivo_da_etapa, situacao_auto

#: tipo do item -> tipo da ficha
TIPO_FICHA = {"video": "video", "titulo": "video", "proximo": "video", "short": "short", "post": "post",
              "lote": "post"}


def _espinha(etapas: list) -> list:
    """Da 1ª etapa, segue o 1º `proximo` até um `fim` (ou até repetir / sair da lista)."""
    por_id = {e.id: e for e in etapas}
    out, vistos = [], set()
    e = etapas[0] if etapas else None
    while e is not None and e.id not in vistos:
        out.append(e)
        vistos.add(e.id)
        if e.fim or not e.proximo:
            break
        e = por_id.get(e.proximo[0])
    return out


def _livre(ocupado: set, x: int, y: int) -> int:
    """A coluna livre mais perto de `x` na linha `y` (direita primeiro)."""
    for d in range(0, 64):
        for c in ((x + d, x - d) if d else (x,)):
            if c >= 0 and (c, y) not in ocupado:
                return c
    return x


def grafo(reg, projeto: str, resultados: dict | None = None, daemon_pausado: bool = False) -> dict:
    """`{projeto, tipo, modo, slug, nos, arestas, ramos, fichas, avisos, largura, altura}` (contrato do §5)."""
    lp = reg.loop(projeto)
    resultados = resultados or {}
    pos: dict = {}                     # id -> (x, y)
    no_de: dict = {}                   # id -> (Etapa, ramo, projeto)
    ocupado: set = set()
    desvios: set = set()

    def por(eid, x, y, etapa, ramo, proj):
        pos[eid] = (x, y)
        no_de[eid] = (etapa, ramo, proj)
        ocupado.add((x, y))

    # ── principal ──
    principal = [e for e in lp.etapas if not e.sub_loop]
    espinha = _espinha(principal)
    for i, e in enumerate(espinha):
        por(e.id, i, 0, e, "", projeto)
    largura = max(len(espinha), 1)
    na_espinha = {e.id for e in espinha}
    fins_soltos = []
    for e in principal:
        if e.id in na_espinha:
            continue
        if e.fim:
            fins_soltos.append(e)
            continue
        pred = next((s for s in espinha if e.id in s.proximo), None)
        if pred is not None:
            x = pos[pred.id][0]
        else:
            suc = next((pos[p][0] for p in e.proximo if p in na_espinha), 0)
            x = max(suc - 1, 0)
        por(e.id, _livre(ocupado, x, -1), -1, e, "", projeto)
        desvios.add(e.id)
    for e in fins_soltos:
        por(e.id, _livre(ocupado, largura, 0), 0, e, "", projeto)

    # ── ramos: os sub-loops do próprio loop ──
    ramos_def = []
    for nome in dict.fromkeys(e.sub_loop for e in lp.etapas if e.sub_loop):
        ramos_def.append((nome, projeto, [e for e in lp.etapas if e.sub_loop == nome]))

    ramos, arestas = [], []
    ult_espinha = next((e.id for e in reversed(espinha) if not e.fim), espinha[0].id if espinha else None)
    for linha, (nome, proj, etapas) in enumerate(ramos_def, start=1):
        if not etapas:
            continue
        esp = _espinha(etapas)
        resto = [e for e in etapas if e.id not in {s.id for s in esp}]
        n = len(esp) + len(resto)
        ancora = ult_espinha
        ax = pos[ancora][0] if ancora else 0
        x0 = max(0, min(ax, largura - n))
        for i, e in enumerate(esp + resto):
            por(e.id, x0 + i, linha, e, nome, proj)
        res = resultados.get(proj)
        ramos.append({"id": nome, "rotulo": nome,
                      "projeto": proj, "modo": reg.loops[proj].modo, "ancora": ancora, "y": linha,
                      "inativo": (res.inativo or None) if res is not None else None})
        if ancora:
            arestas.append({"de": ancora, "para": esp[0].id, "tipo": "ramo"})

    # ── arestas do fluxo ──
    vistas = {(a["de"], a["para"]) for a in arestas}
    for eid, (e, _, _) in no_de.items():
        for p in e.proximo:
            if p not in pos or (eid, p) in vistas:
                continue
            (x1, _), (x2, _) = pos[eid], pos[p]
            volta = x2 < x1 or (x2 == x1 and eid in desvios)
            arestas.append({"de": eid, "para": p, "tipo": "retorno" if volta else "principal"})
            vistas.add((eid, p))

    nos = []
    for eid, (e, ramo, proj) in no_de.items():
        ef = efetivo_da_etapa(proj, eid, e.ator, e.quem, e.fim, bool(e.acao or e.auto_botao))
        nos.append({"id": eid, "rotulo": e.rotulo, "ator": e.ator, "agentes": list(e.agentes), "x": pos[eid][0],
                    "y": pos[eid][1], "ramo": ramo, "projeto": proj, "fim": e.fim, "desvio": eid in desvios,
                    "gate": bool(e.gate), "quem": e.quem or None,
                    # 08.5: de quem é a etapa (o mapa a escreve por extenso) — a mesma regra que põe o item na lista de
                    # alguém. Épico 09: já com a troca da tabela `donos`; `trocado` e `pode_auto` para o menu do mapa
                    "dono": ef.dono, "trocado": ef.trocado, "pode_auto": ef.pode_auto})
        # 09.3 (§4.4): etapa em «automático» num projeto que não dispara (observar/pausado) ou com o daemon pausado diz isso
        aviso = situacao_auto(reg.loops[proj].modo, daemon_pausado) if ef.trocado and ef.escolha == "auto" else ""
        if aviso:
            nos[-1]["aviso_auto"] = aviso
    nos.sort(key=lambda n: (n["y"], n["x"]))

    # ── fichas ──
    fichas, avisos = [], []
    for proj in dict.fromkeys([projeto] + [r["projeto"] for r in ramos]):
        res = resultados.get(proj)
        for it in (res.itens if res is not None else []):
            if it.etapa not in pos or no_de[it.etapa][2] != proj:
                avisos.append(f"{proj} {it.item}: etapa {it.etapa!r} não está no mapa (bug da sonda?)")
                continue
            job = (it.detalhe or {}).get("job") or {}
            fichas.append({"projeto": proj, "item": it.item, "no": it.etapa,
                           "tipo": TIPO_FICHA.get(it.tipo, "video"), "titulo": (it.detalhe or {}).get("titulo") or "",
                           "desde": it.desde, "rodando": it.rodando, "parada": it.parada is not None,
                           "dele": it.dele, "dono": dono_do_item(it), "fim": it.fim,
                           "agente": (it.agentes[0] if it.agentes else None) if it.rodando else None,
                           "acao": job.get("acao")})
    fichas.sort(key=lambda f: (f["no"], f["desde"] or "9999", f["item"]))

    ys = [y for _, y in pos.values()] or [0]
    xs = [x for x, _ in pos.values()] or [0]
    return {"projeto": projeto, "tipo": lp.tipo, "modo": lp.modo, "slug": lp.slug, "nos": nos, "arestas": arestas,
            "ramos": ramos, "fichas": fichas, "avisos": avisos,
            # 05.5: projeto pausado leva a nota e o doc de retomada (o card cinza mostra)
            "nota": lp.nota or None, "doc_retomada": lp.doc_retomada or None,
            "grade": {"x_min": min(xs), "x_max": max(xs), "y_min": min(ys), "y_max": max(ys)}}
