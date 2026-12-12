# -*- coding: utf-8 -*-
"""pessoas.py — story 08.5. DE QUEM é cada item que espera gente: a função única `dono_do_item`.

A regra é a do §4.7 do épico 08 — o PADRÃO do registro. O épico 09 (story 09.1) põe por cima a TROCA de dono por
etapa (tabela `donos` da nuvem; abaixo, «a troca»): sem linha na tabela vale exatamente o que está listado aqui.

  1. etapa `fim`                                   → `maquina` (ninguém espera)
  2. item PARADO                                   → `person_a`   (parada é sempre dele, mesmo na etapa da Sam)
  3. job vivo do autopilot no item                 → `maquina` (a máquina ainda trabalha)
  4. etapa `humano`                                → `person_a`   (o apelido em `quem` NÃO tira uma etapa humana dele)
  5. etapa `terceiro` com `quem`:
       · `quem` cita o apelido de uma pessoa       → essa pessoa (`person_b` para «a sócia»)
       · `quem` de mais ninguém                    → `terceiro`
     etapa `terceiro` sem `quem` (a data chegar, a vez na fila) → `maquina`
  6. etapa `ia`/`codigo` (com ou sem `quem`)       → `maquina` (o `quem` ali é de quem acompanha, não de quem espera)

`it.dele` e `it.de_terceiro` (modelo.py) são DERIVADOS daqui: `dele` = `dono_do_item(it) == "person_a"` e `de_terceiro` =
`dono in ("person_b", "terceiro")`. Com a tabela `donos` vazia isso é EXATAMENTE o que as duas propriedades diziam antes do
épico 09 (o teste `test_donos` compara com a regra congelada): o inbox, o `python -m autopilot inbox` e os números do hub
local não mudam.

A TROCA (épico 09 · 09.1, tabela `donos`, uma linha por `(projeto, etapa)`; sem linha = o padrão acima; apagar a linha =
voltar ao padrão). Os 4 comportamentos:

  dono        `dono_do_item` devolve         quem recebe                                   o sistema faz
  person_a/person_b a pessoa                       «Esperando você» dela, com o gate             espera o clique/a prova; NÃO dispara
  terceiro    `terceiro`                     ninguém até o prazo (09.3 cobra)              NÃO dispara
  auto        `maquina`                      ninguém enquanto anda; parou → `responsavel`  o daemon dispara a `acao` (modo manda)

  · `auto` só vale em etapa que tem o que disparar: `acao` no registro ou `auto_botao` no YAML. Em outra etapa a linha é
    IGNORADA (vale o padrão) e `python -m autopilot donos` a lista como inválida — nunca dispara.
  · item PARADO com troca: vai para a pessoa dona; dono `terceiro`/`auto` → o `responsavel` (sem troca: `person_a`, como antes).
  · etapa de máquina (ia/codigo) postada numa pessoa/terceiro: sem job vivo o item ESPERA a pessoa (a máquina não o roda).

Onde mora a troca: `_TROCAS` (este módulo), trocado por inteiro por `usar_donos` — o trabalhador da nuvem (a cada tick,
baixa a tabela) e `donos.sincronizar_do_disco` (a última cópia, `estado/donos.json`) são quem chama. Nenhum `if` espalhado.

De onde vêm os apelidos. A tabela `pessoas` do Supabase tem `apelidos` (é o que o site lê para saber quem entrou), mas esta
função roda no PC, que funciona sem rede e sem Supabase. Por isso a fonte para a regra é a constante `PESSOAS` AQUI, e o
trabalhador da nuvem CONFERE a tabela contra ela a cada subida (`diferencas`) e escreve uma linha no `daemon.log` se as
duas divergirem — não há uma segunda cópia que se afaste em silêncio.
"""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

#: `pessoas.json` na raiz do repositório: a ÚNICA lista de pessoas (o site lê o mesmo arquivo). Trocar nomes/ids ali; as
#: migrations do Supabase (`supabase/migrations/0002`) repetem os ids em `check (...)` e o teste de contrato confere.
ARQUIVO_PESSOAS = Path(__file__).resolve().parent.parent / "pessoas.json"
_CONFIG = json.loads(ARQUIVO_PESSOAS.read_bytes().decode("utf-8"))

#: as pessoas que recebem pendência. Chave = a que o inbox sobe (`dono`). `apelidos` = como o REGISTRO as chama em `quem`.
#: O nome é o `pessoas.nome` do Supabase (o site casa a conta que entrou com a chave pelo primeiro nome, sem e-mail).
PESSOAS: dict = {p["id"]: {"nome": p["nome"], "apelidos": tuple(p.get("apelidos", ()))} for p in _CONFIG["pessoas"]}
#: a pessoa dona das etapas `humano` e das paradas (a 1ª do arquivo, salvo `principal`)
PRINCIPAL: str = _CONFIG.get("principal") or next(iter(PESSOAS))
#: os valores que `dono_do_item` devolve
DONOS = (*PESSOAS, "terceiro", "maquina")
#: dono que conta como «espera gente» (tudo menos `maquina`)
DONOS_COM_GENTE = (*PESSOAS, "terceiro")
#: os valores de `dono` que a tabela `donos` aceita (`auto` = «automático»; no `dono_do_item` vira `maquina`)
DONOS_DA_TABELA = (*PESSOAS, "terceiro", "auto")
#: a pessoa a quem vai a parada de uma etapa trocada para `terceiro`/`auto` quando a linha não diz (a de antes do épico 09)
RESPONSAVEL_PADRAO = PRINCIPAL


def normalizar(texto) -> str:
    """Sem acento, minúsculas, só letras/dígitos separados por um espaço («o narrador (freelancer)» → «o narrador freelancer»)."""
    s = unicodedata.normalize("NFKD", str(texto or ""))
    s = "".join(c for c in s if not unicodedata.combining(c)).casefold()
    return " ".join(re.findall(r"[a-z0-9]+", s))


def casa_apelido(quem, apelido) -> bool:
    """O apelido inteiro aparece DENTRO de `quem`, em palavras inteiras («a sócia» casa «o narrador (freelancer) e a sócia»
    e «a sócia»; não casa «a sóciada» nem «sem sócia»). Sem acento nem caixa."""
    a, q = normalizar(apelido), normalizar(quem)
    if not a or not q:
        return False
    return f" {a} " in f" {q} "


def pessoa_do_quem(quem, pessoas: dict | None = None) -> str | None:
    """A pessoa cujo apelido está em `quem`, ou None. Duas pessoas citadas = a primeira na ordem de `PESSOAS`."""
    for chave, p in (pessoas or PESSOAS).items():
        if any(casa_apelido(quem, ap) for ap in p["apelidos"]):
            return chave
    return None


def dono_da_etapa(ator, quem="", fim=False, pessoas: dict | None = None) -> str:
    """O dono de uma ETAPA (o mapa mostra isto em cada nó): a regra sem as partes que dependem do item (parada, job vivo)."""
    if fim or ator is None:
        return "maquina"
    if ator == "humano":
        return PRINCIPAL
    if ator == "terceiro":
        if not (quem or "").strip():
            return "maquina"
        return pessoa_do_quem(quem, pessoas) or "terceiro"
    return "maquina"


# ── a troca de dono (épico 09 · 09.1) ─────────────────────────────────────────────────────────────────
#: `(projeto, etapa)` → a linha da tabela `donos` já limpa. Trocado POR INTEIRO (nunca mexido no lugar): quem lê o dicionário
#: que pegou nunca vê uma troca pela metade, mesmo com o fio da nuvem escrevendo ao mesmo tempo.
_TROCAS: dict = {}


def limpar_linha(linha, pessoas: dict | None = None) -> dict | None:
    """Uma linha da tabela `donos` (`projeto`, `etapa`, `dono`, `quem`, `prazo_dias`, `responsavel`, `atualizado_por`,
    `atualizado_em`) no formato que a regra usa, ou None se não dá para usar (sem chave, `dono` fora de `DONOS_DA_TABELA`).
    `responsavel` fora das pessoas conhecidas vira `RESPONSAVEL_PADRAO`; `prazo_dias` que não é inteiro > 0 vira None
    (= sem cobrança)."""
    if not isinstance(linha, dict):
        return None
    projeto, etapa = str(linha.get("projeto") or "").strip(), str(linha.get("etapa") or "").strip()
    dono = str(linha.get("dono") or "").strip()
    if not projeto or not etapa or dono not in DONOS_DA_TABELA:
        return None
    prazo = linha.get("prazo_dias")
    prazo = prazo if isinstance(prazo, int) and not isinstance(prazo, bool) and prazo > 0 else None
    resp = str(linha.get("responsavel") or "").strip()
    return {"projeto": projeto, "etapa": etapa, "dono": dono, "quem": str(linha.get("quem") or "").strip(),
            "prazo_dias": prazo, "responsavel": resp if resp in (pessoas or PESSOAS) else RESPONSAVEL_PADRAO,
            "atualizado_por": linha.get("atualizado_por"), "atualizado_em": linha.get("atualizado_em")}


def montar_trocas(linhas, pessoas: dict | None = None) -> dict:
    """`{(projeto, etapa): linha limpa}` das linhas da tabela; linha inutilizável é descartada, a última de uma chave vence."""
    out = {}
    for l in linhas or []:
        c = limpar_linha(l, pessoas)
        if c is not None:
            out[(c["projeto"], c["etapa"])] = c
    return out


def usar_donos(linhas, pessoas: dict | None = None) -> int:
    """Passa a valer ESTA lista de trocas (a tabela `donos` baixada, ou a última cópia). Lista vazia = o padrão do registro
    em tudo. Devolve quantas linhas serviram."""
    global _TROCAS
    novas = montar_trocas(linhas, pessoas)
    _TROCAS = novas
    return len(novas)


def trocas_ativas() -> dict:
    """As trocas que valem agora (`{(projeto, etapa): linha}`); o dicionário devolvido não deve ser alterado."""
    return _TROCAS


@dataclass(frozen=True)
class Efetivo:
    """O dono de uma ETAPA depois da troca. Tudo o que o mapa, o menu (09.2) e a cobrança (09.3) precisam saber."""
    projeto: str
    etapa: str
    dono: str                       # person_a | person_b | terceiro | maquina — o que `dono_da_etapa` devolveria para esta etapa
    padrao: str                     # o dono que o registro dá (sem troca)
    trocado: bool                   # há uma linha em `donos` que VALE para esta etapa
    escolha: str                    # o `dono` da linha (person_a|person_b|terceiro|auto) ou `padrao` quando não há troca
    quem: str                       # terceiro: com quem (da linha; senão o `quem` do registro)
    prazo_dias: int | None          # terceiro: dias parado até virar «Cobrar» (None = sem cobrança)
    responsavel: str                # quem cobra o terceiro / recebe a parada do automático / da etapa trocada
    pode_auto: bool                 # a etapa tem o que disparar (`acao` ou `auto_botao`): «automático» existe aqui
    invalido: str = ""              # a linha existe mas NÃO vale (motivo); a etapa fica no padrão
    atualizado_por: object = None
    atualizado_em: object = None


def efetivo_da_etapa(projeto: str, etapa: str, ator, quem="", fim=False, pode_auto: bool = False,
                     pessoas: dict | None = None, trocas: dict | None = None) -> Efetivo:
    """O dono efetivo de uma ETAPA: o padrão do registro (`dono_da_etapa`) ou, havendo linha em `donos` que valha, o dono
    trocado. `trocas` (padrão: as que valem agora, `trocas_ativas()`) é `{(projeto, etapa): linha limpa}`."""
    pessoas = pessoas or PESSOAS
    padrao = dono_da_etapa(ator, quem, fim, pessoas)
    linha = (_TROCAS if trocas is None else trocas).get((projeto, etapa))
    base = dict(projeto=projeto, etapa=etapa, dono=padrao, padrao=padrao, trocado=False, escolha=padrao,
                quem=(quem or "").strip(), prazo_dias=None, responsavel=RESPONSAVEL_PADRAO, pode_auto=bool(pode_auto))
    if linha is None:
        return Efetivo(**base)
    escolha = linha["dono"]
    motivo = ""
    if fim or ator is None:
        motivo = "etapa final (`fim`): ninguém espera nela, não tem dono para trocar"
    elif escolha == "auto" and not pode_auto:
        motivo = "«automático» não existe nesta etapa: ela não tem `acao` nem `auto_botao` no registro, nada a disparar"
    elif escolha not in ("terceiro", "auto") and escolha not in pessoas:
        motivo = f"a pessoa {escolha!r} não existe em autopilot/pessoas.py"
    if motivo:
        return Efetivo(**base, invalido=motivo, atualizado_por=linha.get("atualizado_por"),
                       atualizado_em=linha.get("atualizado_em"))
    efetivo = "maquina" if escolha == "auto" else escolha
    base.update(dono=efetivo, trocado=True, escolha=escolha, responsavel=linha["responsavel"],
                quem=(linha["quem"] or base["quem"]) if escolha == "terceiro" else "",
                prazo_dias=linha["prazo_dias"] if escolha == "terceiro" else None)
    return Efetivo(**base, atualizado_por=linha.get("atualizado_por"), atualizado_em=linha.get("atualizado_em"))


def efetivo_do_item(it, pessoas: dict | None = None, trocas: dict | None = None) -> Efetivo:
    """O `Efetivo` da etapa em que o item está (`it` já completado pelo registro)."""
    return efetivo_da_etapa(it.projeto, it.etapa, it.ator, it.quem, it.fim, getattr(it, "pode_auto", False),
                            pessoas, trocas)


def situacao_auto(modo: str, daemon_pausado: bool = False) -> str:
    """Etapa em «automático» DISPARA agora? "" = sim. Senão o motivo, na frase que o mapa mostra. O automático nunca passa
    por cima do modo do projeto nem do daemon pausado (nada aqui religa nada)."""
    if daemon_pausado:
        return "automático, mas não dispara: daemon pausado"
    if modo != "autonomo":
        return f"automático, mas não dispara: projeto em {modo}"
    return ""


# ── o prazo do terceiro (épico 09 · 09.3) ─────────────────────────────────────────────────────────────
#: o relógio do PC do Alex é o de Brasília (UTC−3, sem horário de verão desde 2019): é nele que se contam os dias parado
BRASILIA = timezone(timedelta(hours=-3))


def agora() -> datetime:
    """A hora de agora em Brasília. Os testes trocam esta função por um relógio fixo."""
    return datetime.now(BRASILIA)


def _momento(iso) -> datetime | None:
    """`it.desde` (ISO com ou sem fuso) como instante; sem fuso vale Brasília; ilegível = None."""
    try:
        d = datetime.fromisoformat(str(iso)) if iso else None
    except ValueError:
        return None
    if d is None:
        return None
    return d if d.tzinfo else d.replace(tzinfo=BRASILIA)


def dias_na_etapa(desde, agora_: datetime | None = None) -> int | None:
    """Quantos dias INTEIROS o item está na etapa (`desde` = quando entrou, o que o estado já guarda); None = sem `desde` legível."""
    d = _momento(desde)
    if d is None:
        return None
    return max(0, ((agora_ or agora()) - d).days)


def cobranca(it, ef: "Efetivo | None" = None, agora_: datetime | None = None) -> dict | None:
    """O item está com um TERCEIRO além do prazo? `{quem, dias, prazo_dias, responsavel}` ou None. Só vale para etapa TROCADA
    para `terceiro` COM `prazo_dias` (prazo vazio = sem cobrança, para sempre); item parado, com job vivo ou final nunca. Vence
    quando passou MAIS que `prazo_dias` dias inteiros de 24 h desde que entrou na etapa; anda de etapa = o `desde` recomeça e
    a cobrança some. Sem troca na tabela `donos` devolve sempre None (o inbox de antes do épico 09)."""
    ef = ef or efetivo_do_item(it)
    if not (ef.trocado and ef.escolha == "terceiro" and ef.prazo_dias) or it.fim or it.parada is not None:
        return None
    if (it.detalhe or {}).get("job"):
        return None
    d = _momento(it.desde)
    if d is None:
        return None
    passou = (agora_ or agora()) - d
    if passou <= timedelta(days=ef.prazo_dias):
        return None
    return {"quem": ef.quem, "dias": passou.days, "prazo_dias": ef.prazo_dias, "responsavel": ef.responsavel}


def dono_do_item(it, pessoas: dict | None = None, trocas: dict | None = None) -> str:
    """um id de `PESSOAS`, `terceiro` ou `maquina` (a ordem das regras está no topo do módulo). `it` é um `modelo.Item` já
    completado pelo registro (`completar`). Sem linha em `donos` para a etapa: a regra do épico 08, sem mudança."""
    if it.fim:
        return "maquina"
    ef = efetivo_do_item(it, pessoas, trocas)
    if it.parada is not None:
        if not ef.trocado:
            return PRINCIPAL
        return ef.dono if ef.dono in (pessoas or PESSOAS) else ef.responsavel
    if (it.detalhe or {}).get("job"):
        return "maquina"
    if cobranca(it, ef) is not None:             # 09.3: o terceiro passou do prazo — «Cobrar <quem>» é do responsável
        return ef.responsavel
    return ef.dono


def contar_por_dono(itens, pessoas: dict | None = None) -> dict:
    """`{<id de pessoa>…, terceiro}` — só os que esperam gente (a máquina não conta como pendência)."""
    c = {d: 0 for d in DONOS_COM_GENTE}
    for it in itens:
        d = dono_do_item(it, pessoas)
        if d in c:
            c[d] += 1
    return c


def diferencas(linhas, pessoas: dict | None = None) -> list:
    """Compara as linhas da tabela `pessoas` (`[{nome, apelidos}]`) com `PESSOAS`; devolve frases (vazio = iguais).
    Pessoa da tabela fora de `PESSOAS` NÃO é erro (um terceiro no futuro só não recebe pendência até entrar aqui); o que
    é erro é uma pessoa daqui sem linha na tabela, ou com apelidos diferentes."""
    out = []
    ref = pessoas or PESSOAS
    por_nome = {normalizar(str(l.get("nome", "")).split()[0] if str(l.get("nome", "")).split() else ""): l
                for l in linhas if isinstance(l, dict)}
    for chave, p in ref.items():
        linha = por_nome.get(normalizar(p["nome"]))
        if linha is None:
            out.append(f"{p['nome']} está em autopilot/pessoas.py e não está na tabela `pessoas` da nuvem")
            continue
        na_nuvem = sorted(normalizar(a) for a in (linha.get("apelidos") or []))
        aqui = sorted(normalizar(a) for a in p["apelidos"])
        if na_nuvem != aqui:
            out.append(f"{p['nome']}: apelidos na nuvem {na_nuvem} ≠ autopilot/pessoas.py {aqui} — a pendência dela sai "
                       f"pela tabela do PC; acerte um dos dois")
    return out
