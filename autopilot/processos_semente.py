# -*- coding: utf-8 -*-
"""Épico 09 · 09.5 — a semente dos processos da empresa: a lista validada pelo dono (story 09.4) vira SQL.

  python -m autopilot processos-semente <arquivo.md>                 ensaio: imprime o que entraria e o que ficou de fora
  python -m autopilot processos-semente <arquivo.md> --aplicar       grava `supabase/seeds/processos.sql` (ou --saida CAMINHO)

O PC (service_role) NÃO escreve em `processos` (só lê): por isso a semente não vai ao banco daqui. O script só GERA o SQL; quem
cola no SQL Editor do Supabase (depois da migração 0002) é uma pessoa — o mesmo caminho das migrações. O SQL é idempotente:
`insert … on conflict (area, nome) do nothing` (a 0002 tem `unique (area, nome)`). Rodar duas vezes não duplica; e NÃO desfaz o
que alguém editou depois pela tela «Empresa» (uma linha que já existe fica como está). Para mudar um processo que já entrou,
edite pela tela.

O arquivo é uma tabela em Markdown (veja `tests/fixtures/processos-validados-exemplo.md`):

  | Área | Processo | Instrução | Link | Dono | Com quem | Responsável | Cadência | Dia | Prazo | Situação |
  |---|---|---|---|---|---|---|---|---|---|---|
  | Financeiro | Virada mensal | Digitar o total do mês… | | Alex | | Alex | mensal | 5 | | vale |

Só entra o que o dono confirmou: Situação «vale». «já está no mapa», «já está no Placar» e «não vale» ficam de fora. Qualquer
outra Situação (ou vazia) é ERRO — nada é gerado — para uma linha ainda em dúvida não virar processo sem querer.
Dono: um nome de `pessoas.json` · os dois (ambos) · terceirizado · automático. Cadência: diária · semanal · mensal · avulsa. Dia: semanal = 1 a 7 (ou segunda …
domingo, segunda = 1); mensal = 1 a 31; as outras, vazio. Prazo (só avulsa): AAAA-MM-DD ou DD/MM/AAAA. Responsável vazio vale o
próprio dono quando o dono é uma pessoa. Um «<br>» na Instrução vira quebra de linha.
"""
from __future__ import annotations

import re
import sys
import unicodedata
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from .pessoas import PESSOAS, PRINCIPAL

COLUNAS = ["Área", "Processo", "Instrução", "Link", "Dono", "Com quem", "Responsável", "Cadência", "Dia", "Prazo", "Situação"]

PASTA_RAIZ = Path(__file__).resolve().parent.parent
SAIDA_PADRAO = PASTA_RAIZ / "supabase" / "seeds" / "processos.sql"

VALE = "vale"
FORA = {"ja esta no mapa", "ja esta no placar", "nao vale"}
CADENCIAS = {"diaria": "diaria", "semanal": "semanal", "mensal": "mensal", "avulsa": "avulsa", "unica": "avulsa", "uma vez": "avulsa"}
DIAS_DA_SEMANA = {"segunda": 1, "terca": 2, "quarta": 3, "quinta": 4, "sexta": 5, "sabado": 6, "domingo": 7}
VAZIO = {"", "-", "—", "–"}


class SementeInvalida(ValueError):
    """O arquivo não pode virar semente: a mensagem diz a linha e o motivo (e nada é gerado)."""


def _norm(s: str) -> str:
    """Sem acento, minúsculas, espaços únicos."""
    s = unicodedata.normalize("NFD", s or "")
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return " ".join(s.lower().split())


NOMES = " ou ".join(p["nome"] for p in PESSOAS.values())
#: o dono pelo nome (a tabela em Markdown) ou pelo id de `pessoas.json`
DONOS = {**{k: k for k in PESSOAS}, **{_norm(p["nome"]): k for k, p in PESSOAS.items()}, "terceiro": "terceiro", "terceirizado": "terceiro", "automatico": "auto", "auto": "auto",
         "ambos": "ambos", "os dois": "ambos"}


@dataclass(frozen=True)
class Processo:
    area: str
    nome: str
    instrucao: str
    link: str | None
    dono: str
    quem: str | None
    responsavel: str
    cadencia: str
    dia: int | None
    prazo: str | None
    linha: int

    @property
    def chave(self) -> tuple[str, str]:
        return (self.area, self.nome)


@dataclass
class Leitura:
    processos: list[Processo]
    #: (linha do arquivo, «Área · Processo», Situação) das linhas que ficaram de fora de propósito
    ignoradas: list[tuple[int, str, str]]


def _celulas(linha: str) -> list[str]:
    """As células de uma linha de tabela Markdown (`\\|` é uma barra dentro da célula)."""
    corpo = linha.strip()
    if corpo.startswith("|"):
        corpo = corpo[1:]
    if corpo.endswith("|") and not corpo.endswith("\\|"):
        corpo = corpo[:-1]
    out, atual, i = [], [], 0
    while i < len(corpo):
        if corpo[i] == "\\" and i + 1 < len(corpo) and corpo[i + 1] == "|":
            atual.append("|")
            i += 2
            continue
        if corpo[i] == "|":
            out.append("".join(atual).strip())
            atual = []
        else:
            atual.append(corpo[i])
        i += 1
    out.append("".join(atual).strip())
    return out


def _eh_separador(celulas: list[str]) -> bool:
    return bool(celulas) and all(re.fullmatch(r":?-{3,}:?", c.replace(" ", "")) for c in celulas)


def _data(texto: str, onde: str) -> str:
    t = texto.strip()
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", t)
    d = (int(m[1]), int(m[2]), int(m[3])) if m else None
    if not m:
        m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", t)
        d = (int(m[3]), int(m[2]), int(m[1])) if m else None
    if not d:
        raise SementeInvalida(f"{onde}: o Prazo «{texto}» não é uma data (use AAAA-MM-DD ou DD/MM/AAAA).")
    try:
        return date(*d).isoformat()
    except ValueError:
        raise SementeInvalida(f"{onde}: o Prazo «{texto}» não existe no calendário.") from None


def _linha(cel: dict[str, str], n: int) -> Processo:
    onde = f"linha {n}"
    area, nome = cel["Área"].strip(), cel["Processo"].strip()
    if not area or len(area) > 80:
        raise SementeInvalida(f"{onde}: a Área é obrigatória (até 80 letras).")
    if not nome or len(nome) > 200:
        raise SementeInvalida(f"{onde}: o Processo é obrigatório (até 200 letras).")
    instrucao = re.sub(r"\s*<br\s*/?>\s*", "\n", cel["Instrução"]).strip()
    if len(instrucao) > 4000:
        raise SementeInvalida(f"{onde}: a Instrução passa de 4000 letras.")
    link = None if _norm(cel["Link"]) in VAZIO else cel["Link"].strip()
    if link is not None and (len(link) > 2000 or not re.match(r"https?://", link, re.I)):
        raise SementeInvalida(f"{onde}: o Link «{link}» tem de começar com http:// ou https://.")
    dono = DONOS.get(_norm(cel["Dono"]))
    if dono is None:
        raise SementeInvalida(f"{onde}: o Dono «{cel['Dono']}» não é {NOMES}, os dois, terceirizado nem automático.")
    quem = None if _norm(cel["Com quem"]) in VAZIO else cel["Com quem"].strip()
    if dono == "terceiro" and not quem:
        raise SementeInvalida(f"{onde}: dono terceirizado pede «Com quem».")
    if dono != "terceiro" and quem:
        raise SementeInvalida(f"{onde}: «Com quem» só vale para dono terceirizado (apague «{quem}» ou troque o Dono).")
    if quem and len(quem) > 200:
        raise SementeInvalida(f"{onde}: «Com quem» passa de 200 letras.")
    resp_txt = _norm(cel["Responsável"])
    if resp_txt in VAZIO:
        if dono == "ambos":
            responsavel = PRINCIPAL  # a coluna é obrigatória; com «os dois» ninguém cobra ninguém: a pendência é de cada um
        elif dono not in PESSOAS:
            raise SementeInvalida(f"{onde}: dono {cel['Dono']} pede o Responsável ({NOMES}): quem cobra / recebe o aviso.")
        else:
            responsavel = dono
    else:
        responsavel = DONOS.get(resp_txt, "")
        if responsavel not in PESSOAS:
            raise SementeInvalida(f"{onde}: o Responsável «{cel['Responsável']}» tem de ser {NOMES}.")
    cadencia = CADENCIAS.get(_norm(cel["Cadência"]))
    if cadencia is None:
        raise SementeInvalida(f"{onde}: a Cadência «{cel['Cadência']}» não é diária, semanal, mensal nem avulsa.")
    dia_txt, prazo_txt = _norm(cel["Dia"]), cel["Prazo"].strip()
    dia: int | None = None
    prazo: str | None = None
    if cadencia == "semanal":
        dia = DIAS_DA_SEMANA.get(dia_txt.replace("-feira", "")) or (int(dia_txt) if dia_txt.isdigit() else None)
        if dia is None or not 1 <= dia <= 7:
            raise SementeInvalida(f"{onde}: cadência semanal pede o Dia da semana (1 a 7, ou segunda … domingo).")
    elif cadencia == "mensal":
        dia = int(dia_txt) if dia_txt.isdigit() else None
        if dia is None or not 1 <= dia <= 31:
            raise SementeInvalida(f"{onde}: cadência mensal pede o Dia do mês (1 a 31).")
    elif dia_txt not in VAZIO:
        raise SementeInvalida(f"{onde}: cadência {cadencia} não tem Dia (deixe vazio).")
    if cadencia == "avulsa":
        if _norm(prazo_txt) in VAZIO:
            raise SementeInvalida(f"{onde}: cadência avulsa pede o Prazo (a data limite).")
        prazo = _data(prazo_txt, onde)
    elif _norm(prazo_txt) not in VAZIO:
        raise SementeInvalida(f"{onde}: o Prazo só vale para cadência avulsa.")
    return Processo(area, nome, instrucao, link, dono, quem, responsavel, cadencia, dia, prazo, n)


def ler(texto: str) -> Leitura:
    """Lê a tabela do arquivo validado. Qualquer linha fora do combinado levanta `SementeInvalida` (nada sai pela metade)."""
    linhas = texto.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    ponta = [_norm(c) for c in COLUNAS]
    inicio = next((i for i, l in enumerate(linhas) if l.lstrip().startswith("|") and [_norm(c) for c in _celulas(l)] == ponta), None)
    if inicio is None:
        raise SementeInvalida("não achei a tabela: o cabeçalho tem de ser «| " + " | ".join(COLUNAS) + " |».")
    if inicio + 1 >= len(linhas) or not _eh_separador(_celulas(linhas[inicio + 1])):
        raise SementeInvalida(f"linha {inicio + 2}: depois do cabeçalho vem a linha de traços da tabela (|---|---|…).")
    processos: list[Processo] = []
    ignoradas: list[tuple[int, str, str]] = []
    vistos: dict[tuple[str, str], int] = {}
    erros: list[str] = []
    for i in range(inicio + 2, len(linhas)):
        bruta = linhas[i]
        if not bruta.lstrip().startswith("|"):
            if bruta.strip():
                break  # a tabela acabou
            continue
        n = i + 1
        cels = _celulas(bruta)
        if len(cels) != len(COLUNAS):
            erros.append(f"linha {n}: tem {len(cels)} colunas, a tabela tem {len(COLUNAS)} (uma barra «|» dentro de uma célula se escreve «\\|»).")
            continue
        cel = dict(zip(COLUNAS, cels))
        sit = _norm(cel["Situação"])
        if sit in FORA:
            ignoradas.append((n, f"{cel['Área']} · {cel['Processo']}", cel["Situação"].strip()))
            continue
        if sit != VALE:
            erros.append(f"linha {n}: a Situação «{cel['Situação']}» não é «vale», «já está no mapa», «já está no Placar» nem «não vale» (linha em dúvida não vira processo).")
            continue
        try:
            p = _linha(cel, n)
        except SementeInvalida as exc:
            erros.append(str(exc))
            continue
        if p.chave in vistos:
            erros.append(f"linha {n}: «{p.area} · {p.nome}» já está na linha {vistos[p.chave]} (um nome por área).")
            continue
        vistos[p.chave] = n
        processos.append(p)
    if erros:
        raise SementeInvalida("\n".join(erros))
    return Leitura(processos, ignoradas)


# ── o SQL ───────────────────────────────────────────────────────────────────────────────────────────────────────────

def _lit(v: str | int | None) -> str:
    if v is None:
        return "null"
    if isinstance(v, int):
        return str(v)
    return "'" + v.replace("\x00", "").replace("'", "''") + "'"


def _autor(responsavel: str) -> str:
    """Quem consta como autor (`atualizado_por`, obrigatório): a linha de `pessoas` do responsável, pelo primeiro nome. Sem ela o insert FALHA alto."""
    prefixo = PESSOAS[responsavel]["nome"].replace("'", "''")
    return f"(select id from public.pessoas where nome ilike '{prefixo}%' order by nome limit 1)"


def sql_semente(leitura: Leitura, origem: str = "") -> str:
    cabeca = [
        "-- Semente dos processos da empresa (EPIC 09 · story 09.5). GERADO por `python -m autopilot processos-semente`: não edite.",
        f"-- Origem: {origem}" if origem else "-- Origem: a lista validada pelo dono.",
        "-- Rodar no Supabase: SQL Editor → colar tudo → Run, DEPOIS da migração 0002. Pode rodar de novo: `on conflict (area, nome) do nothing`",
        "-- (nada duplica e o que foi editado pela tela «Empresa» depois não é desfeito).",
        "begin;",
    ]
    if not leitura.processos:
        return "\n".join(cabeca + ["-- (nenhum processo confirmado: nada a inserir)", "commit;"]) + "\n"
    cols = "area, nome, instrucao, link, dono, quem, responsavel, cadencia, dia, prazo, atualizado_por"
    valores = ",\n  ".join(
        "(" + ", ".join([_lit(p.area), _lit(p.nome), _lit(p.instrucao), _lit(p.link), _lit(p.dono), _lit(p.quem), _lit(p.responsavel),
                         _lit(p.cadencia), _lit(p.dia), _lit(p.prazo), _autor(p.responsavel)]) + ")"
        for p in leitura.processos
    )
    return "\n".join(cabeca + [f"insert into public.processos ({cols}) values\n  {valores}\non conflict (area, nome) do nothing;", "commit;"]) + "\n"


def texto_do_ensaio(leitura: Leitura, saida: Path) -> str:
    out = [f"{len(leitura.processos)} processo(s) entram; {len(leitura.ignoradas)} ficam de fora de propósito."]
    for p in leitura.processos:
        quando = {"diaria": "todo dia", "semanal": f"semanal (dia {p.dia})", "mensal": f"mensal (dia {p.dia})", "avulsa": f"avulsa até {p.prazo}"}[p.cadencia]
        com = f" com {p.quem}" if p.quem else ""
        out.append(f"  + {p.area} · {p.nome} — {p.dono}{com}, resp. {p.responsavel}, {quando}")
    for n, quem, sit in leitura.ignoradas:
        out.append(f"  - linha {n}: {quem} ({sit})")
    out.append(f"\nensaio: nada foi gravado. Com --aplicar o SQL vai para {saida}.")
    return "\n".join(out)


def principal(arquivo: Path, aplicar: bool, saida: Path | None = None) -> int:
    """`python -m autopilot processos-semente <arquivo> [--aplicar] [--saida X]`. Só LÊ o `.md`; nunca toca banco nem rede."""
    try:
        texto = Path(arquivo).read_bytes().decode("utf-8-sig")
    except OSError as exc:
        print(f"🔴 não consegui ler {arquivo}: {exc}", file=sys.stderr)
        return 2
    try:
        leitura = ler(texto)
    except SementeInvalida as exc:
        print("🔴 a lista não pode virar semente (nada foi gerado):\n" + str(exc), file=sys.stderr)
        return 2
    destino = Path(saida) if saida else SAIDA_PADRAO
    if not aplicar:
        print(texto_do_ensaio(leitura, destino))
        return 0
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_bytes(sql_semente(leitura, origem=Path(arquivo).name).encode("utf-8"))
    print(f"{len(leitura.processos)} processo(s) → {destino}\n"
          "Cole o arquivo no SQL Editor do Supabase (depois da migração 0002) e rode. Rodar de novo não duplica.")
    return 0
