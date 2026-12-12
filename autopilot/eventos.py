# -*- coding: utf-8 -*-
"""eventos.py — Épico 03 · 03.1. A fila de eventos que o daemon (e o botão da API) escreve e o SSE lê.

API e daemon são processos distintos: o canal entre eles é um arquivo `estado/eventos-YYYY-MM-DD.jsonl`
(uma linha JSON por evento, rotação diária). Escrita em modo append, uma linha por `write` — no Windows o
`open('a')` usa O_APPEND, e linhas curtas de dois processos não se misturam. O leitor do SSE guarda o
deslocamento (bytes) e só lê o que chegou depois.

Tipos: tick · item_mudou · job_inicio · job_fim · parada · acao_pedida · comando_online (08.3: o que o trabalhador da
nuvem fez com um clique do site, com o NOME de quem pediu).
Um evento nunca leva URL, sheet ID nem token: só projeto/item/etapa/ação e números (NFR3).
"""
from __future__ import annotations

import json
import os
from datetime import datetime
from pathlib import Path

from . import segredo

TIPOS = ("tick", "item_mudou", "job_inicio", "job_fim", "parada", "acao_pedida", "comando_online")
#: arquivos de evento mais velhos que isto são apagados na rotação (o histórico de verdade é o SQLite)
DIAS_GUARDADOS = 3


def arquivo_do_dia(pasta: Path, dia: str | None = None) -> Path:
    dia = dia or datetime.now().strftime("%Y-%m-%d")
    return Path(pasta) / f"eventos-{dia}.jsonl"


def emitir(pasta: Path | None, tipo: str, **dados) -> None:
    """Grava 1 evento. Nunca derruba quem chamou: o evento é para a tela, o estado de verdade é o SQLite."""
    if pasta is None or tipo not in TIPOS:
        return
    linha = json.dumps({"tipo": tipo, "quando": datetime.now().astimezone().isoformat(timespec="seconds"),
                        **dados}, ensure_ascii=False, default=str)
    linha = segredo.redigir(linha, segredo.valores_do_processo())     # 06.4: o erro de uma parada vem do filho
    try:
        Path(pasta).mkdir(parents=True, exist_ok=True)
        with open(arquivo_do_dia(pasta), "a", encoding="utf-8", newline="\n") as f:
            f.write(linha + "\n")
    except OSError:
        pass


def rodar_rotacao(pasta: Path, hoje: str | None = None) -> list:
    """Apaga `eventos-*.jsonl` com mais de DIAS_GUARDADOS dias. Devolve os apagados."""
    hoje_d = datetime.strptime(hoje, "%Y-%m-%d") if hoje else datetime.now()
    apagados = []
    for arq in Path(pasta).glob("eventos-????-??-??.jsonl"):
        try:
            dia = datetime.strptime(arq.stem[len("eventos-"):], "%Y-%m-%d")
        except ValueError:
            continue
        if (hoje_d - dia).days > DIAS_GUARDADOS:
            try:
                arq.unlink()
                apagados.append(arq.name)
            except OSError:
                pass
    return apagados


class Leitor:
    """Lê os eventos novos de um arquivo do dia a partir de um deslocamento; troca de arquivo na virada do dia."""

    def __init__(self, pasta: Path, *, do_fim: bool = True):
        self.pasta = Path(pasta)
        self.arq = arquivo_do_dia(self.pasta)
        self.pos = self._tamanho(self.arq) if do_fim else 0

    @staticmethod
    def _tamanho(arq: Path) -> int:
        try:
            return os.path.getsize(arq)
        except OSError:
            return 0

    def novos(self) -> list:
        hoje = arquivo_do_dia(self.pasta)
        out = []
        if hoje != self.arq:                    # virou o dia: termina o de ontem e começa o de hoje do zero
            out += self._ler(self.arq, self.pos)[0]
            self.arq, self.pos = hoje, 0
        evs, self.pos = self._ler(self.arq, self.pos)
        return out + evs

    @staticmethod
    def _ler(arq: Path, pos: int) -> tuple:
        try:
            with open(arq, "rb") as f:
                f.seek(pos)
                bruto = f.read()
        except OSError:
            return [], pos
        # só linhas inteiras: a última pode estar no meio da escrita
        corte = bruto.rfind(b"\n") + 1
        out = []
        for ln in bruto[:corte].splitlines():
            try:
                out.append(json.loads(ln.decode("utf-8")))
            except (ValueError, UnicodeDecodeError):
                continue
        return out, pos + corte
