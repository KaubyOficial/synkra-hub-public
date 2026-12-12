# -*- coding: utf-8 -*-
"""pendencias.py — Épico 03 · 03.6. O `PENDENCIAS.md` em seções, SÓ LEITURA (Q11: a tela nunca escreve nele).

Formato do arquivo (o que ele mantém à mão):
  * seção = título `##` ou `###` — emoji de prioridade (🔥 🔴 🟠 🟡 🟢, ou 🥇 🥈 nas de doc próprio), número
    opcional ("16a2."), título;
  * item aberto = linha com `⬜` (solta, "- ⬜ …" ou "3. ⬜ …") ou `- [ ]`; as linhas seguintes mais recuadas
    continuam o mesmo item;
  * o bloco "Se você só fizer 1 coisa" é uma TABELA: cada linha da tabela (fora cabeçalho e separador) é item.
`# SEÇÃO …` (nível 1) só agrupa: vira o `grupo` das seções que vêm depois.
Seções sem item `⬜` aparecem com o `resumo` (o 1º parágrafo): muitas pendências são prosa ("a)", "b)").

Épico 05 · 05.5 — `por_projeto`: quantas pendências abertas cada projeto do grid tem (o rodapé "N pendências" do card).
Casamento por NOME de projeto: o título da seção (`PROJETOS`, abaixo) e a tabela "Projeto | Fonte" do fim do arquivo
(seção "Manutenção deste arquivo"), que diz ONDE mora o detalhe de cada projeto — a `fonte` vai junto no rodapé.
Seção com itens ⬜ conta os itens; seção só de prosa conta 1.

Os lembretes do `MEMORY.md` NÃO são lidos aqui: a tela usa os do parser do hub (`tools/parse.ts`, que já os põe no
`hub-data.json`) — duas implementações do mesmo arquivo viram, numa semana, a que discorda da outra.
"""
from __future__ import annotations

import os
import re
import unicodedata
from pathlib import Path

RAIZ_HUB = Path(__file__).resolve().parent.parent
#: o arquivo de pendências: `SYNKRA_PENDENCIAS` (caminho) ou, sem ele, `examples/PENDENCIAS.md` deste repositório
ARQUIVO = Path(os.environ.get("SYNKRA_PENDENCIAS") or RAIZ_HUB / "examples" / "PENDENCIAS.md")
PRIORIDADES = ("🔥", "🔴", "🟠", "🟡", "🟢", "🥇", "🥈", "🗓️", "🗓")
#: seções que são instrução do próprio arquivo, não pendência
META = ("como ler", "manutencao deste arquivo")
#: seções-tabela que o Início lê por célula (`linhas`): «Se você só fizer 1 coisa» e «Datas que não são negociáveis»
TABELAS_DO_INICIO = ("se voce so fizer 1 coisa", "datas que nao sao negociaveis")
#: palavras do título → projeto do hub (id = slug do arquivo de memória, `_` → `-`). A 1ª que casar vence; a ordem
#: põe o mais específico antes.
PROJETOS = (
    ("artigos", "demo-artigos"), ("site", "demo-site"),
)

_TITULO_RE = re.compile(r"^(#{1,3})\s+(.*\S)\s*$")
_NUM_RE = re.compile(r"^(\d+[a-z]?\d*)\.\s+")
_ITEM_RE = re.compile(r"^\s*(?:[-*]\s+|\d+\.\s+)?(?:⬜|\[ \])\s*")
_LISTA_ABERTA_RE = re.compile(r"^\s*[-*]\s+\[ \]\s*")
_TABELA_FONTES_RE = re.compile(r"^\|\s*Projeto\s*\|\s*Fonte\s*\|\s*$", re.I)


def _sem_acento(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c)).lower()


def projeto_do_titulo(titulo: str) -> str | None:
    t = _sem_acento(titulo)
    for chave, pid in PROJETOS:
        if re.search(r"(?<![a-z0-9])" + re.escape(chave) + r"(?![a-z0-9])", t):
            return pid
    return None


def _cabecalho(texto: str) -> dict:
    prioridade = next((e for e in PRIORIDADES if texto.startswith(e)), "")
    resto = texto[len(prioridade):].strip() if prioridade else texto
    if prioridade == "🗓":                      # o emoji com e sem o seletor de variação
        prioridade = "🗓️"
    numero = ""
    m = _NUM_RE.match(resto)
    if m:
        numero, resto = m.group(1), resto[m.end():]
    return {"prioridade": prioridade, "numero": numero, "titulo": resto.strip()}


def _limpar(s: str) -> str:
    s = s.replace("**", "").replace("`", "")
    return re.sub(r"\s+", " ", s).strip()


def _e_item(linha: str) -> bool:
    return "⬜" in linha[:12] or bool(_LISTA_ABERTA_RE.match(linha))


def _item_texto(linha: str) -> str:
    s = _ITEM_RE.sub("", linha, count=1)
    if s == linha:                              # "⬜" no meio do começo (ex.: "### ⬜ **1 VÍDEO…")
        s = linha.split("⬜", 1)[-1]
    return _limpar(s.lstrip("#").strip())


def _linhas_de_tabela(linhas: list) -> list:
    out = []
    for ln in linhas:
        s = ln.strip()
        if not (s.startswith("|") and s.endswith("|")):
            continue
        celulas = [c.strip() for c in s.strip("|").split("|")]
        if all(re.fullmatch(r":?-{3,}:?", c) for c in celulas if c):
            continue                            # separador
        out.append(celulas)
    return out[1:] if out else []              # a 1ª é o cabeçalho


def fontes(texto: str) -> dict:
    """A tabela "| Projeto | Fonte |" → {id do projeto no hub: fonte}. Linha cujo nome não casa com projeto ("resto")
    fica de fora; a 1ª linha de um projeto vence."""
    linhas = texto.splitlines()
    ini = next((i for i, ln in enumerate(linhas) if _TABELA_FONTES_RE.match(ln.strip())), None)
    if ini is None:
        return {}
    bloco = []
    for ln in linhas[ini:]:
        if not ln.strip().startswith("|"):
            break
        bloco.append(ln)
    out = {}
    for cel in _linhas_de_tabela(bloco):
        if len(cel) < 2:
            continue
        pid = projeto_do_titulo(cel[0].replace("-", " ")) or projeto_do_titulo(cel[0])
        if pid and pid not in out:
            out[pid] = _limpar(cel[1])
    return out


def por_projeto(secoes: list, fontes_: dict) -> dict:
    """{id: {secoes, itens, fonte}} — `itens` = itens ⬜ abertos (seção só de prosa conta 1)."""
    out: dict = {}
    for s in secoes:
        pid = s.get("projeto")
        if not pid:
            continue
        d = out.setdefault(pid, {"secoes": 0, "itens": 0, "fonte": fontes_.get(pid)})
        d["secoes"] += 1
        d["itens"] += len(s.get("itens") or []) or 1
    return out


def ler(arquivo: Path | str | None = None) -> dict:
    """{arquivo, mtime, secoes: [{grupo, nivel, prioridade, numero, titulo, projeto, resumo, itens}]}.
    Arquivo ausente = `secoes: []` com `erro` (a tela diz, não quebra)."""
    arq = Path(arquivo) if arquivo else ARQUIVO
    try:
        texto = arq.read_bytes().decode("utf-8", errors="replace")   # byte ruim (edição à mão) não derruba a tela
        mtime = os.path.getmtime(arq)
    except OSError as exc:
        return {"arquivo": arq.name, "mtime": None, "secoes": [], "por_projeto": {},
                "erro": f"não li o {arq.name}: {exc.strerror}"}
    secoes, atual, grupo = [], None, ""
    corpo: list = []

    def fechar():
        if atual is None:
            return
        itens = []
        if "fizer 1 coisa" in atual["titulo"]:  # o bloco-tabela "Se você só fizer 1 coisa"
            for cel in _linhas_de_tabela(corpo):
                itens.append(_limpar(" — ".join(c for c in cel[1:] if c)) if len(cel) > 1 else _limpar(cel[0]))
        else:
            for ln in corpo:
                if _e_item(ln):
                    itens.append(_item_texto(ln))
                elif itens and ln.startswith((" ", "\t")) and ln.strip() and not ln.strip().startswith("|"):
                    itens[-1] = _limpar(itens[-1] + " " + ln.strip())
        resumo = ""
        for bloco in "\n".join(corpo).split("\n\n"):
            b = bloco.strip()
            if b and not b.startswith(("|", "---", "#")) and not _e_item(b):
                resumo = _limpar(b)[:400]
                break
        atual.update(itens=itens, resumo=resumo)
        # 07.4: as duas tabelas que o Início mostra de cara chegam com as CÉLULAS (o front não reparte string)
        if _sem_acento(atual["titulo"]).startswith(TABELAS_DO_INICIO):
            atual["linhas"] = [[_limpar(c) for c in cel] for cel in _linhas_de_tabela(corpo)]
        secoes.append(atual)

    for ln in texto.splitlines():
        m = _TITULO_RE.match(ln)
        if m and len(m.group(1)) == 1:
            fechar()
            atual, corpo = None, []
            g = m.group(2)
            grupo = "" if g.startswith("Pendências gerais") else _limpar(g)
            continue
        if m:
            cab = _cabecalho(m.group(2))
            # "### ⬜ …" é item da seção de cima escrito como título — não abre seção
            if cab["titulo"].startswith("⬜") and atual is not None:
                corpo.append(cab["titulo"])
                continue
            fechar()
            corpo = []
            if _sem_acento(cab["titulo"]).startswith(META):
                atual = None
                continue
            atual = {"grupo": grupo, "nivel": len(m.group(1)), **cab, "projeto": projeto_do_titulo(cab["titulo"])}
            continue
        if atual is not None:
            corpo.append(ln)
    fechar()
    return {"arquivo": arq.name, "mtime": mtime, "secoes": secoes, "por_projeto": por_projeto(secoes, fontes(texto))}
