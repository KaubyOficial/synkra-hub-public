# -*- coding: utf-8 -*-
"""segredo.py — Épico 06 · 06.4. Um lugar só para tirar segredo de texto (NFR3).

Quem usa: o runner (o log do job, no fim, e o `tail` que vai para o SQLite), o log do daemon, os eventos
(`eventos-*.jsonl`) e as respostas da API (`limpar_texto`). Antes do 06.4 cada um tinha o seu pedaço (a API
tirava a URL da planilha e caminho de credencial; o log em disco ficava cru).

Duas camadas:
  * PADRÕES — o que tem cara de segredo em qualquer texto: `ALGO_TOKEN=…`, `API_KEY: …`, `Bearer …`,
    cabeçalho `X-…-Token: …`, chave `sk-…` (OpenAI/Anthropic), chave `AIza…` (Google), URL da planilha,
    caminho de arquivo de credencial.
  * VALORES conhecidos — os valores de verdade das senhas e chaves dos `.env` do hub e os sheet IDs. Um valor que aparece solto (sem o nome antes) também sai.

08.2 (nuvem): o que sobe para o Supabase passa por aqui, e em 30/11 o padrão de nomes NÃO incluía
`SERVICE_ROLE_KEY` — a chave do banco da nuvem (`SUPABASE_SERVICE_ROLE_KEY`) passava
inteira. Agora o nome (com qualquer prefixo), a forma JSON (`"NOME": "valor"`), a chave nova `sb_secret_…` e o JWT
legado `eyJ…` de 3 segmentos saem do texto; e `redigir_estrutura` limpa UM POR UM os textos de um dado aninhado (nunca
o JSON serializado: lá o escape de barra invertida e aspas esconde um valor da substituição).
"""
from __future__ import annotations

import os
import re
from pathlib import Path

OCULTO = "‹oculto›"

#: nome de variável que guarda segredo (o valor sai); `_PATH`/`_FILE`/`_DIR` são caminhos, não segredo
_NOME_SEGREDO = (r"[A-Za-z0-9_]*(?:TOKEN|API_KEY|APIKEY|SECRET|SENHA|PASSWORD|PASSWD|SPREADSHEET_ID"
                 r"|SERVICE_ROLE_KEY|SERVICE_ROLE|SERVICE_KEY|PRIVATE_KEY)"
                 r"(?![A-Za-z0-9_]*(?:_PATH|_FILE|_DIR))[A-Za-z0-9_]*")
#: aspas opcionais (e escapadas, quando o texto é um JSON dentro de outro): `NOME=v`, `NOME: v`, `"NOME": "v"`, `'NOME': 'v'`
_Q = r"(?:\\*[\"'])?"
_ATRIBUICAO_RE = re.compile(rf"\b({_NOME_SEGREDO})({_Q})(\s*[=:]\s*)({_Q})[^\s\"',;\\]+({_Q})", re.I)
#: `Bearer` + token; `Basic` + base64 (com dígito ou `=+/`: "Basic knowledge" é texto, não credencial)
_BEARER_RE = re.compile(r"\b(Bearer)\s+[A-Za-z0-9._~+/=\-]{8,}|\b(Basic)\s+(?=[A-Za-z0-9+/]*[0-9=+/])[A-Za-z0-9+/]{8,}={0,2}",
                        re.I)
_CABECALHO_RE = re.compile(r"\b(X-[A-Za-z0-9-]*(?:Token|Key|Senha))(\s*:\s*)[^\s\"',;]+", re.I)
#: `sb_secret_…` = a chave secreta nova do Supabase (NÃO é JWT); `eyJ…` com 3 segmentos = o JWT legado (service_role/anon)
_CHAVES_RE = re.compile(r"\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_\-]{20,}|AIza[0-9A-Za-z_\-]{30,}|sb_secret_[A-Za-z0-9_\-]{10,}"
                        r"|eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,})")
_SHEET_URL_RE = re.compile(r"https://docs\.google\.com/spreadsheets/d/[A-Za-z0-9_\-]+[^\s\"'<>)]*")
_CREDENCIAL_RE = re.compile(r"[A-Za-z]:[\\/][^\s\"'<>|]*?(?:credenciais|credentials|client_secret|token)[^\s\"'<>|]*"
                            r"\.(?:json|pickle|txt)", re.I)

#: chaves de `.env` cujo VALOR é segredo (o valor some do texto mesmo sem o nome na frente)
_CHAVE_ENV_RE = re.compile(rf"^{_NOME_SEGREDO}$", re.I)
VALOR_MIN = 8


def _ordenar(valores) -> tuple:
    return tuple(sorted({v for v in valores if v and len(v) >= VALOR_MIN}, key=len, reverse=True))


def _redigir(texto: str, valores: tuple) -> str:
    """`redigir` com os valores JÁ ordenados (do maior para o menor) e filtrados — `redigir_estrutura` chama isto
    por texto sem reordenar a lista toda vez."""
    s = _SHEET_URL_RE.sub("‹planilha›", texto)
    for v in valores:
        s = s.replace(v, OCULTO)

    def _atrib(m):
        # forma JSON/dict (`"NOME": "valor"`): mantém as aspas, o resultado segue sendo JSON válido
        if m[2]:
            if not m[4]:                      # `"output_tokens": 812` — número, não é o segredo
                return m[0]
            return f"{m[1]}{m[2]}{m[3]}{m[4]}{OCULTO}{m[5]}"
        return f"{m[1]}{m[3]}{OCULTO}" + (m[5] if not m[4] else "")
    s = _ATRIBUICAO_RE.sub(_atrib, s)
    s = _BEARER_RE.sub(lambda m: f"{m[1] or m[2]} {OCULTO}", s)
    s = _CABECALHO_RE.sub(lambda m: f"{m[1]}{m[2]}{OCULTO}", s)
    s = _CHAVES_RE.sub(OCULTO, s)
    return _CREDENCIAL_RE.sub("‹credencial›", s)


def redigir(texto: str, valores=()) -> str:
    """O texto sem segredo. `valores` = segredos conhecidos (senhas dos `.env`, sheet IDs), trocados onde
    aparecerem. Idempotente: redigir duas vezes dá o mesmo texto."""
    if not texto:
        return texto
    return _redigir(texto, _ordenar(valores))


def redigir_estrutura(obj, valores=()):
    """Cópia de `obj` (dict/list/str aninhados) sem segredo, redigida TEXTO A TEXTO — nunca sobre o JSON serializado
    (lá o escape de barra invertida e aspas pode esconder um valor conhecido, e uma troca pode quebrar o JSON). Vale também para as
    CHAVES dos dicts; e o valor de uma chave com nome de segredo (`SERVICE_ROLE_KEY`, `senha`, …) sai inteiro. A
    entrada não é alterada; números, booleanos e None passam. Idempotente."""
    vals = _ordenar(valores)

    def _r(x):
        if isinstance(x, str):
            return _redigir(x, vals) if x else x
        if isinstance(x, dict):
            out = {}
            for k, v in x.items():
                nk = _redigir(k, vals) if isinstance(k, str) and k else k
                if isinstance(k, str) and isinstance(v, str) and v and _CHAVE_ENV_RE.match(k):
                    nv = OCULTO
                else:
                    nv = _r(v)
                while nk in out:                      # duas chaves viraram o mesmo texto: nenhuma se perde
                    nk = f"{nk}#"
                out[nk] = nv
            return out
        if isinstance(x, (list, tuple)):
            return [_r(i) for i in x]
        return x

    return _r(obj)


def _valores_env(arq: Path) -> list:
    out = []
    try:
        linhas = arq.read_bytes().decode("utf-8", errors="replace").splitlines()
    except OSError:
        return out
    for ln in linhas:
        s = ln.strip()
        if s.startswith("export "):
            s = s[7:].lstrip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if _CHAVE_ENV_RE.match(k) and len(v) >= VALOR_MIN:
            out.append(v)
    return out


#: `.env` que o autopilot conhece, relativo à raiz do hub (a mesma lista de `valores_conhecidos`)
_ENVS_CONHECIDOS = (".env",)


def valores_conhecidos(workspace: Path | str | None = None) -> list:
    """Os segredos de verdade desta máquina: ambiente do processo + os `.env` dos projetos que o autopilot
    toca. Lido uma vez por processo (quem chama guarda)."""
    out = [v for k, v in os.environ.items() if _CHAVE_ENV_RE.match(k) and len(v or "") >= VALOR_MIN]
    raiz = Path(workspace) if workspace else Path(__file__).resolve().parent.parent
    for rel in _ENVS_CONHECIDOS:
        out += _valores_env(raiz / rel)
    return sorted(set(out))


#: o nome da variável que guarda o ID DE UMA PLANILHA (não uma credencial); junto de outra palavra de segredo
#: (`..._SPREADSHEET_ID_TOKEN`) o valor conta como credencial
_NOME_DE_PLANILHA_RE = re.compile(r"SPREADSHEET_ID", re.I)
_OUTRA_PALAVRA_DE_SEGREDO_RE = re.compile(r"TOKEN|API_KEY|APIKEY|SECRET|SENHA|PASSWORD|PASSWD|SERVICE_ROLE|SERVICE_KEY|PRIVATE_KEY",
                                          re.I)


def _pares_env(arq: Path) -> list:
    out = []
    try:
        linhas = arq.read_bytes().decode("utf-8", errors="replace").splitlines()
    except OSError:
        return out
    for ln in linhas:
        s = ln.strip()
        if s.startswith("export "):
            s = s[7:].lstrip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if _CHAVE_ENV_RE.match(k) and len(v) >= VALOR_MIN:
            out.append((k, v))
    return out


def valores_por_origem(workspace: Path | str | None = None, ambiente=None) -> tuple:
    """`(ids_de_planilha, credenciais)` — os MESMOS valores que `valores_conhecidos` acha, separados pelo NOME da variável de
    onde vieram: `SPREADSHEET_ID` (sozinho) = id de planilha; qualquer outra palavra de segredo (API_KEY, TOKEN, SENHA…, até junto
    de SPREADSHEET_ID) = credencial. Um valor que aparece nas duas listas é credencial para quem decide. Não muda o que
    `redigir` faz: serve só para o filtro de links saber DE ONDE o valor protegido veio. `ambiente` (padrão: o do processo) existe
    para os testes nunca tocarem no ambiente real."""
    amb = os.environ if ambiente is None else ambiente
    pares = [(k, v) for k, v in amb.items() if _CHAVE_ENV_RE.match(k) and len(v or "") >= VALOR_MIN]
    raiz = Path(workspace) if workspace else Path(__file__).resolve().parent.parent
    for rel in _ENVS_CONHECIDOS:
        pares += _pares_env(raiz / rel)
    planilhas, credenciais = set(), set()
    for k, v in pares:
        e_planilha = bool(_NOME_DE_PLANILHA_RE.search(k)) and not _OUTRA_PALAVRA_DE_SEGREDO_RE.search(_NOME_DE_PLANILHA_RE.sub("", k))
        (planilhas if e_planilha else credenciais).add(v)
    return frozenset(planilhas), frozenset(credenciais)


_ORIGEM: tuple | None = None


def valores_por_origem_do_processo() -> tuple:
    """`valores_por_origem()` lido uma vez por processo (nunca levanta)."""
    global _ORIGEM
    if _ORIGEM is None:
        try:
            _ORIGEM = valores_por_origem()
        except Exception:                      # noqa: BLE001
            _ORIGEM = (frozenset(), frozenset())
    return _ORIGEM


_CACHE: list | None = None


def valores_do_processo() -> list:
    global _CACHE
    if _CACHE is None:
        try:
            _CACHE = valores_conhecidos()
        except Exception:                      # noqa: BLE001 — redigir nunca derruba quem chama
            _CACHE = []
    return _CACHE


def redigir_arquivo(arq: Path | str, valores=(), teto_bytes: int = 64 * 1024 * 1024) -> bool:
    """Reescreve o arquivo redigido (linha a linha, sem carregar tudo). Devolve True se mudou algo.
    Arquivo maior que o teto fica como está (o log de 64 MB é exceção; a tela já redige o que mostra)."""
    p = Path(arq)
    try:
        if p.stat().st_size > teto_bytes:
            return False
    except OSError:
        return False
    tmp = p.with_name(p.name + ".red")
    mudou = False
    try:
        with open(p, "rb") as fin, open(tmp, "wb") as fout:
            for bruto in fin:
                linha = bruto.decode("utf-8", errors="replace")
                limpa = redigir(linha, valores)
                if limpa != linha:
                    mudou = True
                    fout.write(limpa.encode("utf-8"))
                else:
                    fout.write(bruto)
        if mudou:
            from . import arquivo
            arquivo.substituir(tmp, p)        # R1-11: a API lendo o log na hora negava o replace (ficava cru)
        return mudou
    except OSError:
        return False
    finally:
        tmp.unlink(missing_ok=True)
