# -*- coding: utf-8 -*-
"""modelo.py — o ITEM (FR2): a unidade que percorre um loop.

Um item tem exatamente UMA etapa atual. O ator, o rótulo, os agentes e o gate NÃO vêm da sonda: vêm do
registro (a sonda só diz "este item está na etapa X"; o registro diz quem faz X). Assim uma etapa nunca
muda de dono por um `if` escondido numa sonda.

IDs (estáveis enquanto a fonte não muda): o que a sonda disser (`ART-001`, `TAR-002`…). O código do item, quando
existe, vai em `codigo` (com ou sem ponto final, como a sonda o escrever).

Segredos (NFR3): `detalhe` e `links` nunca levam sheet ID, ID de Doc/Drive, token nem caminho de
credencial. Link é NOME simbólico (`planilha`, `painel`…); a URL fica em `privado`, que não vai
para JSON nem para o SQLite — só para a impressão no terminal dele (e, no Épico 03, para a API autenticada).
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .pessoas import DONOS_COM_GENTE, PRINCIPAL, dono_do_item

#: 06.1 (R3-9): o texto do gate (instrução, espera, nota) fala do item DELE — `{pasta}` vira `J.007`, `{N}` vira
#: `219`. Só estes nomes; um valor que o item não tem vira a palavra de reserva (nunca chave crua na tela).
_PH_RE = re.compile(r"\{(slug|pasta|codigo|video|n|N|linha|item|fehler|thumb)\}")
_RESERVA = {"slug": "do canal", "pasta": "do vídeo", "codigo": "do vídeo", "video": "do vídeo", "n": "?",
            "N": "?", "linha": "?", "item": "?", "fehler": "alguns", "thumb": "do vídeo"}

#: 06.1 (R3-2): o que fazer numa parada, pela origem — a instrução do gate continua aparecendo junto
O_QUE_FAZER = {
    "autopilot": "Leia o log (na página do item), resolva a causa e toque «Relançar».",
}
O_QUE_FAZER_PADRAO = "Confira o que o erro diz na fonte do item; quando estiver certo, a etapa " \
                     "volta sozinha no próximo ciclo."


def valores_de_texto(item, slug: str = "") -> dict:
    d = item.detalhe or {}
    cod = (item.codigo or "").rstrip(".")
    video = d.get("video") or cod
    num = re.search(r"(\d+)", item.item or "")
    return {"slug": slug or item.projeto, "pasta": video or None, "codigo": cod or None, "video": video or None,
            "n": d.get("n"), "N": (num.group(1).lstrip("0") or "0") if num else None, "linha": d.get("linha"),
            "item": item.item, "fehler": d.get("fehler"), "thumb": d.get("thumbnail_nome")}


def preencher(texto: str, valores: dict) -> str:
    if not texto or "{" not in texto:
        return texto
    return _PH_RE.sub(lambda m: str(valores.get(m[1])) if valores.get(m[1]) is not None else _RESERVA[m[1]], texto)


@dataclass
class Item:
    projeto: str
    item: str
    tipo: str                                   # video | short | titulo | proximo | post | lote
    etapa: str
    detalhe: dict = field(default_factory=dict)
    avisos: list = field(default_factory=list)
    parada: dict | None = None                  # {origem, quando, erro, log?, retomar_com?}
    desde: str | None = None                    # da FONTE (historico, ended, entrega.em…); None = agora
    codigo: str = ""                            # código do item (a sonda escreve) quando existe
    privado: dict = field(default_factory=dict)  # nome do link -> URL (nunca serializado)
    links_nomes: list = field(default_factory=list)  # só os NOMES (o que o SQLite guarda; a URL só num tick vivo)
    # preenchidos pelo registro (`completar`)
    ator: str | None = None
    rotulo: str = ""
    agentes: tuple = ()
    gate: dict | None = None
    sub_loop: str = ""
    fim: bool = False
    espera: str = ""                            # etapa terceiro: o que se espera
    quem: str = ""                              # de quem é a etapa ("a sócia", "você, fora do PC") — Épico 05
    nota: str = ""                              # nota da etapa ("roda na sessão com você")
    pode_auto: bool = False                     # Épico 09: a etapa tem o que disparar (`acao` ou `auto_botao`): «automático» vale

    @property
    def chave(self) -> tuple:
        return (self.projeto, self.item)

    @property
    def dele(self) -> bool:
        """Está esperando ELE: etapa de ator humano, ou parada (FR8: parada é sempre dele).
        Job vivo do autopilot no item = a máquina ainda trabalha, mesmo com o arquivo já no gate (29/10: o
        `/roteiro` grava `etapa: outline` antes da revisão e do outline v2 — o inbox mostrou "Aprovar" por 13 min
        com o v1 prestes a ser trocado).
        Épico 09: DERIVADO de `dono_do_item` (`== "person_a"`); com a tabela `donos` vazia é exatamente a regra de antes
        (etapa `humano` sem job, ou parada) — e uma etapa trocada para outra pessoa sai daqui."""
        return dono_do_item(self) == PRINCIPAL

    @property
    def de_terceiro(self) -> bool:
        """Épico 05: espera uma PESSOA que não é ele (a sócia narra e opera o Ferramenta) — a etapa `terceiro`
        com `quem`. Aparece no inbox com "de quem é", mas não conta como dele. Etapa terceiro sem `quem` (a data
        do post chegar) não é de ninguém: só o mapa a mostra.
        Épico 09: DERIVADO de `dono_do_item` (que lê a troca de dono da tabela `donos`) — com a tabela vazia dá exatamente o
        que esta propriedade dava antes (etapa `terceiro` com `quem`, sem parada e sem job)."""
        d = dono_do_item(self)
        return d != PRINCIPAL and d in DONOS_COM_GENTE

    @property
    def desconhecido(self) -> bool:
        """06.1 (R2-08): a fonte não pôde ser lida e não há leitura anterior — ninguém sabe onde o item está."""
        d = self.detalhe or {}
        return not self.fim and self.parada is None and bool(d.get("montagem_desconhecida") or d.get("etapa_desconhecida"))

    @property
    def rodando(self) -> bool:
        """Há job vivo do autopilot neste item (posto pelo `tick.sobrepor`)."""
        return bool((self.detalhe or {}).get("job"))

    def nomes_de_link(self) -> list:
        return sorted(self.privado) if self.privado else sorted(self.links_nomes)

    def to_json(self) -> dict:
        """O shape CONGELADO (story 01.7) que a API do Épico 03 vai devolver."""
        return {
            "projeto": self.projeto, "item": self.item, "tipo": self.tipo, "codigo": self.codigo,
            "etapa": self.etapa, "rotulo": self.rotulo, "ator": self.ator, "sub_loop": self.sub_loop,
            "agentes": list(self.agentes), "fim": self.fim, "dele": self.dele,
            "gate": ({"instrucao": self.gate.get("instrucao", ""), "botoes": list(self.gate.get("botoes") or []),
                      "links": list(self.gate.get("links") or [])} if self.gate else None),
            "links": self.nomes_de_link(),
            "desde": self.desde, "avisos": list(self.avisos), "parada": self.parada,
            "detalhe": dict(self.detalhe),
            "espera": self.espera, "quem": self.quem, "nota": self.nota, "de_terceiro": self.de_terceiro,
            "o_que_fazer": self.o_que_fazer(),
            # 08.5: DE QUEM o item espera — `person_a` | `person_b` | `terceiro` | `maquina` (a regra mora em `pessoas.py`)
            "dono": dono_do_item(self),
        }

    def o_que_fazer(self) -> str | None:
        """06.1 (R3-2): a parada diz o próximo passo em português, além do erro cru."""
        if self.parada is None:
            return None
        origem = str(self.parada.get("origem") or "")
        return preencher(O_QUE_FAZER.get(origem, O_QUE_FAZER_PADRAO), valores_de_texto(self))


def completar(item: Item, loop) -> Item:
    """Preenche ator/rótulo/agentes/gate a partir do registro. Etapa fora do loop = erro do autopilot,
    não do usuário: vira aviso e o item fica sem ator (aparece em `status`, nunca some)."""
    if not loop.tem(item.etapa):
        item.avisos.append(f"etapa {item.etapa!r} não existe no loop {loop.projeto} (bug da sonda)")
        return item
    e = loop.etapa(item.etapa)
    v = valores_de_texto(item, getattr(loop, "slug", "") or "")
    gate = dict(e.gate) if e.gate else None                 # cópia: o gate do registro é de TODOS os itens
    if gate and gate.get("instrucao"):
        gate["instrucao"] = preencher(gate["instrucao"], v)
    rotulo = e.rotulo
    item.ator, item.rotulo, item.agentes, item.gate = e.ator, rotulo, e.agentes, gate
    item.sub_loop, item.fim = e.sub_loop, e.fim
    item.espera, item.quem, item.nota = preencher(e.espera, v), e.quem, preencher(e.nota, v)
    item.pode_auto = bool(not e.fim and (e.acao or getattr(e, "auto_botao", "")))
    return item


@dataclass
class Resultado:
    """O que uma sonda devolve para UM projeto num tick."""
    projeto: str
    itens: list = field(default_factory=list)
    avisos: list = field(default_factory=list)      # do projeto (órfão, linha ignorada, aba faltando…)
    inativo: str = ""                               # motivo, quando o loop existe mas não opera (comunidade desligada)
    leituras: int = 0                               # chamadas à planilha/API neste tick (NFR7)
    segundos: float = 0.0
    erro: str = ""                                  # a sonda não conseguiu ler (Google fora, etc.)
    extra: dict = field(default_factory=dict)       # resumo para a tela (fila, cobertura…), sem segredo
    dados_de: str | None = None                     # 06.1 (R2-02): itens do cache = a hora da última leitura BOA
