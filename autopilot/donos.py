# -*- coding: utf-8 -*-
"""donos.py — épico 09 · 09.1. A troca de dono por etapa: a CÓPIA LOCAL da tabela `donos` e o relatório `python -m autopilot donos`.

A regra mora em `pessoas.py` (`dono_do_item`, `efetivo_da_etapa`); aqui só moram o arquivo e o texto:

  * `estado/donos.json` = a última cópia da tabela `donos` que o trabalhador da nuvem baixou, COM A HORA do download
    (`quando`). É o que faz a regra funcionar sem rede (o PC desligado da internet continua pondo a pendência na pessoa
    certa) e o que o hub local (outro processo, a API 5296) e o decisor leem. Formato:
        {"versao": 1, "quando": "2026-12-02T14:03:11-03:00" | null, "linhas": [{projeto, etapa, dono, quem, prazo_dias,
         responsavel, atualizado_por, atualizado_em}], "aviso": "" | "donos: última cópia de 14:03, sem rede"}
    `quando = null` = nunca houve cópia (o arquivo só carrega o aviso).
  * `aviso` é o que a faixa mostra («donos: última cópia de 14:03, sem rede»): vazio quando o download deu certo.
  * `sincronizar_do_disco(pasta)` põe a cópia em vigor (`pessoas.usar_donos`) quando o arquivo mudou; sem arquivo não mexe.
  * A gravação é atômica (arquivo temporário + `os.replace`): outro processo nunca lê um arquivo pela metade.
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from . import pessoas

NOME_ARQUIVO = "donos.json"
VERSAO = 1
#: `caminho` → (mtime_ns, tamanho) da última leitura que PASSOU a valer (ou que o trabalhador acabou de gravar)
_VISTO: dict = {}


def caminho(pasta: Path | str) -> Path:
    return Path(pasta) / NOME_ARQUIVO


def agora_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


@dataclass
class Copia:
    linhas: list = field(default_factory=list)
    quando: str | None = None           # a hora do download (None = não há cópia)
    aviso: str = ""
    erro: str = ""                      # o arquivo existe e não deu para ler


def ler_copia(pasta: Path | str) -> Copia:
    """A cópia em `estado/donos.json`; arquivo ausente = `Copia()` vazia (sem hora). Nunca levanta."""
    arq = caminho(pasta)
    try:
        bruto = arq.read_bytes().decode("utf-8")
    except FileNotFoundError:
        return Copia()
    except (OSError, UnicodeDecodeError) as exc:
        return Copia(erro=f"não li {arq.name}: {type(exc).__name__}")
    try:
        d = json.loads(bruto)
    except ValueError:
        return Copia(erro=f"{arq.name} não é um JSON válido")
    if not isinstance(d, dict) or not isinstance(d.get("linhas", []), list):
        return Copia(erro=f"{arq.name} num formato que não entendo")
    quando = d.get("quando")
    return Copia(linhas=list(d.get("linhas") or []), quando=quando if isinstance(quando, str) and quando else None,
                 aviso=str(d.get("aviso") or ""))


def gravar_copia(pasta: Path | str, linhas: list, quando: str | None, aviso: str = "") -> None:
    """Grava a cópia (atômico) e marca o arquivo como já em vigor neste processo. Levanta `OSError` se o disco recusar."""
    arq = caminho(pasta)
    arq.parent.mkdir(parents=True, exist_ok=True)
    corpo = json.dumps({"versao": VERSAO, "quando": quando, "linhas": list(linhas), "aviso": aviso},
                       ensure_ascii=False, indent=1).encode("utf-8")
    tmp = arq.with_name(arq.name + ".tmp")
    tmp.write_bytes(corpo)
    os.replace(tmp, arq)
    _marcar_visto(arq)


def _marcar_visto(arq: Path) -> None:
    try:
        st = arq.stat()
    except OSError:
        return
    _VISTO[str(arq)] = (st.st_mtime_ns, st.st_size)


def esquecer_visto() -> None:
    """Só para os testes: o próximo `sincronizar_do_disco` lê o arquivo de novo."""
    _VISTO.clear()


def hora_da_copia(quando: str | None, agora: datetime | None = None) -> str:
    """«14:03» (a cópia é de hoje) ou «01/12 14:03»; sem hora = «?»."""
    try:
        d = datetime.fromisoformat(quando) if quando else None
    except ValueError:
        d = None
    if d is None:
        return "?"
    ref = (agora or datetime.now().astimezone()).astimezone(d.tzinfo) if d.tzinfo else (agora or datetime.now())
    return d.strftime("%H:%M") if d.date() == ref.date() else d.strftime("%d/%m %H:%M")


def aviso_sem_rede(copia: Copia, motivo: str = "sem rede", agora: datetime | None = None) -> str:
    """A frase da faixa quando a tabela não pôde ser baixada neste tick. `agora` só existe para os testes (relógio fixo)."""
    if copia.quando:
        return f"donos: última cópia de {hora_da_copia(copia.quando, agora)}, {motivo}"
    return f"donos: nenhuma cópia e {motivo} — vale o padrão do registro"


def sincronizar_do_disco(pasta: Path | str) -> bool:
    """Põe em vigor a cópia de `estado/donos.json` se o arquivo mudou desde a última vez neste processo. Arquivo ausente ou
    ilegível: não mexe no que vale (o padrão do registro, no começo). Devolve True quando trocou o que vale."""
    arq = caminho(pasta)
    try:
        st = arq.stat()
    except OSError:
        return False
    marca = (st.st_mtime_ns, st.st_size)
    if _VISTO.get(str(arq)) == marca:
        return False
    c = ler_copia(pasta)
    if c.erro:
        return False
    pessoas.usar_donos(c.linhas)
    _VISTO[str(arq)] = marca
    return True


def aviso_da_pasta(pasta: Path | str) -> str:
    """O aviso gravado na cópia (para a faixa do hub local); "" = tudo certo ou sem arquivo."""
    return ler_copia(pasta).aviso


# ── o relatório: python -m autopilot donos ────────────────────────────────────────────────────────────
_ROTULO = {**{k: p["nome"] for k, p in pessoas.PESSOAS.items()}, "terceiro": "terceiro", "maquina": "máquina"}


def _nome(dono: str, pode_auto: bool, quem: str = "") -> str:
    if dono == "maquina":
        return "automático" if pode_auto else "máquina"
    if dono == "terceiro" and quem:
        return f"terceiro ({quem})"
    return _ROTULO.get(dono, dono)


def linhas_do_relatorio(reg, trocas: dict | None = None, *, daemon_pausado: bool = False) -> tuple:
    """`(etapas, orfas)`. `etapas` = uma linha por etapa (fora `fim`) de cada projeto do registro, na ordem do registro:
    `{projeto, modo, etapa, rotulo, ator, padrao, efetivo, trocado, escolha, quem, prazo_dias, responsavel, pode_auto,
    invalido, situacao, atualizado_por, atualizado_em}`; `orfas` = trocas cuja `(projeto, etapa)` não existe no registro."""
    trocas = pessoas.trocas_ativas() if trocas is None else trocas
    out, achadas = [], set()
    for p, lp in reg.loops.items():
        for e in lp.etapas:
            if e.fim:
                continue
            achadas.add((p, e.id))
            ef = pessoas.efetivo_da_etapa(p, e.id, e.ator, e.quem, e.fim, bool(e.acao or e.auto_botao), trocas=trocas)
            out.append({"projeto": p, "modo": lp.modo, "etapa": e.id, "rotulo": e.rotulo, "ator": e.ator,
                        "padrao": ef.padrao, "efetivo": ef.dono, "trocado": ef.trocado, "escolha": ef.escolha,
                        "quem": ef.quem, "prazo_dias": ef.prazo_dias, "responsavel": ef.responsavel,
                        "pode_auto": ef.pode_auto, "invalido": ef.invalido,
                        "situacao": pessoas.situacao_auto(lp.modo, daemon_pausado) if ef.trocado and ef.escolha == "auto" else "",
                        "atualizado_por": ef.atualizado_por, "atualizado_em": ef.atualizado_em})
    orfas = [dict(l) for k, l in sorted(trocas.items()) if k not in achadas]
    return out, orfas


def texto_do_relatorio(reg, copia: Copia, trocas: dict | None = None, *, daemon_pausado: bool = False,
                       so_trocados: bool = False) -> str:
    etapas, orfas = linhas_do_relatorio(reg, trocas, daemon_pausado=daemon_pausado)
    trocas_n = sum(1 for l in etapas if l["trocado"])
    cab = ["DONOS por etapa — o padrão do registro × a troca da tabela `donos`"]
    if copia.quando:
        cab.append(f"cópia local: de {hora_da_copia(copia.quando)} ({len(copia.linhas)} linha(s) na tabela, {trocas_n} valendo)")
    else:
        cab.append("cópia local: nenhuma (sem `estado/donos.json`): vale o padrão do registro em todas as etapas")
    if copia.erro:
        cab.append(f"🔴 {copia.erro}")
    if copia.aviso:
        cab.append(f"⚠ {copia.aviso}")
    out = list(cab)
    atual = None
    for l in etapas:
        if so_trocados and not (l["trocado"] or l["invalido"]):
            continue
        if l["projeto"] != atual:
            atual = l["projeto"]
            out.append(f"\n{atual}  (modo {l['modo']})")
        padrao = _nome(l["padrao"], l["pode_auto"], l["quem"] if l["padrao"] == "terceiro" else "")
        if l["trocado"]:
            efetivo = _nome(l["efetivo"], l["pode_auto"], l["quem"])
            if l["escolha"] == "terceiro":
                efetivo += f", prazo {l['prazo_dias']} d" if l["prazo_dias"] else ", sem prazo (sem cobrança)"
            if l["escolha"] in ("terceiro", "auto"):      # quem cobra o terceiro / recebe a parada do automático
                efetivo += f", responsável {_ROTULO.get(l['responsavel'], l['responsavel'])}"
            marca = f"TROCADO → {efetivo}" + (f"  [{l['situacao']}]" if l["situacao"] else "")
        else:
            marca = "padrão"
        out.append(f"  {l['etapa']:<28} {str(l['ator']):<9} padrão: {padrao:<12} → {marca}"
                   + (f"\n      ⚠ linha ignorada: {l['invalido']}" if l["invalido"] else ""))
    if orfas:
        out.append("\nlinhas da tabela `donos` sem etapa no registro (ignoradas):")
        out += [f"  {l['projeto']} › {l['etapa']}  (dono {l['dono']})" for l in orfas]
    invalidas = [l for l in etapas if l["invalido"]]
    out.append(f"\n{len(etapas)} etapa(s) · {trocas_n} trocada(s) · {len(invalidas)} linha(s) inválida(s) · {len(orfas)} sem etapa")
    return "\n".join(out)
