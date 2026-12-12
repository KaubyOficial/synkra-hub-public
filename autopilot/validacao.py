# -*- coding: utf-8 -*-
"""validacao.py — 08.3. O que um botão e um ajuste podem receber: UMA função, usada pela API (5296) e pelo trabalhador
da nuvem (`comandos.py`). Mesmos limites, mesmas expressões, mesmas mensagens — o que a API recusa o clique online
também recusa, e o que a API aceita não ganha regra nova.

Antes da 08.3 isto morava dentro do `create_app` (FastAPI). Nada aqui conhece FastAPI: o erro é `RespostaErro(status,
detail)` e quem serve HTTP o converte (a API o devolve como o mesmo JSON de antes).
"""
from __future__ import annotations

import re

from . import config_global, registro
from .daemon import escrever_controle, ler_controle
from .respostas import RespostaErro, botoes_do_registro

# ── validação dos campos dos botões (§4.4) ──
RE_PROJETO = re.compile(r"^[a-z][a-z0-9_-]{1,40}$")   # o nome do loop pode ter _
RE_ITEM = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.\-]{0,40}$")
RE_URL = re.compile(r"^https://[^\s<>\"']{4,500}$")
RE_POLITICA = re.compile(r"^[a-z_]{2,40}=[\w.\-]{1,60}$")
FALA_MAX = 4000
DECISAO_FALA_MIN = 10


def validar_acao(reg, nome: str, projeto: str, item: str, *, fala=None, titulo=None, politica=None, url=None,
                 escopo=None, n=None) -> dict:
    """`POST /autopilot/acoes/{nome}`: confere botão, projeto, item e cada campo, na ordem de sempre. Devolve os `campos`
    que o `acoes.executar` recebe (só os preenchidos); recusa com `RespostaErro(404|422, …)`.
    Os TIPOS (texto, inteiro) quem chama já garantiu: a API pelo pydantic, o trabalhador por `comandos.checar_tipos`."""
    if nome not in botoes_do_registro(reg):
        raise RespostaErro(404, f"{nome!r} não é um botão")
    if not RE_PROJETO.fullmatch(projeto) or projeto not in reg.loops:
        raise RespostaErro(422, "projeto inválido")
    if not RE_ITEM.fullmatch(item):
        raise RespostaErro(422, "item inválido")
    if url is not None and not RE_URL.fullmatch(url):
        raise RespostaErro(422, "url tem de começar com https://")
    if escopo is not None and escopo not in ("video", "canal"):
        raise RespostaErro(422, "escopo: video ou canal")
    if politica is not None and not RE_POLITICA.fullmatch(politica):
        raise RespostaErro(422, "política no formato chave=valor (ex.: cta=nenhum)")
    if n is not None and not (1 <= n <= 9):
        raise RespostaErro(422, "n entre 1 e 9")
    for campo, v in (("fala", fala), ("titulo", titulo)):
        if v is not None and (not v.strip() or len(v) > FALA_MAX):
            raise RespostaErro(422, f"{campo} vazio ou longo demais")
    if nome in ("decisao", "decisao_politica") and len((fala or "").strip()) < DECISAO_FALA_MIN:
        raise RespostaErro(422, f"decisão: escreva ao menos {DECISAO_FALA_MIN} caracteres")
    return {k: v for k, v in {"fala": fala, "titulo": titulo, "politica": politica, "url": url, "n": n}.items()
            if v is not None}


def aplicar_config(ctx, *, modos: dict | None = None, tick_segundos: int | None = None, pausado: bool | None = None,
                   por: str = "tela (ajustes)") -> list:
    """`PUT /autopilot/config`: valida e grava (modo por projeto, tick, pausar/retomar). Devolve `mudou` (chaves).
    Um projeto de tipo «pausado» não volta a ser outro modo por aqui. Recusa com `RespostaErro(422, …)`."""
    reg = ctx.reg()
    for p, modo in (modos or {}).items():
        lp = reg.loops.get(p)
        if lp is not None and lp.tipo == registro.TIPO_PAUSADO and modo != "pausado":
            raise RespostaErro(422, f"{p} é um projeto pausado sem loop: para retomar, leia "
                                    f"{lp.doc_retomada} (o loop de verdade é outro plano)")
    try:
        r = config_global.escrever(modos=modos, tick_segundos=tick_segundos, arquivo=ctx.global_yaml)
    except config_global.ConfigInvalida as exc:
        raise RespostaErro(422, str(exc))
    mudou = list(r["mudou"])
    if pausado is not None and bool(ler_controle(ctx.pasta).get("pausado")) != pausado:
        escrever_controle(ctx.pasta, pausado=pausado, por=por)
        mudou.append("pausado")
    return mudou


# ── recusas do `acoes` em português de quem usa a tela (o texto técnico vai junto, em `tecnico`) ──
_RECUSAS_HUMANAS = (
    ("aqui os botões são",
     "Este item já mudou de etapa desde a última leitura: a tela vai se atualizar — confira o que ele pede agora."),
    ("acabou de mudar: você tocou",
     "Este item acabou de mudar (você já tocou outro botão nele): espere a próxima leitura (até 1 min) e confira os "
     "botões de novo."),
    ("já há um pedido",
     "Você já mandou esse pedido: ele está na fila, esperando o autopilot — não precisa mandar de novo."),
    ("não está no último tick",
     "Este item não está mais na lista (a fonte mudou): a tela vai se atualizar."),
    ("decisão para o PROJETO inteiro não é botão",
     "Regra para o projeto inteiro não é botão: ela muda no registro (loops/*.yaml). Este botão vale só para este item."),
)


def humanizar(msg: str) -> str:
    for trecho, texto in _RECUSAS_HUMANAS:
        if trecho in (msg or ""):
            return texto
    return msg


def motivo_da_saida(saida: str) -> str:
    """A linha que explica uma recusa: o `detail` de uma resposta JSON, ou a última linha útil da saída do comando."""
    import json
    s = (saida or "").strip()
    try:
        j = json.loads(s)
        if isinstance(j, dict) and j.get("detail"):
            det = j["detail"]
            return str(det.get("mensagem") or det.get("erro") or det) if isinstance(det, dict) else str(det)
    except ValueError:
        pass
    linhas = [ln.strip() for ln in s.splitlines() if ln.strip() and not ln.strip().startswith(("Traceback", "File "))]
    return linhas[-1][:400] if linhas else ""
