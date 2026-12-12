# -*- coding: utf-8 -*-
"""senha.py — `python -m autopilot senha <pessoa>`: define uma senha nova para uma pessoa do site, pelo PC.

Existe porque o e-mail de «esqueci a senha» do Supabase grátis só entrega para membros do time (a Sam não tem e-mail
que receba). É o `npm run user:password`: a chave de serviço (`SUPABASE_SERVICE_ROLE_KEY`,
do `.env` do hub) chama a API de administração do Auth e troca a senha da conta.

  1. lê `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` do `.env` do hub (o mesmo leitor do envio para a nuvem);
  2. procura a pessoa na tabela `pessoas` (pelo primeiro nome, sem acento nem caixa); desconhecida = recusa ANTES de pedir senha;
  3. pede a senha duas vezes SEM mostrar na tela (`getpass`), mínimo de 8 caracteres, as duas iguais;
  4. `PUT /auth/v1/admin/users/<id>` com a senha nova. A conta é a da tabela (o `id` de `pessoas` é o da conta).

A chave e a senha nunca vão para a tela, para log nem para mensagem de erro (toda saída passa por `segredo.redigir` com os
dois valores). Não segue redirecionamento (a chave iria junto) e fala IPv4, como o resto da nuvem.
"""
from __future__ import annotations

import getpass
import http.client
import json
import ssl
import sys
from pathlib import Path
from urllib.parse import quote, urlsplit

from . import nuvem, pessoas, segredo

MIN_CARACTERES = 8
MAX_CARACTERES = 72           # o Auth do Supabase corta em 72 bytes (bcrypt): mais que isso não ia valer inteiro
PRAZO_S = 20.0


class ErroSenha(Exception):
    """Algo a dizer em português simples; a mensagem JÁ vem sem chave nem senha."""


def _conexao(cfg: nuvem.Config):
    u = urlsplit(cfg.url)
    https = u.scheme == "https"
    porta = u.port or (443 if https else 80)
    if https:
        return nuvem._Conexao(u.hostname, porta, timeout=PRAZO_S, context=ssl.create_default_context())
    return nuvem._ConexaoHttp(u.hostname, porta, timeout=PRAZO_S)


def _pedir(cfg: nuvem.Config, metodo: str, caminho: str, corpo: dict | None, ocultar: tuple) -> tuple:
    """`(status, dados)`. Nunca segue redirecionamento; erro de rede vira `ErroSenha` sem a chave."""
    k = cfg.chave.valor()
    cab = {"apikey": k, "Accept": "application/json", "User-Agent": "synkra-hub-senha"}
    if cfg.jwt_legado:                         # a chave nova `sb_secret_…` NÃO é JWT: só o `apikey`
        cab["Authorization"] = f"Bearer {k}"
    dados = None
    if corpo is not None:
        dados = json.dumps(corpo).encode("utf-8")
        cab["Content-Type"] = "application/json"
    conn = _conexao(cfg)
    try:
        conn.request(metodo, caminho, body=dados, headers=cab)
        r = conn.getresponse()
        bruto = r.read(256 * 1024)
        status = r.status
    except (OSError, http.client.HTTPException, ssl.SSLError) as exc:
        raise ErroSenha(segredo.redigir(f"não consegui falar com o Supabase ({type(exc).__name__}: {exc})",
                                        [k, *ocultar])[:300]) from None
    finally:
        conn.close()
    if 300 <= status < 400:
        raise ErroSenha("o servidor respondeu com redirecionamento; não sigo (a chave iria junto)")
    try:
        return status, json.loads(bruto.decode("utf-8")) if bruto else None
    except ValueError:
        return status, None


def _primeiro_nome(nome) -> str:
    partes = str(nome or "").split()
    return pessoas.normalizar(partes[0]) if partes else ""


def achar_pessoa(linhas: list, pedido: str) -> dict:
    """A linha de `pessoas` do pedido (`person_b`, `Alex`, `person_a`…). Pelo primeiro nome ou pela chave de `autopilot/pessoas.py`.
    Desconhecida (ou ambígua) = `ErroSenha` dizendo quem existe."""
    alvo = pessoas.normalizar(pedido)
    if alvo in pessoas.PESSOAS:                # a chave («person_b») e o nome («Sam») dão no mesmo
        alvo = _primeiro_nome(pessoas.PESSOAS[alvo]["nome"])
    achadas = [l for l in linhas if isinstance(l, dict) and l.get("id") and alvo
               and alvo in (_primeiro_nome(l.get("nome")), pessoas.normalizar(l.get("nome")))]
    if len(achadas) == 1:
        return achadas[0]
    nomes = ", ".join(sorted(str(l.get("nome")) for l in linhas if isinstance(l, dict) and l.get("nome"))) or "ninguém"
    if achadas:
        raise ErroSenha(f"«{pedido}» serve para mais de uma pessoa da tabela `pessoas`; escreva o nome completo ({nomes})")
    raise ErroSenha(f"não conheço «{pedido}» na tabela `pessoas` (as pessoas são: {nomes}). Nada foi alterado")


def _validar(senha: str, repetida: str) -> None:
    if len(senha) < MIN_CARACTERES:
        raise ErroSenha(f"a senha precisa ter pelo menos {MIN_CARACTERES} caracteres")
    if len(senha.encode("utf-8")) > MAX_CARACTERES:
        raise ErroSenha(f"a senha pode ter no máximo {MAX_CARACTERES} bytes (o Supabase corta o resto)")
    if senha != repetida:
        raise ErroSenha("as duas senhas não são iguais")


def trocar(pessoa: str, *, cfg: nuvem.Config, pedir_senha=getpass.getpass) -> str:
    """Troca a senha de `pessoa` e devolve a frase para mostrar. Levanta `ErroSenha`."""
    k = cfg.chave.valor()
    status, linhas = _pedir(cfg, "GET", "/rest/v1/pessoas?select=id,nome&order=nome", None, ())
    if status != 200 or not isinstance(linhas, list):
        raise ErroSenha(f"não consegui ler a tabela `pessoas` (HTTP {status}); confira a chave no .env do hub")
    achada = achar_pessoa(linhas, pessoa)
    nome = str(achada.get("nome") or pessoa)
    senha = pedir_senha(f"Nova senha para {nome} (não aparece na tela): ")
    repetida = pedir_senha("Repita a senha: ")
    ocultar = (senha, repetida, k)
    try:
        _validar(senha, repetida)
        status, resp = _pedir(cfg, "PUT", f"/auth/v1/admin/users/{quote(str(achada['id']), safe='')}",
                              {"password": senha}, ocultar)
    finally:
        del repetida
    if status != 200:
        motivo = ""
        if isinstance(resp, dict):
            motivo = str(resp.get("msg") or resp.get("message") or resp.get("error_description") or resp.get("error") or "")
        raise ErroSenha(segredo.redigir(f"o Supabase recusou a troca (HTTP {status})" + (f": {motivo}" if motivo else ""),
                                        list(ocultar))[:300])
    return f"Senha de {nome} alterada. Passe para a pessoa; ela entra no site com o e-mail dela e a senha nova."


def principal(pessoa: str, *, raiz: Path | None = None, ambiente=None, permitir_http: bool = False,
              pedir_senha=getpass.getpass, saida=print, erro=None) -> int:
    """O comando. 0 = trocou · 1 = recusado/erro · 2 = sem as chaves no `.env`."""
    erro = erro or (lambda t: print(t, file=sys.stderr))
    kw = {"raiz": raiz} if raiz is not None else {}
    cfg, motivo = nuvem.carregar_config(ambiente=ambiente, permitir_http=permitir_http, **kw)
    if cfg is None:
        erro(f"🔴 {motivo}")
        return 2
    try:
        saida(trocar(pessoa, cfg=cfg, pedir_senha=pedir_senha))
    except ErroSenha as exc:
        erro(f"🔴 {exc}")
        return 1
    except (EOFError, KeyboardInterrupt):
        erro("🔴 cancelado; nada foi alterado")
        return 1
    return 0
