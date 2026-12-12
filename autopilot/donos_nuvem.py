# -*- coding: utf-8 -*-
"""donos_nuvem.py — épico 09 · 09.2. O HUB LOCAL troca o dono de uma etapa NA NUVEM.

O site na nuvem grava a tabela `donos` direto, com a conta de quem entrou (RLS + gatilho carimbam quem e quando). O hub local
(localhost) não tem login: quem grava é o PC, com a chave de serviço do `.env` (a mesma do trabalhador da nuvem). Este módulo é
o caminho dessa gravação, chamado pelas rotas `PUT /autopilot/donos` e `POST /autopilot/donos/padrao` da API local.

  * valida contra o REGISTRO (projeto e etapa existem, etapa não é `fim`, «automático» só onde há `acao` ou `auto_botao`),
    com as mesmas regras do banco (terceirizado pede «com quem»; prazo 1–365 ou vazio; responsável = Alex ou Sam);
  * `atualizado_por` = a linha de `pessoas` do `responsavel` (sem sessão o gatilho do banco mantém o que vier): o hub local é o PC
    do Alex, e o `responsavel` do menu é quem fez a troca;
  * todas as linhas num único pedido (o PostgREST grava tudo ou nada): «os 6 canais» nunca fica pela metade;
  * rede fora / servidor recusando = `ErroDonos` com a frase para a tela — NUNCA se dá a troca como feita;
  * depois de gravar, baixa a tabela de novo e atualiza a cópia local (`estado/donos.json`): o mapa do hub local já mostra o
    dono novo sem esperar o próximo tick.

A chave de serviço LÊ as três tabelas e GRAVA só `donos` (migração 0002: `grant insert, update, delete on donos`); sem sessão o
gatilho do banco exige o `atualizado_por` (a pessoa escolhida em «quem está trocando» no menu, lida da tabela `pessoas`, nunca
fixa no código) e carimba a hora do servidor. Sem o grant (migração ainda não aplicada) o servidor responde «permission denied»
e a frase diz isso; nada é trocado.
"""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from urllib.parse import quote

from . import donos, nuvem, pessoas

PRAZO_S = 15.0
MAX_PROJETOS = 24
COLUNAS = "projeto,etapa,dono,quem,prazo_dias,responsavel,atualizado_por,atualizado_em"


class ErroDonos(Exception):
    """Não deu para trocar (ou ler): `status` HTTP e a frase para a tela."""

    def __init__(self, status: int, mensagem: str):
        super().__init__(mensagem)
        self.status = status
        self.mensagem = mensagem


def _etapa_do_registro(reg, projeto: str, etapa: str):
    lp = reg.loops.get(projeto)
    if lp is None:
        raise ErroDonos(404, f"O projeto {projeto!r} não está no registro.")
    for e in lp.etapas:
        if e.id == etapa:
            return e
    raise ErroDonos(404, f"A etapa {etapa!r} não existe no projeto {projeto!r}.")


def validar_troca(reg, projetos, etapa, dono, quem, prazo_dias, responsavel) -> list:
    """As linhas a gravar (`projeto, etapa, dono, quem, prazo_dias, responsavel`) ou `ErroDonos(422, frase)`."""
    if not isinstance(projetos, list) or not projetos or len(projetos) > MAX_PROJETOS or not all(isinstance(p, str) for p in projetos):
        raise ErroDonos(422, "Diga em que projeto a troca vale.")
    if dono not in pessoas.DONOS_DA_TABELA:
        raise ErroDonos(422, f"Dono {dono!r} não existe: use {', '.join(pessoas.DONOS_DA_TABELA[:-1])} ou {pessoas.DONOS_DA_TABELA[-1]}.")
    if responsavel not in pessoas.PESSOAS:
        raise ErroDonos(422, "Diga quem está trocando (" + " ou ".join(p["nome"] for p in pessoas.PESSOAS.values()) + ").")
    terceiro = dono == "terceiro"
    quem = (quem or "").strip() if isinstance(quem, str) or quem is None else None
    if terceiro:
        if not quem:
            raise ErroDonos(422, "Diga com quem está (o nome da pessoa ou da empresa).")
        if len(quem) > 200:
            raise ErroDonos(422, "O nome de «com quem» passa de 200 letras.")
        if prazo_dias is not None and (not isinstance(prazo_dias, int) or isinstance(prazo_dias, bool)
                                       or not 1 <= prazo_dias <= 365):
            raise ErroDonos(422, "O prazo é de 1 a 365 dias (deixe vazio para não cobrar).")
    linhas = []
    for projeto in dict.fromkeys(projetos):
        e = _etapa_do_registro(reg, projeto, etapa)
        if e.fim:
            raise ErroDonos(422, f"«{e.rotulo}» é uma etapa final: ninguém espera nela, não tem dono para trocar.")
        if dono == "auto" and not (e.acao or e.auto_botao):
            raise ErroDonos(422, f"Automático não vale em «{e.rotulo}» ({projeto}): a etapa não tem ação nem botão automático no registro.")
        linhas.append({"projeto": projeto, "etapa": etapa, "dono": dono, "quem": quem if terceiro else None,
                       "prazo_dias": prazo_dias if terceiro else None, "responsavel": responsavel})
    return linhas


def validar_volta(reg, projetos, etapa) -> list:
    if not isinstance(projetos, list) or not projetos or len(projetos) > MAX_PROJETOS or not all(isinstance(p, str) for p in projetos):
        raise ErroDonos(422, "Diga em que projeto a volta ao padrão vale.")
    for projeto in projetos:
        _etapa_do_registro(reg, projeto, etapa)
    return list(dict.fromkeys(projetos))


# ── a conversa com a nuvem ────────────────────────────────────────────────────────────────────────────

def _abrir(raiz=None, cfg=None):
    """`(Http, cfg)` ou `ErroDonos(503)` quando o PC não tem a nuvem ligada."""
    if cfg is None:
        cfg, motivo = nuvem.carregar_config(raiz) if raiz is not None else nuvem.carregar_config()
        if cfg is None:
            raise ErroDonos(503, f"A nuvem não está ligada neste PC ({motivo}). Nada foi trocado.")
    return nuvem.Http(cfg), cfg


def _pedir(http, cfg, metodo: str, caminho: str, corpo=None, *, prefer: str | None = None, max_resposta: int = 256 * 1024) -> tuple:
    """Um pedido ao PostgREST; rede fora / prazo vira `ErroDonos(503)`. Devolve `(status, bytes)`."""
    cancelar = threading.Event()
    prazo = time.monotonic() + PRAZO_S
    try:
        return http.pedir(metodo, caminho, None if corpo is None else json.dumps(corpo, ensure_ascii=False).encode("utf-8"),
                          prazo, cancelar, max_resposta=max_resposta, prefer=prefer)
    except nuvem.Cortado:
        raise ErroDonos(503, "A nuvem não respondeu a tempo. A troca não foi gravada.") from None
    except nuvem.ErroRede as exc:
        raise ErroDonos(503, "Sem conexão com a nuvem: a troca não foi gravada. "
                             f"({nuvem._sem_chave(str(exc), cfg)})") from None


def _recusa(status: int, resp: bytes, cfg) -> ErroDonos:
    texto = nuvem._sem_chave(resp[:300].decode("utf-8", "replace"), cfg)
    if status in (401, 403) or "42501" in texto or "permission denied" in texto.lower():
        return ErroDonos(502, "A nuvem recusou: a chave deste PC não pode gravar a troca de dono (falta aplicar a migração 0002 "
                              "atualizada, que libera a escrita em `donos` para a chave de serviço). Nada foi trocado — use o site na nuvem.")
    if status == 404 and ("PGRST205" in texto or "42P01" in texto):
        return ErroDonos(502, "A tabela `donos` ainda não existe na nuvem (a migração 0002 não foi rodada). Nada foi trocado.")
    return ErroDonos(502, f"A nuvem recusou a troca ({status}). Nada foi trocado.")


def _id_da_pessoa(http, cfg, responsavel: str) -> str:
    """A linha de `pessoas` de quem trocou (o `atualizado_por`: sem sessão o gatilho do banco mantém o que vier)."""
    st, resp = _pedir(http, cfg, "GET", "/rest/v1/pessoas?select=id,nome&limit=50")
    if st != 200:
        raise _recusa(st, resp, cfg)
    nome = pessoas.normalizar(pessoas.PESSOAS[responsavel]["nome"])
    for p in json.loads(resp.decode("utf-8")):
        partes = str(p.get("nome", "")).split()
        if partes and pessoas.normalizar(partes[0]) == nome and p.get("id"):
            return str(p["id"])
    raise ErroDonos(502, f"{pessoas.PESSOAS[responsavel]['nome']} não está na tabela `pessoas` da nuvem. Nada foi trocado.")


#: `(monotônico, lista)` da última leitura de `pessoas` — o nome de quem trocou muda raramente; a tela pede a cada 30 s
_PESSOAS: dict = {"em": None, "lista": []}
PESSOAS_VALE_S = 600.0
PESSOAS_FALHA_S = 60.0


def esquecer_pessoas() -> None:
    """Só para os testes."""
    _PESSOAS.update(em=None, lista=[], prazo=0.0)


def pessoas_da_nuvem(raiz=None, cfg=None, *, agora=time.monotonic) -> list:
    """`[{id, nome}]` para o hub local escrever «trocado por Sam». Guarda a resposta 10 min (1 min se falhou: com a nuvem
    fora a tela não espera rede a cada leitura). Sem rede / sem nuvem: a última lista boa, ou vazia (a tela some o nome)."""
    t = agora()
    if _PESSOAS["em"] is not None and t - _PESSOAS["em"] < _PESSOAS.get("prazo", PESSOAS_VALE_S):
        return list(_PESSOAS["lista"])
    try:
        http, cfg = _abrir(raiz, cfg)
        try:
            st, resp = _pedir(http, cfg, "GET", "/rest/v1/pessoas?select=id,nome&limit=50")
        finally:
            http.fechar()
        if st != 200:
            raise ErroDonos(502, "sem leitura")
        lista = [{"id": str(p["id"]), "nome": str(p["nome"])} for p in json.loads(resp.decode("utf-8")) if p.get("id") and p.get("nome")]
    except (ErroDonos, ValueError, KeyError, TypeError):
        _PESSOAS.update(em=t, prazo=PESSOAS_FALHA_S)
        return list(_PESSOAS["lista"])
    _PESSOAS.update(em=t, lista=lista, prazo=PESSOAS_VALE_S)
    return list(lista)


def _atualizar_copia(http, cfg, pasta) -> bool:
    """Baixa a tabela depois da gravação e a põe em vigor + na cópia local. Falhou = deixa a cópia como está (o trabalhador a
    atualiza no próximo tick): a cópia nunca recebe uma linha que a nuvem não confirmou."""
    try:
        st, resp = _pedir(http, cfg, "GET", f"/rest/v1/donos?select={COLUNAS}&limit=5000", max_resposta=2 * 1024 * 1024)
        if st != 200:
            return False
        linhas = json.loads(resp.decode("utf-8"))
        if not isinstance(linhas, list):
            return False
        pessoas.usar_donos(linhas)
        donos.gravar_copia(Path(pasta), linhas, donos.agora_iso(), "")
        return True
    except (ErroDonos, ValueError, OSError):
        return False


def gravar_troca(pasta, reg, projetos, etapa, dono, quem, prazo_dias, responsavel, *, raiz=None, cfg=None) -> dict:
    """Valida e grava a troca de dono na nuvem (todas as linhas num pedido). `{ok, gravadas, copia}`."""
    linhas = validar_troca(reg, projetos, etapa, dono, quem, prazo_dias, responsavel)
    http, cfg = _abrir(raiz, cfg)
    try:
        por = _id_da_pessoa(http, cfg, responsavel)
        corpo = [{**l, "atualizado_por": por} for l in linhas]
        st, resp = _pedir(http, cfg, "POST", "/rest/v1/donos?on_conflict=projeto,etapa", corpo,
                          prefer="resolution=merge-duplicates,return=representation")
        if st not in (200, 201):
            raise _recusa(st, resp, cfg)
        try:
            gravadas = len(json.loads(resp.decode("utf-8")))
        except ValueError:
            gravadas = 0
        if gravadas != len(linhas):
            raise ErroDonos(502, "A nuvem não confirmou todas as linhas da troca. Confira o mapa e tente de novo.")
        return {"ok": True, "gravadas": gravadas, "copia": _atualizar_copia(http, cfg, pasta)}
    finally:
        http.fechar()


def voltar_ao_padrao(pasta, reg, projetos, etapa, *, raiz=None, cfg=None) -> dict:
    """«Voltar ao padrão»: apaga a linha da etapa nos projetos (quem não tinha linha é ignorado). `{ok, copia}`."""
    alvo = validar_volta(reg, projetos, etapa)
    http, cfg = _abrir(raiz, cfg)
    try:
        lista = quote(",".join('"' + p.replace('"', "") + '"' for p in alvo), safe='",')
        st, resp = _pedir(http, cfg, "DELETE", "/rest/v1/donos?etapa=eq." + quote(etapa, safe="") + "&projeto=in.(" + lista + ")")
        if st not in (200, 204):
            raise _recusa(st, resp, cfg)
        return {"ok": True, "copia": _atualizar_copia(http, cfg, pasta)}
    finally:
        http.fechar()
