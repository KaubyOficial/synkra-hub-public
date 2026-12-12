# -*- coding: utf-8 -*-
"""registro.py — story 01.1. Carrega e valida o registro de loops (`loops/*.yaml`).

O registro é o contrato do autopilot: o orquestrador dispara pelo que está aqui e a UI desenha o que está
aqui. Por isso ele é recusado INTEIRO se uma regra falhar (todas as falhas listadas de uma vez), como
`comando.registry` faz com o canais.yaml.

Arquivos (em `loops/`):
  _global.yaml          limites, modos, raízes, flags do claude -p, motores
  _acoes.yaml           as ações nomeadas (FR17)
  _<modelo>.yaml        modelos de loop (um loop que se repete: `{modelo: _<modelo>, slug: ...}`)
  <projeto>.yaml        um projeto: um loop completo (`etapas:`) ou uma instância de modelo

Uso:
    python -m autopilot.registro --check
"""
from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass
from pathlib import Path

import yaml

RAIZ_HUB = Path(__file__).resolve().parent.parent
LOOPS = RAIZ_HUB / "loops"

ATORES = ("codigo", "ia", "humano", "terceiro")
MODOS = ("autonomo", "observar", "pausado")
TIPOS_ACAO = ("ia", "codigo", "humano_botao")
#: nomes simbólicos de link — a URL é resolvida na hora de mostrar (nunca vai para JSON/SQLite: NFR3)
LINKS = ("planilha", "doc_roteiro", "doc_postagem", "outline", "faktencheck", "painel", "painel_projeto", "aba_shorts",
         "aba_comunidade", "studio")
PLACEHOLDERS = ("slug", "codigo", "pasta", "n", "linha", "fala", "workspace", "flags", "titulo", "sessao", "url", "politica")
#: condições de disparo (`quando:` de uma etapa, Épico 02 · 02.4). Nome fora daqui = erro no --check.
#:   espera_min: N         o item está na etapa há pelo menos N minutos (dá tempo a quem encadeia por fora)
CONDICOES = ("espera_min",)
ESCOPOS = ("item", "projeto")
#: Épico 05 · 05.5: projeto pausado = card com a nota de retomada; sem sonda e sem etapas de verdade
TIPO_PAUSADO = "pausado"

_PH_RE = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)\}")


class RegistroInvalido(ValueError):
    def __init__(self, erros: list):
        self.erros = list(erros)
        super().__init__("registro de loops inválido:\n" + "\n".join(f"  - {e}" for e in self.erros))


class PlaceholderInvalido(KeyError):
    pass


# ── placeholders ──────────────────────────────────────────────────────────────────────────────────────
def placeholders(texto) -> set:
    """Os nomes `{x}` de um texto (ou de todos os textos de um dict/lista)."""
    if isinstance(texto, dict):
        return set().union(*(placeholders(v) for v in texto.values())) if texto else set()
    if isinstance(texto, (list, tuple)):
        return set().union(*(placeholders(v) for v in texto)) if texto else set()
    return set(_PH_RE.findall(texto)) if isinstance(texto, str) else set()


def resolver(texto, valores: dict):
    """A ÚNICA função que troca placeholders. Nome fora de PLACEHOLDERS ou sem valor = PlaceholderInvalido.
    Aceita str, dict ou lista (resolve recursivamente)."""
    if isinstance(texto, dict):
        return {k: resolver(v, valores) for k, v in texto.items()}
    if isinstance(texto, (list, tuple)):
        return [resolver(v, valores) for v in texto]
    if not isinstance(texto, str):
        return texto

    def troca(m):
        nome = m.group(1)
        if nome not in PLACEHOLDERS:
            raise PlaceholderInvalido(f"placeholder desconhecido {{{nome}}} em {texto!r}")
        if valores.get(nome) is None:
            raise PlaceholderInvalido(f"placeholder {{{nome}}} sem valor em {texto!r}")
        return str(valores[nome])

    return _PH_RE.sub(troca, texto)


# ── modelo ────────────────────────────────────────────────────────────────────────────────────────────
@dataclass(frozen=True)
class Etapa:
    id: str
    rotulo: str
    ator: str | None                    # None só em etapa `fim`
    agentes: tuple = ()
    acao: str | None = None
    gate: dict | None = None            # {instrucao, links[], botoes[]}
    proximo: tuple = ()
    fim: bool = False
    observa: str = ""                   # ia/codigo que outro sistema roda (o autopilot só lê)
    espera: str = ""                    # terceiro: o que se espera
    sub_loop: str = ""                  # "" = loop principal; "short" = sub-loop do short
    fonte: str = ""                     # Épico 05: de onde o estado desta etapa sai (arquivo/função/coluna)
    quem: str = ""                      # de quem é a etapa, em português ("a sócia", "você, fora do PC")
    nota: str = ""                      # observação para a tela ("roda na sessão com você")
    quando: tuple = ()                  # condições de disparo (CONDICOES): ("narracao_nao_comecou",
                                        # ("espera_min", 60)) — todas precisam valer
    auto_botao: str = ""                # Épico 09: gate humano em que «automático» vale = o botão (de `gate.botoes`) que
                                        # o dono aceita deixar apertar sozinho. Só quem escreve o YAML liga isto (segurança)

    def to_json(self) -> dict:
        return {"id": self.id, "rotulo": self.rotulo, "ator": self.ator, "agentes": list(self.agentes),
                "acao": self.acao, "gate": self.gate, "proximo": list(self.proximo), "fim": self.fim,
                "observa": self.observa, "espera": self.espera, "sub_loop": self.sub_loop,
                "auto_botao": self.auto_botao,
                "quando": [list(q) if isinstance(q, tuple) else q for q in self.quando],
                "fonte": self.fonte, "quem": self.quem, "nota": self.nota}


@dataclass(frozen=True)
class Loop:
    projeto: str
    tipo: str
    sonda: str
    modo: str
    slug: str = ""
    modelo: str = ""
    etapas: tuple = ()                  # Etapa, na ordem do arquivo (principal, depois sub-loops)
    nota: str = ""                      # tipo pausado: por que está pausado e desde quando (05.5)
    doc_retomada: str = ""              # tipo pausado: o doc que diz como retomar (caminho a partir do workspace)

    def etapa(self, eid: str) -> Etapa:
        for e in self.etapas:
            if e.id == eid:
                return e
        raise KeyError(f"{self.projeto}: etapa {eid!r} não existe no loop")

    def tem(self, eid: str) -> bool:
        return any(e.id == eid for e in self.etapas)

    @property
    def ids(self) -> tuple:
        return tuple(e.id for e in self.etapas)


@dataclass(frozen=True)
class Registro:
    globais: dict
    acoes: dict
    loops: dict                         # projeto -> Loop (ordem dos arquivos)
    raizes: dict                        # já resolvidas
    pasta: Path = LOOPS

    def loop(self, projeto: str) -> Loop:
        if projeto not in self.loops:
            raise KeyError(f"projeto {projeto!r} não está no registro ({', '.join(self.loops)})")
        return self.loops[projeto]

    def valores_base(self) -> dict:
        """Os placeholders que não dependem de item."""
        return {**self.raizes, "flags": self.globais.get("claude_flags", "")}


# ── leitura ───────────────────────────────────────────────────────────────────────────────────────────
def _ler_yaml(arq: Path, erros: list):
    try:
        dados = yaml.safe_load(arq.read_bytes().decode("utf-8"))
    except (OSError, UnicodeDecodeError, yaml.YAMLError) as exc:
        erros.append(f"{arq.name}: não deu para ler ({exc})")
        return None
    if not isinstance(dados, dict):
        erros.append(f"{arq.name}: o topo tem de ser um mapa (chave: valor)")
        return None
    return dados


def _resolver_raizes(raizes: dict, erros: list) -> dict:
    out = {}
    pendentes = dict(raizes)
    for _ in range(len(pendentes) + 1):
        for k, v in list(pendentes.items()):
            faltam = placeholders(v) - set(out)
            if not faltam:
                caminho = _PH_RE.sub(lambda m: out[m.group(1)], str(v))
                # caminho relativo conta a partir da raiz do repositório (nunca um caminho absoluto da sua máquina no YAML)
                out[k] = caminho if Path(caminho).is_absolute() else str((RAIZ_HUB / caminho).resolve())
                del pendentes[k]
    for k, v in pendentes.items():
        erros.append(f"_global.yaml: raizes.{k} = {v!r} depende de raiz que não existe "
                     f"({', '.join(sorted(placeholders(v) - set(out)))})")
    return out


def _validar_global(g: dict, erros: list) -> dict:
    if not isinstance(g.get("tick_segundos"), int) or g["tick_segundos"] <= 0:
        erros.append("_global.yaml: tick_segundos tem de ser inteiro > 0")
    lim = g.get("limites") or {}
    for k in ("ia_total", "codigo_por_projeto"):
        if not isinstance(lim.get(k), int) or lim[k] < 1:
            erros.append(f"_global.yaml: limites.{k} tem de ser inteiro ≥ 1")
    modos = g.get("modos")
    if not isinstance(modos, dict) or not modos:
        erros.append("_global.yaml: falta `modos` (projeto: autonomo|observar|pausado)")
        g["modos"] = {}
    else:
        for p, m in modos.items():
            if m not in MODOS:
                erros.append(f"_global.yaml: modos.{p} = {m!r} — use {' | '.join(MODOS)}")
    so = g.get("so_itens")
    if so is not None:
        if not isinstance(so, dict):
            erros.append("_global.yaml: so_itens tem de ser `projeto: [item, …]`")
            g["so_itens"] = {}
        else:
            for p, lst in so.items():
                if p not in (g.get("modos") or {}):
                    erros.append(f"_global.yaml: so_itens.{p} — projeto fora de `modos`")
                if not isinstance(lst, list) or not lst or not all(isinstance(x, str) and x for x in lst):
                    erros.append(f"_global.yaml: so_itens.{p} tem de ser lista não vazia de nomes de item "
                                 "(ex.: [A.001]; apague a chave para liberar o projeto todo)")
    raizes = g.get("raizes") or {}
    if not raizes.get("workspace"):
        erros.append("_global.yaml: falta raizes.workspace")
    fresco = g.get("fresco_min", 15)
    if not isinstance(fresco, (int, float)) or fresco < 0:
        erros.append("_global.yaml: fresco_min tem de ser número ≥ 0")
    if not isinstance(g.get("motores", []), list):
        erros.append("_global.yaml: motores tem de ser uma lista")
        g["motores"] = []
    return _resolver_raizes(raizes, erros)


def _validar_acoes(acoes: dict, erros: list) -> None:
    for nome, a in acoes.items():
        onde = f"_acoes.yaml: {nome}"
        if not isinstance(a, dict):
            erros.append(f"{onde}: tem de ser um mapa")
            continue
        tipo = a.get("tipo")
        if tipo not in TIPOS_ACAO:
            erros.append(f"{onde}: tipo {tipo!r} — use {' | '.join(TIPOS_ACAO)}")
            continue
        if tipo in ("ia", "codigo"):
            for k in ("comando", "cwd"):
                if not a.get(k):
                    erros.append(f"{onde}: ação {tipo} sem `{k}`")
            if not isinstance(a.get("timeout_min"), (int, float)) or a["timeout_min"] <= 0:
                erros.append(f"{onde}: ação {tipo} sem `timeout_min` > 0")
            if a.get("escopo", "item") not in ESCOPOS:
                erros.append(f"{onde}: escopo {a.get('escopo')!r} — use {' | '.join(ESCOPOS)}")
        else:
            modos = [k for k in ("comando", "http", "local") if a.get(k)]
            if len(modos) != 1:
                erros.append(f"{onde}: botão precisa de exatamente um de comando | http | local (tem: "
                             f"{', '.join(modos) or 'nenhum'})")
            if a.get("http") and not re.match(r"^(GET|POST|PUT|DELETE) \S+$", a["http"]):
                erros.append(f"{onde}: http tem de ser 'MÉTODO url'")
            if a.get("valores") is not None and not isinstance(a["valores"], dict):
                erros.append(f"{onde}: valores tem de ser um mapa (campo: valor padrão)")
            for c in a.get("campos") or []:
                if c not in PLACEHOLDERS:
                    erros.append(f"{onde}: campo {c!r} não é placeholder conhecido")
        dep = a.get("depois")
        if dep is not None:
            if dep not in acoes:
                erros.append(f"{onde}: depois = {dep!r}, ação que não existe")
            elif (acoes[dep] or {}).get("tipo") not in ("ia", "codigo"):
                erros.append(f"{onde}: depois = {dep!r} tem de ser uma ação ia ou codigo")
        for ph in sorted(placeholders({k: a.get(k) for k in ("comando", "cwd", "http", "corpo")}) - set(PLACEHOLDERS)):
            erros.append(f"{onde}: placeholder desconhecido {{{ph}}}")


def _agentes(lista, onde: str, agentes_dir: Path | None, motores: set, erros: list) -> tuple:
    out = []
    for a in lista or []:
        if not isinstance(a, str) or not a:
            erros.append(f"{onde}: agente vazio ou não-texto")
        elif a in motores:
            out.append(a)
        elif agentes_dir is not None and not (agentes_dir / f"{a}.md").is_file():
            erros.append(f"{onde}: agente {a!r} não existe em .claude/agents/ nem em `motores`")
        else:
            out.append(a)
    return tuple(dict.fromkeys(out))


def _etapa(d, onde: str, sub_loop: str, acoes: dict, agentes_dir, motores, erros: list) -> Etapa | None:
    if not isinstance(d, dict) or not isinstance(d.get("id"), str) or not d["id"]:
        erros.append(f"{onde}: etapa sem `id`")
        return None
    eid = d["id"]
    onde = f"{onde} › {eid}"
    fim = bool(d.get("fim"))
    ator = d.get("ator")
    gate = d.get("gate")
    acao = d.get("acao")
    if fim:
        if ator or acao or gate:
            erros.append(f"{onde}: etapa `fim` não tem ator, ação nem gate")
        ator = None
    elif ator is None:
        erros.append(f"{onde}: etapa sem ator")
    elif ator not in ATORES:
        erros.append(f"{onde}: ator {ator!r} fora de {' | '.join(ATORES)}")
    if not fim and ator in ("ia", "codigo"):
        if not acao and not d.get("observa"):
            erros.append(f"{onde}: etapa {ator} sem `acao` (ou `observa`, quando outro sistema a roda)")
    if not fim and ator == "humano" and not (isinstance(gate, dict) and gate.get("instrucao")):
        erros.append(f"{onde}: etapa humano sem `gate.instrucao`")
    if not fim and ator == "terceiro" and not (d.get("espera") or gate):
        erros.append(f"{onde}: etapa terceiro sem `espera` (o que se espera)")
    if acao is not None:
        a = acoes.get(acao)
        if a is None:
            erros.append(f"{onde}: acao {acao!r} não existe em _acoes.yaml")
        elif a.get("tipo") != ator:
            erros.append(f"{onde}: acao {acao!r} é do tipo {a.get('tipo')!r}, mas a etapa é {ator!r}")
    if gate is not None:
        if not isinstance(gate, dict):
            erros.append(f"{onde}: gate tem de ser um mapa")
            gate = None
        else:
            for ln in gate.get("links") or []:
                if ln not in LINKS:
                    erros.append(f"{onde}: link {ln!r} desconhecido ({', '.join(LINKS)})")
            for b in gate.get("botoes") or []:
                if b not in acoes:
                    erros.append(f"{onde}: gate.botoes tem {b!r}, ação que não existe")
                elif acoes[b].get("tipo") != "humano_botao":
                    erros.append(f"{onde}: gate.botoes tem {b!r}, que não é ação humano_botao")
            gate = {"instrucao": gate.get("instrucao", ""), "links": list(gate.get("links") or []),
                    "botoes": list(gate.get("botoes") or [])}
    quando = _quando(d.get("quando"), onde, ator, acao, erros)
    for k in ("fonte", "quem", "nota"):
        if d.get(k) is not None and not isinstance(d.get(k), str):
            erros.append(f"{onde}: `{k}` tem de ser texto")
    auto_botao = d.get("auto_botao")
    if auto_botao is not None:
        if fim or ator != "humano" or not isinstance(gate, dict):
            erros.append(f"{onde}: `auto_botao` só vale em etapa humano com gate (é o botão que o automático aperta)")
            auto_botao = None
        elif not isinstance(auto_botao, str) or auto_botao not in gate.get("botoes", []):
            erros.append(f"{onde}: auto_botao = {auto_botao!r} tem de ser um dos `gate.botoes` desta etapa")
            auto_botao = None
    prox = d.get("proximo")
    prox = tuple(prox) if isinstance(prox, list) else ((prox,) if prox else ())
    return Etapa(id=eid, rotulo=str(d.get("rotulo") or eid), ator=ator,
                 agentes=_agentes(d.get("agentes"), onde, agentes_dir, motores, erros),
                 acao=acao, gate=gate, proximo=prox, fim=fim, observa=str(d.get("observa") or ""),
                 espera=str(d.get("espera") or ""), sub_loop=sub_loop, quando=quando,
                 fonte=str(d.get("fonte") or "").strip(), quem=str(d.get("quem") or "").strip(),
                 nota=str(d.get("nota") or "").strip(), auto_botao=str(auto_botao or ""))


def _quando(bruto, onde: str, ator, acao, erros: list) -> tuple:
    """`quando:` = lista de condições (texto, ou `{espera_min: N}`). Só faz sentido em etapa com `acao`."""
    if bruto is None:
        return ()
    if not acao:
        erros.append(f"{onde}: `quando` só vale em etapa com `acao` (é condição de disparo)")
        return ()
    out = []
    for q in bruto if isinstance(bruto, list) else [bruto]:
        if isinstance(q, str) and q in CONDICOES and q != "espera_min":
            out.append(q)
        elif isinstance(q, dict) and len(q) == 1 and next(iter(q)) == "espera_min":
            v = q["espera_min"]
            if not isinstance(v, (int, float)) or v < 0:
                erros.append(f"{onde}: quando.espera_min tem de ser número ≥ 0")
            else:
                out.append(("espera_min", float(v)))
        else:
            erros.append(f"{onde}: condição {q!r} desconhecida ({', '.join(CONDICOES)}; espera_min = "
                         f"{{espera_min: N}})")
    return tuple(out)


def _encadear(lista: list) -> list:
    """`proximo` implícito = a etapa seguinte da MESMA lista (a última sem `proximo` fica sem saída)."""
    out = []
    for i, e in enumerate(lista):
        if not e.proximo and not e.fim and i + 1 < len(lista):
            e = Etapa(**{**e.__dict__, "proximo": (lista[i + 1].id,)})
        out.append(e)
    return out


def _conferir_grafo(projeto: str, etapas: list, erros: list) -> None:
    ids = [e.id for e in etapas]
    for eid in sorted({i for i in ids if ids.count(i) > 1}):
        erros.append(f"{projeto}: etapa {eid!r} repetida")
    por_id = {e.id: e for e in etapas}
    for e in etapas:
        for p in e.proximo:
            if p not in por_id:
                erros.append(f"{projeto} › {e.id}: proximo = {p!r}, etapa que não existe")
    if not any(e.fim for e in etapas):
        erros.append(f"{projeto}: o loop não tem etapa `fim` (o item nunca sai)")
    # toda etapa não-fim tem de alcançar uma etapa fim (senão é ciclo sem saída ou beco)
    alcanca = {e.id for e in etapas if e.fim}
    mudou = True
    while mudou:
        mudou = False
        for e in etapas:
            if e.id not in alcanca and any(p in alcanca for p in e.proximo):
                alcanca.add(e.id)
                mudou = True
    for e in etapas:
        if e.id not in alcanca:
            erros.append(f"{projeto} › {e.id}: ciclo sem saída — daqui não se chega a nenhuma etapa `fim`")


def _montar_loop(projeto: str, dados: dict, modelos: dict, globais: dict, acoes: dict,
                 agentes_dir, erros: list) -> Loop | None:
    modelo_nome = dados.get("modelo", "")
    slug = dados.get("slug", "")
    if modelo_nome:
        modelo = modelos.get(modelo_nome)
        if modelo is None:
            erros.append(f"{projeto}.yaml: modelo {modelo_nome!r} não existe (loops/{modelo_nome}.yaml)")
            return None
        base = {**modelo, **{k: v for k, v in dados.items() if k not in ("modelo",)}}
    else:
        base = dados
    tipo = base.get("tipo")
    if not tipo:
        erros.append(f"{projeto}.yaml: falta `tipo`")
    modo = (globais.get("modos") or {}).get(projeto)
    if tipo == TIPO_PAUSADO:
        return _montar_pausado(projeto, base, modelo_nome, modo, erros)
    if not base.get("sonda"):
        erros.append(f"{projeto}.yaml: falta `sonda`")
    if modo is None:
        erros.append(f"{projeto}: projeto sem `modo` no _global.yaml › modos")
    motores = set(globais.get("motores") or [])
    principal = [x for x in (_etapa(d, f"{projeto}", "", acoes, agentes_dir, motores, erros)
                             for d in base.get("etapas") or []) if x]
    if not principal:
        erros.append(f"{projeto}: loop sem etapas")
    todas = _encadear(principal)
    for nome, sub in (base.get("sub_loops") or {}).items():
        etapas_sub = [x for x in (_etapa(d, f"{projeto} › {nome}", nome, acoes, agentes_dir, motores, erros)
                                  for d in (sub or {}).get("etapas") or []) if x]
        todas += _encadear(etapas_sub)
    _conferir_grafo(projeto, todas, erros)
    # 05.6: um loop de verdade também pode ficar pausado — o mapa fica pronto para a retomada, e o
    # card cinza precisa da nota e do doc de retomada, como os do tipo pausado
    for k in ("nota", "doc_retomada"):
        if base.get(k) is not None and not isinstance(base.get(k), str):
            erros.append(f"{projeto}.yaml: `{k}` tem de ser texto")
        elif modo == "pausado" and not (base.get(k) or "").strip():
            erros.append(f"{projeto}: modo pausado sem `{k}` no {projeto}.yaml (o card cinza mostra por que e como retomar)")
    return Loop(projeto=projeto, tipo=tipo or "", sonda=base.get("sonda") or "", modo=modo or "pausado",
                slug=slug, modelo=modelo_nome, etapas=tuple(todas),
                nota=str(base.get("nota") or "").strip(), doc_retomada=str(base.get("doc_retomada") or "").strip())


def _montar_pausado(projeto: str, base: dict, modelo_nome: str, modo, erros: list) -> Loop | None:
    """05.5: `{modelo: _pausado, nota, doc_retomada}`. Uma etapa `fim` só (o mapa desenha um nó), sem sonda."""
    onde = f"{projeto}.yaml"
    for k in ("nota", "doc_retomada"):
        if not isinstance(base.get(k), str) or not base[k].strip():
            erros.append(f"{onde}: projeto pausado sem `{k}` (texto)")
    if modo is None:
        erros.append(f"{projeto}: projeto sem `modo` no _global.yaml › modos")
    elif modo != "pausado":
        erros.append(f"{projeto}: tipo pausado exige `modos.{projeto}: pausado` (retomar = um loop de verdade, "
                     f"ver {base.get('doc_retomada') or 'o doc de retomada'})")
    if base.get("sonda") not in (None, "nenhuma"):
        erros.append(f"{onde}: projeto pausado não tem sonda (use `sonda: nenhuma` ou apague a chave)")
    brutas = base.get("etapas") or [{"id": "pausado", "rotulo": "Pausado", "fim": True}]
    etapas = []
    for d in brutas:
        if not isinstance(d, dict) or not d.get("id") or not d.get("fim") or set(d) - {"id", "rotulo", "fim"}:
            erros.append(f"{onde}: projeto pausado só tem etapa `fim` ({{id, rotulo, fim: true}})")
            continue
        etapas.append(Etapa(id=d["id"], rotulo=str(d.get("rotulo") or d["id"]), ator=None, fim=True))
    return Loop(projeto=projeto, tipo=TIPO_PAUSADO, sonda="nenhuma", modo=modo or "pausado", modelo=modelo_nome,
                etapas=tuple(etapas), nota=str(base.get("nota") or "").strip(),
                doc_retomada=str(base.get("doc_retomada") or "").strip())


def carregar(pasta: Path | None = None, *, agentes_dir: Path | None = ..., ) -> Registro:
    """Lê e valida tudo. `agentes_dir` = onde conferir os agentes (padrão: `<workspace>/.claude/agents`; None = não confere)."""
    pasta = Path(pasta or LOOPS)
    erros: list = []
    if not pasta.is_dir():
        raise RegistroInvalido([f"a pasta {pasta} não existe"])
    g_arq, a_arq = pasta / "_global.yaml", pasta / "_acoes.yaml"
    globais = _ler_yaml(g_arq, erros) if g_arq.is_file() else erros.append("falta loops/_global.yaml")
    acoes = _ler_yaml(a_arq, erros) if a_arq.is_file() else erros.append("falta loops/_acoes.yaml")
    if not globais or acoes is None:
        raise RegistroInvalido(erros or ["_global.yaml ou _acoes.yaml vazio"])
    raizes = _validar_global(globais, erros)
    _validar_acoes(acoes, erros)
    if agentes_dir is ...:
        agentes_dir = Path(raizes.get("workspace", "")) / ".claude" / "agents"
    modelos, projetos = {}, {}
    for arq in sorted(pasta.glob("*.yaml")):
        if arq.name in ("_global.yaml", "_acoes.yaml"):
            continue
        dados = _ler_yaml(arq, erros)
        if dados is None:
            continue
        (modelos if arq.stem.startswith("_") else projetos)[arq.stem] = dados
    loops = {}
    for projeto, dados in projetos.items():
        lp = _montar_loop(projeto, dados, modelos, globais, acoes, agentes_dir, erros)
        if lp:
            loops[projeto] = lp
    for p in globais.get("modos") or {}:
        if p not in projetos:
            erros.append(f"_global.yaml: modos.{p} — projeto sem arquivo loops/{p}.yaml")
    if erros:
        raise RegistroInvalido(erros)
    return Registro(globais=globais, acoes=acoes, loops=loops, raizes=raizes, pasta=pasta)


def tabela(reg: Registro) -> str:
    linhas = [f"{'projeto':<24} {'tipo':<11} {'modo':<9} {'etapas':>6} {'gates':>5}  ações"]
    for p, lp in reg.loops.items():
        gates = sum(1 for e in lp.etapas if e.ator == "humano")
        acoes = sorted({e.acao for e in lp.etapas if e.acao})
        linhas.append(f"{p:<24} {lp.tipo:<11} {lp.modo:<9} {len(lp.etapas):>6} {gates:>5}  {', '.join(acoes)}")
    return "\n".join(linhas)


def _main(argv=None) -> int:
    from .console import utf8
    utf8()
    ap = argparse.ArgumentParser(prog="python -m autopilot.registro", description=__doc__.split("\n")[1])
    ap.add_argument("--check", action="store_true", help="valida o registro e imprime a tabela")
    ap.add_argument("--pasta", type=Path, default=None)
    args = ap.parse_args(argv)
    try:
        reg = carregar(args.pasta)
    except RegistroInvalido as exc:
        print(f"🔴 {exc}", file=sys.stderr)
        return 1
    print(tabela(reg))
    print(f"✅ registro válido: {len(reg.loops)} projeto(s), {len(reg.acoes)} ação(ões)")
    return 0


if __name__ == "__main__":
    sys.exit(_main())
