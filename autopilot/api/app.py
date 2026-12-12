# -*- coding: utf-8 -*-
"""app.py — Épico 03 · 03.1/03.2/03.5/03.6/03.7. A API do autopilot (FastAPI, porta 5296, decisão de projeto).

Regras (do épico):
  * Um leitor, um escritor: a API LÊ o SQLite e os arquivos que o daemon escreve (`daemon.json`, `links.json`,
    `eventos-*.jsonl`); nunca sonda as fontes por conta própria.
  * Botão = o MESMO `acoes.executar` do terminal (FR19: tela e terminal não discordam). O `depois` de um botão
    vira pedido que o daemon dispara no próximo ciclo com vaga — igual ao `python -m autopilot acao`.
    (O plano previa o botão inteiro como pedido do daemon; o 02.6 já entregou o caminho do terminal, e duas
    implementações do mesmo botão viram, numa semana, a que discorda da outra.)
  * Nenhuma rota recebe comando (FR17): o nome do botão é conferido contra o registro; cada campo tem regex.
  * Senha (NFR3): `SYNKRA_TOKEN` no `.env` do hub; escrita só com o cabeçalho
    `X-Synkra-Token`; leitura também pelo cookie HttpOnly SameSite=Strict (o `EventSource` não manda cabeçalho);
    sem token, o bind é 127.0.0.1 (só esta máquina). POST/PUT de outra página (Origin ≠ Host) = 403 (CSRF).
  * Nenhuma resposta leva URL da planilha, sheet ID, token ou caminho de credencial: os links saem como NOME e o
    navegador é mandado pelo `/autopilot/abrir/…` (302); texto de log passa pelo `limpar_texto`.
"""
from __future__ import annotations

import asyncio
import json
import os
import secrets
import time
from pathlib import Path
from typing import Optional
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse, RedirectResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict

from .. import acoes, donos, donos_nuvem, eventos, respostas, validacao
from ..daemon import PASTA_ESTADO, escrever_controle, ler_controle  # noqa: F401
# 08.2: os montadores e ajudantes moraram aqui até o 08.1; agora vivem em `respostas.py` (a API e o trabalhador da
# nuvem chamam os mesmos). Os nomes seguem importáveis daqui.
from ..respostas import (EXT_VISIVEL, MAX_ARQUIVO, PERIGOSOS, PESADOS, PORTAS_NA_REDE, RAIZ_HUB, ROTULOS_LINK,  # noqa: F401
                         Contexto, RespostaErro, _LOOPBACK, _anotar, _antigo_e_deste, _arquivo_local, _arquivos,  # noqa: F401
                         _ator_efetivo, _custo, _daemon_info, _eh_local, _job_publico, _jobs_casados,  # noqa: F401
                         _ler_bloqueios, _ler_links, _pasta_producao, _sem_privado, _so_no_pc,  # noqa: F401
                         contagens, ler_env, limpar_texto)

PORTA = 5296
VERSAO = "03.1"
COOKIE = "synkra_token"
CABECALHO = "X-Synkra-Token"
#: respondem sem senha com o token ligado (a tela precisa saber que há senha) — e não mostram caminho nenhum
ABERTAS = frozenset({"/autopilot/health", "/autopilot/token"})
UM_ANO_S = 365 * 24 * 3600

# ── validação dos campos dos botões (§4.4): 08.3 moveu para `validacao.py` (a API e o trabalhador da nuvem usam a mesma) ──
from ..validacao import (DECISAO_FALA_MIN, FALA_MAX, RE_ITEM, RE_POLITICA, RE_PROJETO, RE_URL,  # noqa: E402,F401
                         humanizar, motivo_da_saida as _motivo_da_saida)


# ── .env do hub ───────────────────────────────────────────────────────────────────────────────────────
def token_do_env(raiz: Path = RAIZ_HUB) -> str:
    return (os.environ.get("SYNKRA_TOKEN") or ler_env(raiz / ".env").get("SYNKRA_TOKEN") or "").strip()


def _confere(recebido: str, exigido: str) -> bool:
    return bool(recebido) and secrets.compare_digest(recebido.encode("utf-8", "replace"),
                                                     exigido.encode("utf-8", "replace"))


def _erro(msg: str, status: int = 400, acao: str = "") -> JSONResponse:
    return JSONResponse(status_code=status, content={"erro": str(msg), "acao": acao})


#: sem senha a API só atende esta máquina — e o NOME pedido também tem de ser desta máquina (06.4): uma página
#: de fora que aponta o próprio domínio para 127.0.0.1 (DNS rebinding) chega pelo IP certo com Host e Origin
#: dela, iguais entre si — o `_origem_ok` sozinho não pegava
HOSTS_LOCAIS = frozenset({"127.0.0.1", "localhost", "::1"})


def _host_local(host: str) -> bool:
    h = (host or "").strip().lower()
    if h.startswith("["):
        h = h[1:h.find("]")] if "]" in h else h[1:]
    elif h.count(":") == 1:
        h = h.split(":", 1)[0]
    return h in HOSTS_LOCAIS


def _origem_ok(origem: str, host: str) -> bool:
    try:
        return bool(host) and urlsplit(origem).netloc.lower() == host.lower()
    except ValueError:
        return False


class AcaoCorpo(BaseModel):
    model_config = ConfigDict(extra="forbid")
    projeto: str
    item: str
    fala: Optional[str] = None
    titulo: Optional[str] = None
    politica: Optional[str] = None
    url: Optional[str] = None
    escopo: Optional[str] = None
    n: Optional[int] = None


class ConfigCorpo(BaseModel):
    model_config = ConfigDict(extra="forbid")
    modos: Optional[dict[str, str]] = None
    tick_segundos: Optional[int] = None
    pausado: Optional[bool] = None


class DonoCorpo(BaseModel):
    """Épico 09 · 09.2: a troca de dono (uma linha por projeto da lista, a mesma etapa)."""
    model_config = ConfigDict(extra="forbid")
    projetos: list[str]
    etapa: str
    dono: str
    quem: Optional[str] = None
    prazo_dias: Optional[int] = None
    responsavel: str


class PadraoCorpo(BaseModel):
    model_config = ConfigDict(extra="forbid")
    projetos: list[str]
    etapa: str


# ── link para quem pediu ──────────────────────────────────────────────────────────────────────────────
def _link_para_quem_pediu(url: str, nome: str, it, request) -> str:
    """R3-3 + 07.6: o link local (um painel local em outra porta) segue o NOME que ele usa:
    pedido por `localhost` → `localhost`, por `127.0.0.1` → `127.0.0.1` (senha/cookie do painel ficam presos à
    origem: os dois nomes são origens diferentes). Pedido do notebook/celular → o endereço do PC por onde o hub foi
    aberto (só nas portas que escutam na rede). O Vite não troca o Host ao repassar `/autopilot` (sem `changeOrigin`),
    então `request.url.hostname` é o que o NAVEGADOR usou. `painel_projeto` já abre o vídeo (`#/video/<cód>`)."""
    try:
        alvo = urlsplit(url)
    except ValueError:
        return url
    if nome == "painel_projeto" and not alvo.fragment:
        video = ((it.detalhe or {}).get("video") or (it.codigo or "").rstrip(".") or it.item).split("-S")[0]
        alvo = alvo._replace(fragment=f"/video/{video}")
    pedido = (request.url.hostname or "").lower()
    if _eh_local(url) and pedido and alvo.port is not None and (pedido in _LOOPBACK or alvo.port in PORTAS_NA_REDE):
        host = f"[{pedido}]" if ":" in pedido else pedido
        alvo = alvo._replace(netloc=f"{host}:{alvo.port}")
    return alvo.geturl()



# ── a app ─────────────────────────────────────────────────────────────────────────────────────────────
def create_app(*, token: Optional[str] = None, pasta: Path | None = None, db: Path | None = None,
               loops: Path | None = None, pendencias_arq: Path | None = None, global_yaml: Path | None = None,
               carregar_registro=None, segredos=None, executar=None, sse_max_s: float | None = None,
               sse_intervalo_s: float = 1.0) -> FastAPI:
    pasta = Path(pasta) if pasta else PASTA_ESTADO
    ctx = Contexto(pasta=pasta, db=Path(db) if db else pasta / "autopilot.db", loops=loops,
                   pendencias_arq=pendencias_arq, global_yaml=global_yaml, carregar_registro=carregar_registro,
                   segredos=segredos)
    app = FastAPI(title="Synkra Autopilot API", version=VERSAO,
                  description="O estado do autopilot (Épico 03). Só lê o SQLite do daemon; botões nomeados.")
    app.state.token = (token if token is not None else token_do_env()).strip()
    app.state.ctx = ctx
    executar = executar or acoes.executar

    @app.exception_handler(RequestValidationError)
    async def _validacao(_: Request, e: RequestValidationError):
        campos = ", ".join(".".join(str(x) for x in d.get("loc", [])[1:]) for d in e.errors())
        return _erro(f"pedido malformado ({campos}).", 422, "confira os campos")

    @app.exception_handler(HTTPException)
    async def _http(_: Request, e: HTTPException):
        return _erro(e.detail, e.status_code)

    @app.middleware("http")
    async def _senha(request: Request, call_next):
        exigido = request.app.state.token
        muda = request.method in ("POST", "PUT", "DELETE", "PATCH")
        if not exigido and not _host_local(request.headers.get("host", "")):
            return _erro("sem senha, o hub só atende pelo endereço desta máquina (localhost).", 403,
                         "abra pelo atalho, ou ligue a senha (SYNKRA_TOKEN) para usar na rede")
        origem = request.headers.get("Origin", "")
        if muda and origem and not _origem_ok(origem, request.headers.get("host", "")):
            return _erro(f"pedido vindo de outra página ({origem}) recusado.", 403, "abra o hub pelo endereço dele")
        ok = (not exigido or _confere(request.headers.get(CABECALHO, ""), exigido)
              or (request.method in ("GET", "HEAD") and _confere(request.cookies.get(COOKIE, ""), exigido)))
        request.state.autenticado = ok
        if exigido and not ok and (muda or request.url.path not in ABERTAS):
            return _erro("senha do hub ausente ou errada.", 401, "digite a senha na tela")
        return await call_next(request)

    # ── senha ──
    @app.get("/autopilot/token")
    def token_estado(request: Request) -> dict:
        return {"exigido": bool(app.state.token), "ok": bool(request.state.autenticado)}

    @app.post("/autopilot/token")
    def token_entrar(request: Request):
        r = JSONResponse({"ok": True, "exigido": bool(app.state.token)})
        if app.state.token:
            r.set_cookie(COOKIE, app.state.token, max_age=UM_ANO_S, path="/", httponly=True, samesite="strict")
        return r

    # ── saúde ──
    @app.get("/autopilot/health")
    def health(request: Request) -> dict:
        d = _daemon_info(ctx.pasta)
        base = {"ok": True, "versao": VERSAO, "token": bool(app.state.token),
                "autenticado": bool(request.state.autenticado)}
        if app.state.token and not request.state.autenticado:
            return {**base, "daemon": {k: d[k] for k in ("vivo", "ultimo_tick", "pausado")}}
        return {**base, "daemon": d}

    def _montar(fn, *args, **kw):
        """Roda um montador (`respostas.montar_*`) num `Estado` aberto só para ele. `RespostaErro` vira o mesmo
        `HTTPException` de antes (corpo e status iguais: o handler `_http` acima)."""
        est = ctx.estado()
        try:
            return fn(ctx, est, *args, **kw)
        except RespostaErro as e:
            raise HTTPException(e.status, e.detail)
        finally:
            est.fechar()

    # ── estado e inbox ──
    @app.get("/autopilot/estado")
    def estado_geral() -> dict:
        return _montar(respostas.montar_estado)

    @app.get("/autopilot/inbox")
    def inbox() -> dict:
        return _montar(respostas.montar_inbox)

    @app.get("/autopilot/projetos/{projeto}/itens")
    def itens_do_projeto(projeto: str) -> dict:
        return _montar(respostas.montar_itens_do_projeto, projeto)

    # ── mapa do loop (Épico 04) ──
    @app.get("/autopilot/projetos/{projeto}/loop")
    def loop_do_projeto(projeto: str) -> dict:
        """O grafo já posicionado (nós, arestas, ramos, fichas) — o front só desenha (04.1)."""
        return _montar(respostas.montar_loop, projeto)

    @app.get("/autopilot/mapa")
    def mapa_global() -> dict:
        """Um grafo por projeto de topo (a comunidade de um canal já vem como ramo do canal) + contagens (04.4)."""
        return _montar(respostas.montar_mapa)

    def _achar(est, projeto: str, item_id: str):
        try:
            return respostas.achar_item(ctx, est, projeto, item_id)
        except RespostaErro as e:
            raise HTTPException(e.status, e.detail)

    @app.get("/autopilot/itens/{projeto}/{item_id}")
    def item_detalhe(projeto: str, item_id: str) -> dict:
        return _montar(respostas.montar_item, projeto, item_id)

    @app.get("/autopilot/itens/{projeto}/{item_id}/arquivo/{nome}")
    def item_arquivo(projeto: str, item_id: str, nome: str):
        arq = _montar(respostas.achar_arquivo, projeto, item_id, nome)
        try:
            texto = respostas.ler_arquivo(ctx, arq)
        except RespostaErro as e:
            raise HTTPException(e.status, e.detail)
        return PlainTextResponse(texto, media_type="text/markdown; charset=utf-8")

    @app.get("/autopilot/abrir/{projeto}/{item_id}/{nome}")
    def abrir(projeto: str, item_id: str, nome: str, request: Request):
        est = ctx.estado()
        try:
            reg, lp, it = _achar(est, projeto, item_id)
        finally:
            est.fechar()
        url = respostas.url_do_link(ctx, reg, lp, it, nome)
        if not (isinstance(url, str) and url.startswith(("https://", "http://"))):
            raise HTTPException(404, f"«{ROTULOS_LINK.get(nome, nome)}» não tem link para abrir (é um arquivo do PC "
                                     f"ou a célula da planilha não tem hiperlink) — veja na página do item")
        return RedirectResponse(_link_para_quem_pediu(url, nome, it, request), status_code=302)

    @app.get("/autopilot/itens/{projeto}/{item_id}/log/{job_id}")
    def item_log(projeto: str, item_id: str, job_id: int, desde: int = 0, max_bytes: int = 64_000) -> dict:
        est = ctx.estado()
        try:
            _, _, it = _achar(est, projeto, item_id)
            linha = (it.detalhe or {}).get("linha")
            job = next((j for j in _jobs_casados(est, projeto, it, limite=400) if j["id"] == job_id), None)
        finally:
            est.fechar()
        if job is None:
            raise HTTPException(404, f"o job {job_id} não é deste item")
        vivo = job.get("fim") is None and job.get("tipo") in ("ia", "codigo")
        lp_ = job.get("log_path")
        if not lp_:
            tail = limpar_texto(job.get("tail") or "", ctx.segredos())
            return {"texto": tail, "proximo": 0, "tamanho": 0, "vivo": vivo, "so_tail": True}
        p = Path(lp_)
        try:
            tam = p.stat().st_size
        except OSError:
            raise HTTPException(404, "o arquivo de log sumiu (estado/logs)")
        max_bytes = max(1_000, min(max_bytes, 512_000))
        ini = max(0, tam - max_bytes) if desde <= 0 else min(desde, tam)
        with open(p, "rb") as f:
            f.seek(ini)
            bruto = f.read(max_bytes)
        return {"texto": limpar_texto(bruto.decode("utf-8", errors="replace"), ctx.segredos()),
                "proximo": ini + len(bruto), "tamanho": tam, "vivo": vivo, "cortado": ini > 0 and desde <= 0}

    # ── SSE ──
    @app.get("/autopilot/eventos")
    async def sse(request: Request):
        leitor = eventos.Leitor(ctx.pasta, do_fim=True)
        limite = sse_max_s

        async def fluxo():
            t0 = time.monotonic()
            ultimo_ping = t0
            yield "retry: 3000\n\n"
            while True:
                if await request.is_disconnected():
                    break
                for ev in leitor.novos():
                    yield f"event: {ev.get('tipo', 'mensagem')}\ndata: {json.dumps(ev, ensure_ascii=False)}\n\n"
                agora_m = time.monotonic()
                if agora_m - ultimo_ping >= 15:
                    ultimo_ping = agora_m
                    yield ": ping\n\n"
                if limite is not None and agora_m - t0 >= limite:
                    break
                await asyncio.sleep(sse_intervalo_s)

        return StreamingResponse(fluxo(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    # ── botões ──
    _botoes = respostas.botoes_do_registro

    @app.get("/autopilot/botoes")
    def botoes() -> dict:
        """Os botões do registro com os campos que a tela pede (`campos` sem valor padrão) — a tela não tem cópia."""
        return respostas.montar_botoes(ctx)

    @app.post("/autopilot/acoes/{nome}")
    def acao(nome: str, corpo: AcaoCorpo):
        reg = ctx.reg()
        try:                                       # a MESMA validação do trabalhador da nuvem (`validacao.validar_acao`)
            campos = validacao.validar_acao(reg, nome, corpo.projeto, corpo.item, fala=corpo.fala, titulo=corpo.titulo,
                                            politica=corpo.politica, url=corpo.url, escopo=corpo.escopo, n=corpo.n)
        except RespostaErro as e:
            raise HTTPException(e.status, e.detail)
        with ctx.trava_do_item(corpo.projeto, corpo.item):     # R1-4: uma trava por ITEM, não a API inteira
            est = ctx.estado()
            try:
                # o 2º toque (CLI ou tela) é decidido UMA vez, no `acoes.executar` (R1-4: a linha do botão nasce antes do
                # comando; `Feito.duplicado` = nada rodou de novo)
                try:
                    feito = executar(reg, est, nome, corpo.projeto, corpo.item, campos, escopo=corpo.escopo)
                except acoes.AcaoRecusada as exc:
                    tecnico = limpar_texto(str(exc), ctx.segredos())
                    return JSONResponse(status_code=409, content={"erro": humanizar(tecnico), "tecnico": tecnico,
                                                                  "acao": ""})
                jid = getattr(feito, "job_id", None) or next(
                    (j["id"] for j in est.jobs_do_item(corpo.projeto, corpo.item, limite=5)
                     if j["acao"] == nome and j.get("tipo") == "botao"), None)
            finally:
                est.fechar()
        eventos.emitir(ctx.pasta, "acao_pedida", projeto=corpo.projeto, item=corpo.item, acao=nome, ok=feito.ok,
                       pedido_id=jid, depois=feito.pedido_id)
        seg = ctx.segredos()
        corpo_resp = {"ok": feito.ok, "duplicado": bool(getattr(feito, "duplicado", False)), "pedido_id": jid,
                      "depois_pedido": feito.pedido_id,
                      "mensagem": limpar_texto(feito.mensagem, seg), "linhas": [limpar_texto(x, seg) for x in feito.linhas],
                      "saida": limpar_texto("\n".join((feito.saida or "").strip().splitlines()[-20:]), seg)}
        if not feito.ok:
            # R3-8: o motivo da recusa (a linha da saída do comando, o `detail` da resposta) vai na frente, não só o rc
            motivo = limpar_texto(_motivo_da_saida(feito.saida), seg)
            erro = ("O comando recusou o pedido — nada foi pedido ao autopilot"
                    + (f". Motivo: {motivo}" if motivo else "."))
            return JSONResponse(status_code=409, content={**corpo_resp, "erro": erro, "motivo": motivo or None,
                                                          "tecnico": corpo_resp["mensagem"]})
        return corpo_resp

    # ── agentes ──
    @app.get("/autopilot/agentes")
    def agentes(projeto: Optional[str] = None) -> dict:
        return _montar(respostas.montar_agentes, projeto)

    # ── pendências (só leitura) ──
    @app.get("/autopilot/pendencias")
    def pend() -> dict:
        return respostas.montar_pendencias(ctx)


    # ── a troca de dono por etapa (épico 09 · 09.2) ──
    @app.get("/autopilot/donos")
    def donos_ler() -> dict:
        """A cópia local da tabela `donos` (a que o trabalhador da nuvem baixou, com a hora) e quem é quem em `pessoas`.
        `quando = null` = nunca houve cópia: a tela não sobrepõe nada (vale o que o mapa do PC já traz)."""
        donos.sincronizar_do_disco(ctx.pasta)
        c = donos.ler_copia(ctx.pasta)
        return {"linhas": c.linhas, "quando": c.quando, "aviso": c.aviso, "pessoas": donos_nuvem.pessoas_da_nuvem()}

    @app.put("/autopilot/donos")
    def donos_trocar(corpo: DonoCorpo) -> dict:
        """Troca o dono de uma etapa NA NUVEM (o hub local não tem login: grava o PC, com a chave de serviço)."""
        try:
            return donos_nuvem.gravar_troca(ctx.pasta, ctx.reg(), corpo.projetos, corpo.etapa, corpo.dono, corpo.quem,
                                            corpo.prazo_dias, corpo.responsavel)
        except donos_nuvem.ErroDonos as e:
            raise HTTPException(e.status, e.mensagem)

    @app.post("/autopilot/donos/padrao")
    def donos_padrao(corpo: PadraoCorpo) -> dict:
        """«Voltar ao padrão»: apaga a troca da etapa na nuvem."""
        try:
            return donos_nuvem.voltar_ao_padrao(ctx.pasta, ctx.reg(), corpo.projetos, corpo.etapa)
        except donos_nuvem.ErroDonos as e:
            raise HTTPException(e.status, e.mensagem)

    # ── configuração ──
    @app.get("/autopilot/config")
    def config_ler() -> dict:
        return respostas.montar_config(ctx, bool(app.state.token))

    @app.put("/autopilot/config")
    def config_escrever(corpo: ConfigCorpo) -> dict:
        try:                                       # a MESMA função e regras do comando online (`validacao.aplicar_config`)
            mudou = validacao.aplicar_config(ctx, modos=corpo.modos, tick_segundos=corpo.tick_segundos,
                                             pausado=corpo.pausado, por="tela (ajustes)")
        except RespostaErro as e:
            raise HTTPException(e.status, e.detail)
        return {**config_ler(), "mudou": mudou}

    return app


def rodar(*, host: str | None = None, porta: int = PORTA) -> int:
    import uvicorn
    token = token_do_env()
    host = host or ("0.0.0.0" if token else "127.0.0.1")
    uvicorn.run(create_app(token=token), host=host, port=porta, log_level="warning")
    return 0
