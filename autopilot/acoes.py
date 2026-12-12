# -*- coding: utf-8 -*-
"""acoes.py — Épico 02 · 02.5/02.6. Os botões DELE, pela linha de comando (a UI do Épico 03 chama o mesmo).

  python -m autopilot acao <nome> <projeto> <item> [--fala "…"] [--titulo "…"] [--politica k=v] [--url …]
                                                     [--escopo video|canal]
  python -m autopilot relancar <projeto> <item>

Regras:
  * Só ações `humano_botao` do registro (FR17), e só a que está nos `gate.botoes` da etapa ATUAL do item:
    um botão de uma etapa que o item já deixou para trás é recusado com a lista do que vale ali.
  * `comando` roda já (é rápido), com o mesmo ambiente limpo dos jobs; `local` grava a marca no SQLite.
  * `depois` vira PEDIDO: o daemon dispara no próximo ciclo com vaga (1 IA por vez continua valendo).
  * Todo botão vira uma linha em `jobs` com `tipo = botao` (os toques são contados por ela).
  * `decisao` pergunta o escopo ("só este item ou o projeto todo?"): `--escopo` é obrigatório, e `canal` é
    recusado com a instrução de editar o registro (regra do projeto ≠ botão).
"""
from __future__ import annotations

import subprocess
from dataclasses import dataclass, field
from datetime import datetime

from . import comando as cmd
from . import registro, segredo
from .estado import agora, linha_para_item
from .modelo import completar

#: o que fazer com uma parada que NÃO é do autopilot (a fonte a recria a cada tick)
FORA_DAQUI: dict = {}


#: o mesmo botão no mesmo item dentro desta janela (ou ainda rodando) = o 2º toque do MESMO pedido (R1-4)
JANELA_DUPLICADO_S = 20
#: botões que MUDAM a etapa do item: depois de um deles dar certo, os outros botões do item esperam a próxima
#: leitura da sonda — o gate na tela ainda é o de antes (R1-5: aprovou o outline e logo «pedir mudança» virava
#: uma sessão de IA reescrevendo um outline já aprovado). Decisão, política e título NÃO mudam a etapa.
#: Teto de um botão que roda comando (`_rodar`): um toque sem `fim` há mais que isto é de um PC que caiu (B-14).
TETO_BOTAO_S = 600
MUDAM_ETAPA = frozenset({"aprovar", "feito"})


class AcaoRecusada(ValueError):
    pass


@dataclass
class Feito:
    ok: bool
    mensagem: str
    saida: str = ""
    pedido_id: int | None = None
    linhas: list = field(default_factory=list)
    rc: int | None = None               # código de saída do comando, quando o botão roda um comando e ele recusou
    duplicado: bool = False             # R1-4: era o 2º toque do mesmo pedido — nada rodou de novo
    job_id: int | None = None           # a linha `botao` deste toque em `jobs`


def _linha_do_item(reg, estado, projeto: str, item_id: str):
    lp = reg.loops.get(projeto)
    if lp is None:
        raise AcaoRecusada(f"projeto {projeto!r} não está no registro ({', '.join(reg.loops)})")
    for r in estado.itens(projeto):
        if r["item"] == item_id:
            return lp, completar(linha_para_item(r), lp), r
    raise AcaoRecusada(f"{projeto} {item_id}: o item não está no último tick — confira com "
                       f"`python -m autopilot status {projeto}`")


def _item(reg, estado, projeto: str, item_id: str):
    lp, it, _ = _linha_do_item(reg, estado, projeto, item_id)
    return lp, it


def _rodar(argv, cwd, timeout=TETO_BOTAO_S):
    r = subprocess.run(argv, cwd=cwd, capture_output=True, timeout=timeout, env=cmd.ambiente(),
                       stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return r.returncode, (r.stdout.decode("utf-8", errors="replace") + r.stderr.decode("utf-8", errors="replace"))


def _cauda(saida: str) -> str:
    return segredo.redigir("\n".join((saida or "").strip().splitlines()[-40:]), segredo.valores_do_processo())


def _toque(estado, projeto, it, nome, rc, saida, inicio):
    jid = estado.abrir_job(projeto=projeto, item=it.item, acao=nome, tipo="botao",
                           linha=(it.detalhe or {}).get("linha"), etapa=it.etapa, inicio=inicio,
                           titulo=(it.detalhe or {}).get("titulo"))
    estado.atualizar_job(jid, fim=agora(), rc=rc, verificado="botao", tail=_cauda(saida))
    return jid


def _hhmm(iso: str | None) -> str:
    try:
        return datetime.fromisoformat(iso).strftime("%H:%M")
    except (TypeError, ValueError):
        return "?"


def executar(reg, estado, nome: str, projeto: str, item_id: str, campos: dict | None = None, *,
             escopo: str | None = None, rodar=_rodar, programas: cmd.Programas | None = None) -> Feito:
    campos = {k: v for k, v in (campos or {}).items() if v not in (None, "")}
    if nome == "relancar":
        return relancar(reg, estado, projeto, item_id)
    a = reg.acoes.get(nome)
    if a is None or a.get("tipo") != "humano_botao":
        validos = sorted(k for k, v in reg.acoes.items() if v.get("tipo") == "humano_botao")
        raise AcaoRecusada(f"{nome!r} não é um botão do registro (botões: {', '.join(validos)})")
    lp, it, linha_cache = _linha_do_item(reg, estado, projeto, item_id)
    botoes = (it.gate or {}).get("botoes") or []
    if nome not in botoes:
        raise AcaoRecusada(f"{projeto} {item_id} está em «{it.rotulo or it.etapa}» ({it.etapa}); aqui os botões são: "
                           f"{', '.join(botoes) or 'nenhum (gate sem botão: siga a instrução)'}")
    if nome in ("decisao", "decisao_politica"):          # o título é sempre deste item: sem escopo
        if escopo not in ("video", "canal"):
            raise AcaoRecusada("decisão: diga o escopo — `--escopo video` (só este item) ou `--escopo canal`")
        if escopo == "canal":
            raise AcaoRecusada("decisão para o PROJETO inteiro não é botão: edite o registro (loops/*.yaml) "
                               "e rode `python -m autopilot.registro --check`; o botão vale só para este item")
    valores = {**(a.get("valores") or {}), **campos}
    faltam = [c for c in a.get("campos") or [] if not valores.get(c)]
    if faltam:
        raise AcaoRecusada(f"{nome}: falta {', '.join('--' + f for f in faltam)}")
    linha, titulo = (it.detalhe or {}).get("linha"), (it.detalhe or {}).get("titulo")
    # R1-5: um botão que muda a etapa já deu certo depois da última leitura — o gate da tela é o de antes
    for b in estado.botoes_desde(projeto, it.item, linha_cache.get("atualizado") or ""):
        if b["acao"] in MUDAM_ETAPA and b["acao"] != nome:
            raise AcaoRecusada(f"{projeto} {item_id} acabou de mudar: você tocou «{b['acao']}» às {_hhmm(b.get('fim'))} e "
                               f"a fonte ainda não foi relida — espere a próxima leitura (até 1 min) e confira os "
                               f"botões de novo")
        if b["acao"] == nome and nome in MUDAM_ETAPA:
            return Feito(True, f"{nome} já foi feito às {_hhmm(b.get('fim'))} — é o mesmo pedido (a etapa muda na "
                               f"próxima leitura)", duplicado=True, job_id=b["id"])
    dep = a.get("depois")
    if dep:                                              # R3-6: um 2º toque não vira um 2º pedido na fila
        ped = estado.pedido_aberto(projeto, it.item, dep)
        if ped is not None:
            raise AcaoRecusada(f"já há um pedido «{ped.get('por') or nome}» na fila para {item_id} (pedido #{ped['id']}, "
                               f"de {_hhmm(ped.get('criado'))}): espere o daemon rodá-lo — ele entra no próximo ciclo "
                               f"com vaga de IA")
    if dep and (reg.acoes.get(dep) or {}).get("comando", "").find("{sessao}") >= 0:
        sessao = estado.ultima_sessao(projeto, it.item, linha)
        if not sessao:
            raise AcaoRecusada(f"{nome}: não há sessão do /roteiro para retomar neste item (nenhum job de IA do autopilot "
                               f"com session_id). Relance a etapa pelo daemon e mande o texto depois")
        valores["sessao"] = sessao
    base = {**reg.valores_base(), **cmd.valores_do_item(reg, lp, it, valores)}
    # tudo o que pode ser recusado ANTES de existir a linha do toque
    if a.get("comando"):
        try:
            argv = cmd.argv(a["comando"], base, reg.globais.get("claude_flags", ""), programas)
            cwd = registro.resolver(a.get("cwd") or "{workspace}", base)
        except (cmd.ComandoInvalido, registro.PlaceholderInvalido) as exc:
            raise AcaoRecusada(f"{nome}: {exc}") from None
    # R1-4: a linha do toque nasce ANTES do comando (fim NULL), numa transação que confere o 2º toque
    jid, dup = estado.abrir_botao(projeto=projeto, item=it.item, acao=nome, linha=linha, etapa=it.etapa,
                                  titulo=titulo, janela_s=JANELA_DUPLICADO_S, teto_s=TETO_BOTAO_S)
    if dup is not None:
        return Feito(True, f"{nome} já foi enviado há instantes — é o mesmo pedido", duplicado=True, job_id=dup["id"])
    rc_final, saida_final, verificado = None, "", "recusado"
    try:
        if a.get("comando"):
            rc_final, saida_final = rodar(argv, cwd)
            verificado = "botao"
            if rc_final != 0:
                return Feito(False, f"{nome} recusado (rc {rc_final}) — nada foi pedido ao daemon",
                             saida_final, job_id=jid, rc=rc_final)
            msg = f"✅ {nome} {projeto} {item_id}"
        else:
            marca = a.get("marca") or nome
            valor = next((str(valores[c]) for c in a.get("campos") or [] if valores.get(c)), "1")
            estado.marcar(projeto, it.item, marca, valor)
            rc_final, saida_final, verificado = 0, f"marca {marca} = {valor[:200]}", "botao"
            msg = f"✅ {nome} {projeto} {item_id} (marca {marca})"
    finally:
        estado.atualizar_job(jid, fim=agora(), rc=rc_final, verificado=verificado, tail=_cauda(saida_final))
    feito = Feito(True, msg, "" if not a.get("comando") else saida_final, job_id=jid)
    if nome == "marcar_publicado":
        feito.linhas.append("lembrete: o «publicado» vem da fonte (a planilha ou pasta do projeto) — marque-o lá; o autopilot "
                            "não escreve nela")
    if dep:
        feito.pedido_id = estado.pedir(projeto, it.item, dep, {k: valores[k] for k in ("fala", "sessao", "titulo")
                                                              if k in valores}, por=nome, etapa=it.etapa)
        feito.linhas.append(f"→ pedido #{feito.pedido_id}: o daemon roda `{dep}` no próximo ciclo com vaga")
    return feito


def relancar(reg, estado, projeto: str, item_id: str) -> Feito:
    """02.5: fecha a parada DO AUTOPILOT; o item volta a ser elegível no próximo ciclo. Parada da fonte, não."""
    lp, it = _item(reg, estado, projeto, item_id)
    linha = (it.detalhe or {}).get("linha")
    par = estado.parada_do_item(projeto, it.item, linha, titulo=(it.detalhe or {}).get("titulo"))
    if par is None:
        origem = (it.parada or {}).get("origem")
        if origem in FORA_DAQUI:
            raise AcaoRecusada(f"{projeto} {item_id}: " + FORA_DAQUI[origem].format(slug=lp.slug, codigo=it.codigo or "?"))
        raise AcaoRecusada(f"{projeto} {item_id}: não há parada do autopilot aberta neste item")
    inicio = agora()
    estado.relancar(par["id"])
    estado.sobrepor_parada(projeto, it.item, None)
    _toque(estado, projeto, it, "relancar", 0, f"parada #{par['id']} fechada: {par['erro'][:300]}", inicio)
    return Feito(True, f"✅ parada #{par['id']} fechada — {projeto} {item_id} volta a ser elegível no próximo ciclo "
                       f"(a ação era {par.get('acao') or '?'})")
