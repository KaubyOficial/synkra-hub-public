# -*- coding: utf-8 -*-
"""vista.py — story 01.7. O que o terminal (e, no Épico 03, a API) mostra, a partir de um tick ou do cache.

O shape do `--json` é CONGELADO aqui: a API do Épico 03 devolve exatamente estes dicts. Se a tela e o
terminal discordarem, a tela está errada (FR19).
"""
from __future__ import annotations

from datetime import datetime

from .estado import linha_para_item
from .modelo import Resultado, completar
from . import pessoas as _pessoas
from .pessoas import DONOS_COM_GENTE, cobranca, contar_por_dono, dias_na_etapa, dono_do_item, efetivo_do_item

VERSAO_CONTRATO = 1
EMOJI = {"codigo": "🔵", "ia": "🟣", "humano": "🟠", "terceiro": "⚪", None: "⚫"}
NOME_ATOR = {"codigo": "código", "ia": "IA", "humano": "você", "terceiro": "terceiro", None: "—"}


def sem_dono(reg, it) -> str | None:
    """06.1 (R3-1): etapa de IA/código com ação do autopilot que NINGUÉM vai rodar — o projeto está em «só observar»
    (ou o item está fora da prova controlada `so_itens`). Não é "com a máquina": a máquina não toca nele."""
    if reg is None or it.fim or it.parada is not None or it.rodando or it.ator not in ("ia", "codigo"):
        return None
    if dono_do_item(it) != "maquina":
        return None                       # épico 09: a etapa foi posta numa pessoa/terceiro — esperar por ela não é «ninguém roda»
    lp = reg.loops.get(it.projeto)
    if lp is None or not lp.tem(it.etapa) or not lp.etapa(it.etapa).acao:
        return None                       # `observa`: outro sistema roda (um cron, um painel…)
    if lp.modo != "autonomo":
        return (f"ninguém roda: o projeto está em «só observar» — ligue o modo autônomo em Ajustes › Autopilot, ou "
                f"rode esta etapa na sua sessão do Claude Code")
    from .decisor import na_lista
    lista = (reg.globais.get("so_itens") or {}).get(it.projeto)
    if not na_lista(it, lista):
        return (f"ninguém roda: neste projeto só {', '.join(lista)} dispara (prova controlada no _global.yaml) — tire a "
                f"linha `so_itens` para liberar, ou rode esta etapa na sua sessão")
    return None


def contagem(itens, reg=None) -> dict:
    c = {"total": 0, "dele": 0, "maquina": 0, "terceiro": 0, "esperando": 0, "parados": 0, "fim": 0, "sem_dono": 0,
         "desconhecido": 0}
    for it in itens:
        c["total"] += 1
        if it.fim:
            c["fim"] += 1
        elif it.parada is not None:
            c["parados"] += 1
        elif it.desconhecido:                   # R2-08: sem leitura da fonte — nem dele, nem da máquina
            c["desconhecido"] += 1
        elif it.dele:
            c["dele"] += 1
        elif it.de_terceiro:                    # Épico 05: espera outra PESSOA (a sócia), não a máquina
            c["terceiro"] += 1
        elif it.ator == "terceiro" and not it.rodando:   # não é de ninguém: a vez na fila, a data do post chegar
            c["esperando"] += 1
        elif sem_dono(reg, it):
            c["sem_dono"] += 1
        else:
            c["maquina"] += 1
    return c


def item_json(reg, it) -> dict:
    d = it.to_json()
    d["sem_dono"] = sem_dono(reg, it)
    ef = efetivo_do_item(it)
    # 09.3: «Cobrar <quem>»: o terceiro passou do prazo e o item é pendência do `responsavel` (some quando o item anda)
    d["cobranca"] = cobranca(it, ef)
    # 09.3: etapa em «automático» que parou: pendência do `responsavel`, com o motivo
    d["auto_parou"] = ({"motivo": str(it.parada.get("erro") or it.parada.get("origem") or "parou"), "responsavel": ef.responsavel}
                       if it.parada is not None and ef.trocado and ef.escolha == "auto" else None)
    if ef.trocado and ef.escolha == "terceiro":
        d["quem"] = ef.quem                  # «com quem» da troca (o registro pode nem ter `quem` nesta etapa)
    return d


def com_terceiros(reg, resultados: dict, agora=None) -> list:
    """09.3 — a lista «Com terceiros»: os itens cuja etapa está com um TERCEIRO (dono efetivo `terceiro`): item, com quem, há
    quantos dias na etapa, prazo, e se já venceu. Fora da conta de Alex e Sam; o vencido continua aqui (o item segue com o
    terceiro) E vira «Cobrar» na lista do `responsavel`. Item parado ou com job vivo não entra (parada é do responsável; job é
    da máquina). Os mais atrasados primeiro."""
    agora = agora or _pessoas.agora()
    out = []
    for p, res in resultados.items():
        for it in res.itens:
            if it.fim or it.parada is not None or it.rodando:
                continue
            ef = efetivo_do_item(it)
            if ef.dono != "terceiro":
                continue
            dias = dias_na_etapa(it.desde, agora)
            vencido = cobranca(it, ef, agora) is not None
            out.append({"projeto": p, "item": it.item, "etapa": it.etapa, "rotulo": it.rotulo,
                        "titulo": (it.detalhe or {}).get("titulo") or "", "quem": ef.quem or None, "desde": it.desde,
                        "dias": dias, "prazo_dias": ef.prazo_dias, "vencido": vencido, "responsavel": ef.responsavel})
    out.sort(key=lambda x: (not x["vencido"], -(x["dias"] or 0), x["projeto"], x["item"]))
    return out


def projeto_json(reg, p: str, res: Resultado, *, todos: bool = True) -> dict:
    lp = reg.loops[p]
    itens = res.itens if todos else [i for i in res.itens if not i.fim]
    return {"projeto": p, "tipo": lp.tipo, "slug": lp.slug, "modo": lp.modo, "inativo": res.inativo or None,
            "erro": res.erro or None, "avisos": list(res.avisos), "extra": {k: v for k, v in res.extra.items()
                                                                           if k != "traceback"},
            "contagem": contagem(res.itens, reg), "segundos": round(res.segundos, 2), "leituras": res.leituras,
            "dados_de": getattr(res, "dados_de", None),
            "itens": [item_json(reg, i) for i in _ordenar(itens)]}


def _ordenar(itens):
    return sorted(itens, key=lambda i: (i.fim, i.sub_loop != "", i.item))


def status_json(reg, resultados: dict, *, fonte: str, gerado_em: str, todos: bool = True,
                projeto: str | None = None) -> dict:
    ps = [p for p in resultados if projeto is None or p == projeto]
    return {"versao": VERSAO_CONTRATO, "fonte": fonte, "gerado_em": gerado_em,
            "projetos": [projeto_json(reg, p, resultados[p], todos=todos) for p in ps]}


def _chave_inbox(it):
    # parada primeiro, depois o mais antigo (sem data vai para o fim do grupo)
    return (it.parada is None, it.desde or "9999", it.item)


def inbox_json(reg, resultados: dict, *, fonte: str, gerado_em: str) -> dict:
    """Por projeto, por etapa: o que espera ELE (`total`) e, à parte, o que espera outra PESSOA (`terceiros`, Épico 05:
    a sócia) — essas etapas vêm com `quem` e não entram no `total` ("esperando você")."""
    grupos = []
    for p, res in resultados.items():
        meus = [i for i in res.itens if i.dele]
        deles = [i for i in res.itens if i.de_terceiro]
        ninguem = [i for i in res.itens if sem_dono(reg, i)]
        # 06.1 (R2-02): sonda caída = o grupo aparece MESMO vazio (o que espera ele ali não está nesta lista)
        if not meus and not deles and not ninguem and not res.erro:
            continue
        lp = reg.loops[p]
        etapas = []
        for eid in lp.ids:
            e = lp.etapa(eid)
            daqui = sorted([i for i in meus + deles if i.etapa == eid and i.parada is None], key=_chave_inbox)
            if daqui:
                etapas.append({"etapa": eid, "rotulo": e.rotulo, "itens": [item_json(reg, i) for i in daqui],
                               "terceiro": e.ator == "terceiro", "quem": e.quem or None, "sem_dono": False})
        # (parada de etapa trocada para terceiro/automático vai para o `responsavel`, que pode ser a Sam: `meus + deles`)
        parados = sorted([i for i in meus + deles if i.parada is not None], key=_chave_inbox)
        if parados:
            etapas.insert(0, {"etapa": "(parados)", "rotulo": "Parados", "itens": [item_json(reg, i) for i in parados],
                              "terceiro": False, "quem": None, "sem_dono": False})
        # as etapas de terceiro vão para o fim do grupo: primeiro o que é dele (sort estável: a ordem do loop fica)
        etapas.sort(key=lambda x: x["terceiro"])
        if ninguem:                         # R3-1: à parte, no fim — não conta como dele nem como da máquina
            etapas.append({"etapa": "(ninguém roda)", "rotulo": "Ninguém roda",
                           "itens": [item_json(reg, i) for i in sorted(ninguem, key=_chave_inbox)],
                           "terceiro": False, "quem": None, "sem_dono": True})
        # 08.5: quantos esperam cada pessoa (a soma dos três = `total` + `terceiros`; «ninguém roda» fica fora)
        grupos.append({"projeto": p, "tipo": lp.tipo, "total": len(meus), "terceiros": len(deles),
                       "sem_dono": len(ninguem), "erro": res.erro or None, "dados_de": res.dados_de,
                       "por_dono": contar_por_dono(meus + deles), "etapas": etapas})
    grupos.sort(key=lambda g: (not g["erro"], not any(e["etapa"] == "(parados)" for e in g["etapas"]),
                               g["total"] == 0, g["projeto"]))
    return {"versao": VERSAO_CONTRATO, "fonte": fonte, "gerado_em": gerado_em,
            "total": sum(g["total"] for g in grupos), "terceiros": sum(g["terceiros"] for g in grupos),
            "sem_dono": sum(g["sem_dono"] for g in grupos),
            "por_dono": {d: sum(g["por_dono"][d] for g in grupos) for d in DONOS_COM_GENTE},
            "com_terceiros": com_terceiros(reg, resultados),
            "com_erro": [g["projeto"] for g in grupos if g["erro"]], "grupos": grupos}


def resultados_do_cache(reg, estado) -> dict:
    """Os mesmos `Resultado` de um tick, mas lidos do SQLite (sem tocar nas fontes)."""
    out = {}
    for p, lp in reg.loops.items():
        if lp.modo == "pausado":
            continue
        info = estado.projeto_info(p)
        if info is None:
            continue
        res = Resultado(projeto=p, avisos=info.get("avisos") or [], inativo=info.get("inativo") or "",
                        erro=info.get("erro") or "", leituras=info.get("leituras") or 0,
                        segundos=info.get("segundos") or 0.0, extra=info.get("extra") or {})
        linhas = estado.itens(p)
        res.itens = [completar(linha_para_item(r), lp) for r in linhas]
        res.dados_de = max((r.get("atualizado") or "" for r in linhas), default="") or None
        out[p] = res
    return out


def ultimo_tick(estado) -> str | None:
    """06.1 (R2-02): a hora em que o cache foi lido das fontes (o último tick gravado) — não a hora da consulta."""
    try:
        r = estado.db.execute("SELECT inicio FROM ticks ORDER BY id DESC LIMIT 1").fetchone()
    except Exception:                          # noqa: BLE001 — banco antigo sem a tabela: sem hora
        return None
    return r[0] if r else None


def completar_com_cache(reg, resultados: dict, estado) -> dict:
    """06.1 (R2-02): num tick ao vivo, o projeto cuja sonda caiu volta SEM itens. Para o inbox não ficar mudo sobre ele,
    entram os itens da última leitura boa (do SQLite), marcados com a hora dela (`dados_de`) — e o erro continua."""
    cache = None
    for p, res in resultados.items():
        if res.erro and not res.itens:
            cache = cache if cache is not None else resultados_do_cache(reg, estado)
            velho = cache.get(p)
            if velho is not None and velho.itens:
                res.itens, res.dados_de = velho.itens, velho.dados_de
    return resultados


# ── texto ─────────────────────────────────────────────────────────────────────────────────────────────
def _quando(iso: str | None) -> str:
    if not iso:
        return ""
    try:
        d = datetime.fromisoformat(iso)
    except ValueError:
        return iso
    if d.tzinfo is not None:
        d = d.astimezone().replace(tzinfo=None)
    return f"desde {d:%d/%m %H:%M}"


def _resumo(c: dict) -> str:
    outra = f"{c['terceiro']} com outra pessoa · " if c.get("terceiro") else ""
    outra += f"{c['esperando']} esperando a vez · " if c.get("esperando") else ""
    outra += f"{c['sem_dono']} sem ninguém para rodar · " if c.get("sem_dono") else ""
    outra += f"{c['desconhecido']} sem leitura da fonte · " if c.get("desconhecido") else ""
    return (f"{c['total'] - c['fim']} ativo(s) · {c['dele']} esperam você · {c['maquina']} com a máquina · {outra}"
            f"{c['parados']} parado(s) · {c['fim']} concluído(s)")


def status_texto(reg, resultados: dict, *, todos: bool = False, projeto: str | None = None) -> str:
    out = []
    for p, res in resultados.items():
        if projeto and p != projeto:
            continue
        lp = reg.loops[p]
        c = contagem(res.itens, reg)
        out.append(f"■ {p} ({lp.tipo} · {lp.modo}) — {_resumo(c)}  [{res.segundos:.1f} s · {res.leituras} leitura(s)]")
        if res.erro:
            out.append(f"  🔴 sonda: {res.erro}")
        if res.inativo:
            out.append(f"  ⏸ {res.inativo}")
        for a in res.avisos:
            out.append(f"  ⚠ {a}")
        for it in _ordenar(res.itens):
            if it.fim and not todos:
                continue
            ator = ((it.detalhe or {}).get("job") or {}).get("tipo") if it.rodando and not it.parada else it.ator
            cor = "🔴" if it.parada else EMOJI.get(ator, "⚫")
            ag = f" [{', '.join(it.agentes)}]" if it.agentes else ""
            titulo = it.detalhe.get("titulo") or ""
            out.append(f"  {it.item:<12} {cor} {it.etapa:<20} {NOME_ATOR.get(ator, '?'):<8} {it.rotulo}{ag}"
                       f"  {_quando(it.desde)}")
            if titulo:
                out.append(f"  {'':<12}    «{titulo[:90]}»")
            job = (it.detalhe or {}).get("job")
            if job:
                out.append(f"  {'':<12}    ▶ autopilot rodando {job.get('acao')} (job {job.get('id')}) "
                           f"{_quando(job.get('desde'))}")
            if it.parada:
                out.append(f"  {'':<12}    🔴 {it.parada.get('erro', '')[:220]}")
            for a in it.avisos:
                out.append(f"  {'':<12}    ⚠ {a}")
    return "\n".join(out)


def inbox_texto(reg, resultados: dict) -> str:
    js = inbox_json(reg, resultados, fonte="", gerado_em="")
    por_item = {(i.projeto, i.item): i for r in resultados.values() for i in r.itens}
    com_erro = js["com_erro"]
    if not js["grupos"]:
        return "Nada esperando você. ✅"
    if not js["total"] and not js["terceiros"] and not js["sem_dono"] and not com_erro:
        return "Nada esperando você. ✅"
    topo = (f"Esperando você: {js['total']} item(ns)"
            + (f" · com outra pessoa: {js['terceiros']}" if js["terceiros"] else "")
            + (f" · ninguém roda: {js['sem_dono']}" if js["sem_dono"] else ""))
    out = [topo]
    if com_erro:
        out.append(f"⚠ a leitura falhou em {len(com_erro)} projeto(s) ({', '.join(com_erro)}): o que espera você neles "
                   f"pode não estar nesta lista")
    for g in js["grupos"]:
        mais = f" · +{g['terceiros']} com outra pessoa" if g["terceiros"] else ""
        out.append(f"\n■ {g['projeto']} ({g['total']}{mais})")
        if g["erro"]:
            velho = f" — mostrando a última leitura boa ({_quando(g['dados_de'])})" if g["dados_de"] else \
                " — sem leitura anterior para mostrar"
            out.append(f"  🔴 a leitura deste projeto falhou: {g['erro'][:200]}{velho}")
        for e in g["etapas"]:
            de_quem = f" — com {e['quem']}" if e["terceiro"] and e["quem"] else ""
            out.append(f"  ▸ {e['rotulo']} ({len(e['itens'])}){de_quem}")
            for ij in e["itens"]:
                it = por_item[(g["projeto"], ij["item"])]
                titulo = it.detalhe.get("titulo") or ""
                out.append(f"    {it.item:<12} {_quando(it.desde):<18} {('«' + titulo[:70] + '»') if titulo else ''}")
                if e.get("sem_dono"):
                    out.append(f"      ⏸ {it.rotulo}: {ij['sem_dono']}")
                    continue
                if it.parada:
                    out.append(f"      🔴 {it.parada.get('erro', '')[:240]}")
                    out.append(f"      → o que fazer: {it.o_que_fazer()}")
                    if it.parada.get("origem") == "autopilot":
                        out.append(f"      ↻ terminal: python -m autopilot relancar {g['projeto']} {it.item}"
                                   + (f"   (log: {it.parada['log']})" if it.parada.get("log") else ""))
                    if it.parada.get("retomar_com"):
                        out.append(f"      ↻ terminal: {it.parada['retomar_com']}")
                if it.de_terceiro and it.espera:
                    out.append(f"      ⏳ {it.espera}")
                if it.nota:
                    out.append(f"      ℹ {it.nota}")
                if it.gate:
                    out.append(f"      → {it.gate['instrucao']}")
                    if it.gate.get("botoes"):
                        out.append(f"      [botão: {', '.join(it.gate['botoes'])}]")
                for nome in (it.gate or {}).get("links") or []:
                    if it.privado.get(nome):
                        out.append(f"      🔗 {nome}: {it.privado[nome]}")
                for a in it.avisos:
                    out.append(f"      ⚠ {a}")
    return "\n".join(out)
