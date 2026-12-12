# -*- coding: utf-8 -*-
"""respostas.py — 08.2. Os montadores das respostas da API do autopilot, num lugar só.

Antes da 08.2 eles eram funções DENTRO do `create_app` (FastAPI). Agora a API (`api/app.py`) e o trabalhador da nuvem
(`nuvem.py`) chamam as MESMAS funções — a nuvem nunca reimplementa regra nem fala HTTP com a API (decisão §4.1 do
épico 08). Nada aqui conhece FastAPI: o erro de "não achei" é `RespostaErro`, e quem serve HTTP o converte.

O que mora aqui: o `Contexto` (caminhos + registro em cache), os ajudantes de leitura (`links.json`, `daemon.json`),
a anotação dos itens, os arquivos de cada item e um `montar_*` por rota (`montar_inbox`, `montar_mapa`, …).
"""
from __future__ import annotations

import json
import re
import threading
from pathlib import Path
from typing import Optional
from urllib.parse import urlsplit

from . import config_global, donos, grafo, pendencias, registro, segredo, vista
from .daemon import daemon_vivo, ler_controle
from .estado import Estado, agora, linha_para_item
from .modelo import completar

RAIZ_HUB = Path(__file__).resolve().parent.parent
#: R3-5: botões que pedem confirmação (gastam: narração paga, montagem) e os que não se desfazem (nunca o principal)
PESADOS = frozenset({"trocar_titulo"})
PERIGOSOS = frozenset()
#: o que a tela mostra inline (outline, espinha, relatórios); o resto é "copiar caminho"
EXT_VISIVEL = (".md", ".txt", ".json")
MAX_ARQUIVO = 2 * 1024 * 1024


# ── .env do hub ───────────────────────────────────────────────────────────────────────────────────────

def ler_env(arq: Path) -> dict:
    out = {}
    try:
        for ln in arq.read_bytes().decode("utf-8").splitlines():
            s = ln.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            out[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass
    return out



# ── segredos fora das respostas ───────────────────────────────────────────────────────────────────────

def limpar_texto(s: str, segredos: list) -> str:
    """Tira sheet ID, senha/chave (dos `.env` e com cara de segredo) e caminho de credencial de um texto
    (log, tail, saída de botão). A regra mora em `segredo.redigir` (06.4: a mesma do log em disco)."""
    return segredo.redigir(s, list(segredos or ()) + segredo.valores_do_processo())



# ── contexto ──────────────────────────────────────────────────────────────────────────────────────────

class Contexto:
    """Caminhos + o registro em cache (recarregado quando um YAML de `loops/` muda)."""

    def __init__(self, *, pasta: Path, db: Path, loops: Path | None, pendencias_arq: Path | None,
                 global_yaml: Path | None, carregar_registro=None, segredos=None, workspace: Path | None = None):
        self.pasta, self.db, self.loops = Path(pasta), Path(db), loops
        self.pendencias_arq = pendencias_arq
        self.global_yaml = global_yaml or ((Path(loops) if loops else RAIZ_HUB / "loops") / "_global.yaml")
        self._carregar = carregar_registro or (lambda: registro.carregar(loops))
        self._reg, self._assin = None, None
        self._segredos_fn = segredos
        self._segredos: list | None = None
        self.workspace = workspace
        self.trava_botao = threading.Lock()
        self._travas_item: dict = {}

    def trava_do_item(self, projeto: str, item: str) -> threading.Lock:
        with self.trava_botao:
            return self._travas_item.setdefault((projeto, item), threading.Lock())

    def _assinatura(self):
        pasta = Path(self.loops) if self.loops else RAIZ_HUB / "loops"
        try:
            return tuple(sorted((p.name, p.stat().st_mtime_ns) for p in pasta.glob("*.yaml")))
        except OSError:
            return None

    def reg(self):
        a = self._assinatura()
        if self._reg is None or a != self._assin:
            try:
                self._reg = self._carregar()
                self._assin = a
            except registro.RegistroInvalido:
                if self._reg is None:
                    raise
        return self._reg

    def segredos(self) -> list:
        if self._segredos is None:
            try:
                self._segredos = list(self._segredos_fn()) if self._segredos_fn else []
            except Exception:                   # sem lista de ids: fica o regex da URL da planilha
                self._segredos = []
        return self._segredos

    def estado(self) -> Estado:
        return Estado(self.db)


# ── montagem das respostas ────────────────────────────────────────────────────────────────────────────

def _daemon_info(pasta: Path) -> dict:
    lock = daemon_vivo(pasta)
    st = {}
    try:
        st = json.loads((pasta / "daemon.json").read_bytes().decode("utf-8"))
    except (OSError, ValueError):
        pass
    ctl = ler_controle(pasta)
    return {"vivo": bool(lock), "pid": (lock or {}).get("pid"), "ultimo_tick": st.get("ultimo_tick"),
            "duracao_ms": st.get("duracao_ms"), "tick_segundos": st.get("tick_segundos"),
            "pausado": bool(ctl.get("pausado")), "pausado_por": ctl.get("por"), "pausado_quando": ctl.get("quando"),
            "jobs_vivos": len(st.get("jobs_vivos") or []), "erro": st.get("erro"),
            "ram_mb": st.get("ram_mb") if isinstance(st.get("ram_mb"), dict) else None,
            # épico 09: «donos: última cópia de 14:03, sem rede» quando a troca de dono não pôde ser baixada (None = tudo certo)
            "donos_aviso": donos.aviso_da_pasta(pasta) or None}


def _ator_efetivo(it) -> str | None:
    if it.rodando and not it.parada:
        return ((it.detalhe or {}).get("job") or {}).get("tipo") or it.ator
    return it.ator


def contagens(itens, reg=None) -> dict:
    c = {"total": 0, "humano": 0, "ia": 0, "codigo": 0, "terceiro": 0, "parados": 0, "fim": 0, "sem_dono": 0,
         "desconhecido": 0}
    for it in itens:
        c["total"] += 1
        if it.fim:
            c["fim"] += 1
        elif it.parada is not None:
            c["parados"] += 1
        elif it.desconhecido:                   # 06.1 (R2-08): sem leitura da fonte — não é "com a máquina"
            c["desconhecido"] += 1
        elif it.dele:
            c["humano"] += 1
        elif it.de_terceiro:                    # Épico 05: espera outra pessoa (a sócia) — não é "com a máquina"
            c["terceiro"] += 1
        elif vista.sem_dono(reg, it):           # 06.1 (R3-1): projeto em «só observar»: a máquina não toca nele
            c["sem_dono"] += 1
        else:
            a = _ator_efetivo(it)
            c[a if a in ("ia", "codigo", "terceiro") else "terceiro"] += 1
    return c


def _sem_privado(d: dict) -> dict:
    """O `to_json` já não leva URL; isto tira o caminho de log da parada do autopilot (vira `tem_log`)."""
    par = d.get("parada")
    if isinstance(par, dict) and "log" in par:
        par = {k: v for k, v in par.items() if k != "log"}
        par["tem_log"] = True
        d["parada"] = par
    return d


def _ler_links(pasta: Path) -> dict:
    try:
        return json.loads((pasta / "links.json").read_bytes().decode("utf-8"))
    except (OSError, ValueError):
        return {}


def _ler_bloqueios(pasta: Path) -> dict:
    """O motivo de cada item não ter disparado no último ciclo (o daemon grava em `daemon.json › bloqueios`,
    chave `<projeto>|<item>`). Daemon antigo sem a chave = {}."""
    try:
        b = json.loads((pasta / "daemon.json").read_bytes().decode("utf-8")).get("bloqueios")
    except (OSError, ValueError, AttributeError):
        return {}
    return b if isinstance(b, dict) else {}


#: portas que escutam na rede de casa (um painel local com `host: true` no Vite) — um link para elas
#: aberto do notebook/celular troca o 127.0.0.1 pelo endereço do PC; as outras só abrem no PC (06.1, R3-3)
PORTAS_NA_REDE: frozenset = frozenset()
_LOOPBACK = frozenset({"127.0.0.1", "localhost", "::1"})


def _eh_local(url: str) -> bool:
    try:
        return (urlsplit(url).hostname or "").lower() in _LOOPBACK
    except ValueError:
        return False


def _so_no_pc(url: str) -> bool:
    try:
        return _eh_local(url) and urlsplit(url).port not in PORTAS_NA_REDE
    except ValueError:
        return False


_PLANILHA_CAMINHO_RE = re.compile(r"/spreadsheets/d/([A-Za-z0-9_\-]+)(?:/[A-Za-z0-9_\-./]*)?")
_PLANILHA_PREFIXO = "https://docs.google.com/spreadsheets/d/"


def _planilha_do_google(url) -> str | None:
    """O id, se `url` é uma planilha do Google ESTRUTURALMENTE válida: https, host exatamente `docs.google.com` (sem usuário,
    senha nem porta), caminho `/spreadsheets/d/<id>[/…]` sem `..` nem `//`; query e fragmento (gid, range) livres. Senão `None`."""
    if not isinstance(url, str) or not url.startswith(_PLANILHA_PREFIXO):
        return None
    try:
        u = urlsplit(url)
        _ = u.port
    except ValueError:
        return None
    if (u.scheme != "https" or u.hostname != "docs.google.com" or u.username is not None or u.password is not None
            or u.port is not None or u.netloc != "docs.google.com"):
        return None
    if ".." in u.path or "//" in u.path:
        return None
    m = _PLANILHA_CAMINHO_RE.fullmatch(u.path)
    return m[1] if m else None


def _planilha_sem_outro_segredo(url: str, segredos, ids_de_planilha=(), origem=None) -> bool:
    """A exceção das planilhas é SÓ para o id: o resto da URL (caminho, query, fragmento) tem de passar INTACTO pelo
    `segredo.redigir` com todos os valores secretos conhecidos, e o id só pode ser protegido PORQUE é id de planilha.

    «Protegido por ser id de planilha» = o valor veio de uma variável `SPREADSHEET_ID` (de um `.env` ou do ambiente) ou do
    registro dos canais (`ids_de_planilha`), e NÃO veio também de uma credencial (API_KEY, TOKEN, SENHA…). O id vira o único valor
    conhecido que pode ser desconsiderado; todo o resto (inclusive o que o contém) continua mascarando e recusando. Decide-se pela
    origem do valor, nunca desligando a checagem."""
    id_ = _planilha_do_google(url)
    if id_ is None:
        return False
    planilhas, credenciais = origem if origem is not None else segredo.valores_por_origem_do_processo()
    planilhas = set(planilhas) | set(ids_de_planilha or ())
    resto = url[len(_PLANILHA_PREFIXO) + len(id_):]
    if limpar_texto(resto, segredos) != resto:
        return False
    # credenciais = tudo o que é conhecido, menos o que SÓ é id de planilha (uma credencial de verdade nunca sai da lista)
    conhecidos = set(segredos or ()) | set(segredo.valores_do_processo()) | set(credenciais)
    creds = {v for v in conhecidos if v not in planilhas or v in credenciais}
    return segredo.redigir(id_, list(creds)) == id_


def eh_planilha_do_google(url) -> bool:
    """`True` se é uma planilha do Google bem formada (a tela diz «o link ainda não foi enviado» em vez de pedir o
    endereço ao PC: o `abrir_link` recusa planilha, a tabela `links` é o único caminho dela)."""
    return _planilha_do_google(url) is not None


def link_pode_ir_para_a_nuvem(url, segredos=(), ids_de_planilha=(), origem=None) -> bool:
    """A ÚNICA regra de «este endereço pode morar na nuvem» (tabela `links`, 08.2). Pode: https PÚBLICO (as regras de
    `comandos.link_publico`: nada de http, localhost, 127.0.0.1, rede interna, caminho de disco, usuário/senha, mais de
    500 caracteres) E que o `segredo.redigir` não altere. Única exceção, estreita (a
    planilha abre online com o PC desligado): uma planilha do Google bem formada, que o `redigir` mascara só por causa do
    id (`_planilha_sem_outro_segredo`). O id existe apenas na tabela `links`: snapshot, comandos, log e `nuvem.json` seguem
    mascarando (o `segredo.py` não mudou). Mudar o destino de qualquer tipo de link é mexer SÓ aqui."""
    if not isinstance(url, str) or not url:
        return False
    from .comandos import link_publico            # import tardio: `comandos` importa este módulo
    if not link_publico(url)[0]:
        return False
    if limpar_texto(url, segredos) == url:
        return True
    return _planilha_sem_outro_segredo(url, segredos, ids_de_planilha, origem)


def so_abre_no_pc_online(url: str, segredos=()) -> bool:
    """A tabela `links` (08.2) não guarda esta URL e o `abrir_link` online também não a entrega: não é pública (http,
    localhost, rede de casa, caminho do PC) ou carrega um segredo. A tela diz «só no PC» (planilha bem formada NÃO cai
    aqui: ela abre pela tabela)."""
    # os `segredos` de quem chama aqui (a tela) são os ids de planilha (`ctx.segredos()`)
    return not link_pode_ir_para_a_nuvem(url, segredos, ids_de_planilha=segredos)


def _anotar(d: dict, it, *, reg, est, links_item: dict, bloqueios: dict, pausado: bool, pedidos: list,
            segredos=()) -> dict:
    """Os campos que a TELA precisa e o SQLite não guarda (06.1): que links abrem de verdade, o pedido dele na fila,
    os botões que dependem de uma sessão que não existe."""
    remotos = {n: u for n, u in (links_item or {}).items() if isinstance(u, str) and u.startswith(("http://", "https://"))}
    d["links_abriveis"] = sorted(remotos)                                       # R3-4: 404 nunca vira link
    d["links_so_pc"] = sorted(n for n, u in remotos.items() if _so_no_pc(u))   # R3-3
    # 08.5 (d): os que a nuvem não guarda («só abre no PC»: painel local, caminho do PC, rede interna, segredo)
    d["links_so_pc_online"] = sorted(n for n, u in remotos.items() if so_abre_no_pc_online(u, segredos))
    # 08.2: as planilhas abrem pela tabela `links`; o `abrir_link` as recusa, então sem linha na tabela a tela diz «ainda não enviado»
    d["links_planilha"] = sorted(n for n, u in remotos.items() if eh_planilha_do_google(u))
    lp = reg.loops.get(it.projeto)
    ped = next((p for p in pedidos if p["projeto"] == it.projeto and p["item"] == it.item), None)
    if ped is not None:                                                          # R3-6
        motivo = bloqueios.get(f"{it.projeto}|{it.item}") or ""
        if not motivo:
            if lp is not None and lp.modo != "autonomo":
                motivo = "o projeto está em «só observar»: nada roda até você ligar o modo autônomo em Ajustes"
            elif pausado:
                motivo = "o autopilot está pausado: ele pega quando você retomar"
            else:
                motivo = "o autopilot pega no próximo ciclo com vaga"
        d["pedido_aberto"] = {"id": ped["id"], "acao": ped["acao"], "criado": ped.get("criado"), "motivo": motivo}
    else:
        d["pedido_aberto"] = None
    sem = []                                                                     # R3-7
    if it.gate and it.gate.get("botoes"):
        for b in it.gate["botoes"]:
            dep = (reg.acoes.get(b) or {}).get("depois")
            if dep and "{sessao}" in str((reg.acoes.get(dep) or {}).get("comando") or ""):
                if not est.ultima_sessao(it.projeto, it.item, (it.detalhe or {}).get("linha")):
                    sem.append(b)
    d["botoes_sem_sessao"] = sem
    return d


def _jobs_casados(est, projeto: str, it, limite: int = 40) -> list:
    """Os jobs DESTE item (R2-06): pelo nome, ou pelo título gravado no job — a linha sozinha não basta (uma linha
    apagada acima desloca todo mundo e o título novo da linha 7 herdaria os jobs do antigo). `estado.casa_item` decide."""
    from .estado import casa_item
    linha, titulo = (it.detalhe or {}).get("linha"), (it.detalhe or {}).get("titulo")
    cols = {r[1] for r in est.db.execute("PRAGMA table_info(jobs)")}
    com_titulo = "titulo" in cols and titulo
    q = ("SELECT * FROM jobs WHERE projeto = ? AND (item = ?" + (" OR linha = ?" if linha is not None else "")
         + (" OR titulo = ?" if com_titulo else "") + ") ORDER BY id DESC LIMIT 1000")
    args = [projeto, it.item] + ([linha] if linha is not None else []) + ([titulo] if com_titulo else [])
    out = [dict(r) for r in est.db.execute(q, args)]
    return [j for j in out if casa_item(j, it.item, linha, titulo)][:limite]


def _antigo_e_deste(est, projeto: str, it, antigo: str) -> bool:
    """O histórico do nome de LINHA (`J.L12`) só entra na página do vídeo se um job daquele nome provar que era este
    título (job com o título gravado igual; job antigo sem título, na mesma linha). Sem prova, não mistura (R2-06)."""
    titulo, linha = (it.detalhe or {}).get("titulo"), (it.detalhe or {}).get("linha")
    jobs = [dict(r) for r in est.db.execute("SELECT * FROM jobs WHERE projeto = ? AND item = ?", (projeto, antigo))]
    if any(j.get("titulo") for j in jobs):
        return any(j.get("titulo") == titulo for j in jobs if j.get("titulo"))
    return any(j.get("linha") is not None and linha is not None and int(j["linha"]) == int(linha) for j in jobs)



ROTULOS_LINK = {"planilha": "Planilha", "doc_roteiro": "Doc do roteiro", "doc_postagem": "Doc de postagem",
                "outline": "Outline", "revisao": "Revisão do outline (espinha PT)", "faktencheck": "Conferência de verdade",
                "painel": "Painel", "painel_projeto": "Projeto no painel", "aba_shorts": "Aba SHORTS",
                "aba_comunidade": "Aba COMUNIDADE", "studio": "YouTube Studio", "fontes_pub": "Doc de fontes (público)",
                "roteiro_completo": "Roteiro completo (com auditoria)", "narrativa": "Relatório narrativo",
                "postagem_md": "Postagem (títulos, SEO)", "mp3": "Narração (MP3 completo)",
                "relatorio": "Relatório do cron"}


def _pasta_producao(reg, lp, it) -> Path | None:
    if not lp.slug or not it.codigo or not reg.raizes.get("producao"):
        return None
    video = it.codigo.rstrip(".").split("-S")[0]
    return Path(reg.raizes["producao"]) / lp.slug / video


def _arquivos(reg, lp, it, links: dict) -> list:
    """`arquivos[]` do §5: cada um só se existir. `abrir` = rota da API (redirect ou texto), nunca a URL crua."""
    out, vistos = [], set()
    base = f"/autopilot/itens/{it.projeto}/{it.item}"
    for nome, alvo in sorted((links or {}).items()):
        if not isinstance(alvo, str) or not alvo:
            continue
        if alvo.startswith(("http://", "https://")):
            out.append({"nome": nome, "rotulo": ROTULOS_LINK.get(nome, nome), "tipo": "link",
                        "abrir": f"/autopilot/abrir/{it.projeto}/{it.item}/{nome}"})
        else:
            p = Path(alvo)
            if p.exists():
                out.append(_arquivo_local(nome, p, base))
        vistos.add(nome)
    pasta = _pasta_producao(reg, lp, it)
    if pasta is not None and pasta.is_dir() and it.tipo == "video":
        fixos = {"roteiro_completo": pasta / "roteiro.completo.md", "narrativa": pasta / "narrativa.md",
                 "postagem_md": pasta / "postagem.md"}
        fks = sorted(pasta.glob("faktencheck*.md"))
        if fks and "faktencheck" not in vistos:
            fixos["faktencheck"] = fks[-1]
        mp3 = sorted((pasta / "narracao").glob("*.full.mp3")) if (pasta / "narracao").is_dir() else []
        if mp3:
            fixos["mp3"] = mp3[-1]
        for nome, p in fixos.items():
            if nome not in vistos and p.exists():
                out.append(_arquivo_local(nome, p, base))
                vistos.add(nome)
        fontes = pasta / "fontes.json"
        if fontes.exists() and "fontes_pub" not in vistos:
            try:
                if json.loads(fontes.read_bytes().decode("utf-8")).get("pub_url"):
                    out.append({"nome": "fontes_pub", "rotulo": ROTULOS_LINK["fontes_pub"], "tipo": "link",
                                "abrir": f"/autopilot/abrir/{it.projeto}/{it.item}/fontes_pub"})
            except (OSError, ValueError):
                pass
    return out


def _arquivo_local(nome: str, p: Path, base: str) -> dict:
    d = {"nome": nome, "rotulo": ROTULOS_LINK.get(nome, nome), "tipo": "arquivo", "caminho": str(p)}
    if p.suffix.lower() in EXT_VISIVEL:
        d["ver"] = f"{base}/arquivo/{nome}"
    return d


def _custo(job: dict) -> float | None:
    try:
        c = json.loads(job.get("custo_json") or "null")
    except ValueError:
        return None
    if isinstance(c, dict):
        v = c.get("total_cost_usd", c.get("custo"))
        return round(float(v), 4) if isinstance(v, (int, float)) else None
    return None


def _job_publico(j: dict, segredos: list) -> dict:
    return {"id": j["id"], "acao": j["acao"], "tipo": j.get("tipo"), "etapa": j.get("etapa"), "inicio": j.get("inicio"),
            "fim": j.get("fim"), "rc": j.get("rc"), "verificado": j.get("verificado"),
            "motivo": limpar_texto(j.get("motivo") or "", segredos) or None,
            "vivo": j.get("fim") is None and j.get("tipo") in ("ia", "codigo"), "tem_log": bool(j.get("log_path")),
            "custo_usd_equivalente": _custo(j), "por_pedido": j.get("pedido_id")}

# ── os montadores: UMA função por resposta da API ────────────────────────────────────────────────────
# 08.2: a API (FastAPI) e o trabalhador da nuvem (`nuvem.py`) chamam estas mesmas funções — a nuvem nunca
# reimplementa regra. Cada uma recebe o `Contexto` e um `Estado` JÁ ABERTO por quem chama (a API abre e fecha por
# pedido; o trabalhador abre no fio dele). Erro de "não achei" levanta `RespostaErro`; a API o transforma em
# `HTTPException` (o corpo e o status são os de sempre), o trabalhador o trata como "esta chave não existe agora".
class RespostaErro(Exception):
    """Um 404/413 de montagem. Mora aqui (não no FastAPI) para o trabalhador importar sem servidor web."""

    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


def _cache(ctx, est, cache=None):
    """`(registro, resultados do último tick)`. O trabalhador passa `cache` para ler o SQLite uma vez por envio."""
    if cache is not None:
        return cache
    reg = ctx.reg()
    donos.sincronizar_do_disco(ctx.pasta)        # épico 09: a última cópia da tabela `donos` (o hub local é outro processo)
    return reg, vista.resultados_do_cache(reg, est)


def _anotador(ctx, est, reg):
    links, bloq = _ler_links(ctx.pasta), _ler_bloqueios(ctx.pasta)
    pausado, pedidos = bool(ler_controle(ctx.pasta).get("pausado")), est.pedidos_abertos()
    segredos = ctx.segredos()
    return lambda d, it: _anotar(d, it, reg=reg, est=est, links_item=links.get(it.projeto, {}).get(it.item, {}),
                                 bloqueios=bloq, pausado=pausado, pedidos=pedidos, segredos=segredos)


def botoes_do_registro(reg) -> set:
    return {k for k, v in reg.acoes.items() if v.get("tipo") == "humano_botao"} | {"relancar"}


def montar_estado(ctx, est, cache=None) -> dict:
    """`GET /autopilot/estado`"""
    reg, res = _cache(ctx, est, cache)
    projetos = []
    for p, lp in reg.loops.items():
        r = res.get(p)
        itens = r.itens if r else []
        meus = [i for i in itens if i.dele]
        rodando = [{"item": i.item, "acao": (i.detalhe.get("job") or {}).get("acao"),
                    "tipo": (i.detalhe.get("job") or {}).get("tipo"), "etapa": i.etapa}
                   for i in itens if i.rodando]
        projetos.append({
            "id": p, "tipo": lp.tipo, "slug": lp.slug, "modo": lp.modo,
            "nota": lp.nota or None, "doc_retomada": lp.doc_retomada or None,
            "inativo": (r.inativo or None) if r else None, "erro": (r.erro or None) if r else None,
            "avisos": list(r.avisos) if r else [], "contagens": contagens(itens, reg), "rodando": rodando,
            "dados_de": (r.dados_de if r else None),
            # Épico 10 · 10.3: o aviso de ritmo do canal (o que falta publicar não cabe nos dias que restam). NÃO é pendência:
            # fica fora de toda contagem; o tick o põe em `extra.ritmo` (lista de {canal, texto}); ausente = sem aviso
            "ritmo": ((r.extra or {}).get("ritmo") or None) if r else None,
            "mais_antigo_dele": min((i.desde for i in meus if i.desde), default=None)})
    return {"versao": vista.VERSAO_CONTRATO, "gerado_em": vista.ultimo_tick(est) or agora(),
            "daemon": _daemon_info(ctx.pasta), "projetos": projetos}


def montar_inbox(ctx, est, cache=None) -> dict:
    """`GET /autopilot/inbox`"""
    reg, res = _cache(ctx, est, cache)
    # R2-02: a hora da LEITURA (o último tick), não a da consulta
    d = vista.inbox_json(reg, res, fonte="cache", gerado_em=vista.ultimo_tick(est) or agora())
    por_item = {(i.projeto, i.item): i for r in res.values() for i in r.itens}
    anotar = _anotador(ctx, est, reg)
    for g in d["grupos"]:
        g["modo"] = reg.loops[g["projeto"]].modo
        for e in g["etapas"]:
            e["itens"] = [_sem_privado(anotar(i, por_item[(g["projeto"], i["item"])])) for i in e["itens"]]
    return d


def montar_itens_do_projeto(ctx, est, projeto: str, cache=None) -> dict:
    """`GET /autopilot/projetos/{projeto}/itens`"""
    reg, res = _cache(ctx, est, cache)
    if projeto not in reg.loops:
        raise RespostaErro(404, f"projeto {projeto!r} não está no registro")
    if projeto not in res:
        return {"projeto": projeto, "modo": reg.loops[projeto].modo, "itens": [], "contagem": {}}
    d = vista.projeto_json(reg, projeto, res[projeto])
    por_item = {i.item: i for i in res[projeto].itens}
    anotar = _anotador(ctx, est, reg)
    d["itens"] = [_sem_privado(anotar(i, por_item[i["item"]])) for i in d["itens"]]
    return d


def montar_loop(ctx, est, projeto: str, cache=None) -> dict:
    """`GET /autopilot/projetos/{projeto}/loop` — o grafo já posicionado (nós, arestas, ramos, fichas) (04.1)."""
    reg, res = _cache(ctx, est, cache)
    if projeto not in reg.loops:
        raise RespostaErro(404, f"projeto {projeto!r} não está no registro")
    return {**grafo.grafo(reg, projeto, res, bool(_daemon_info(ctx.pasta).get("pausado"))), "gerado_em": agora()}


def montar_mapa(ctx, est, cache=None) -> dict:
    """`GET /autopilot/mapa` — um grafo por projeto + contagens (04.4)."""
    reg, res = _cache(ctx, est, cache)
    pausado = bool(_daemon_info(ctx.pasta).get("pausado"))
    projetos = []
    for p in reg.loops:
        g = grafo.grafo(reg, p, res, pausado)
        itens = [i for q in dict.fromkeys([p] + [r["projeto"] for r in g["ramos"]]) if q in res
                 for i in res[q].itens]
        meus = [i for i in itens if i.dele]
        projetos.append({**g, "contagens": contagens(itens, reg),
                         "mais_antigo_dele": min((i.desde for i in meus if i.desde), default=None),
                         # o motivo de um projeto não operar (o card cinza da 04.4 mostra)
                         "inativo": (res[p].inativo or None) if p in res else None})
    return {"gerado_em": agora(), "daemon": _daemon_info(ctx.pasta), "projetos": projetos}


def achar_item(ctx, est, projeto: str, item_id: str):
    reg = ctx.reg()
    lp = reg.loops.get(projeto)
    if lp is None:
        raise RespostaErro(404, f"projeto {projeto!r} não está no registro")
    for r in est.itens(projeto):
        if r["item"] == item_id:
            return reg, lp, completar(linha_para_item(r), lp)
    raise RespostaErro(404, f"{projeto} {item_id}: o item não está no último tick")


def montar_item(ctx, est, projeto: str, item_id: str) -> dict:
    """`GET /autopilot/itens/{projeto}/{item_id}`"""
    reg, lp, it = achar_item(ctx, est, projeto, item_id)
    linha = (it.detalhe or {}).get("linha")
    jobs = _jobs_casados(est, projeto, it, limite=40)
    hist = est.historico(projeto, it.item)
    if linha is not None and it.tipo == "video" and "." in it.item:
        titulo_antigo = f"{it.item.split('.')[0]}.L{linha}"   # o título antes de reservar o código
        if titulo_antigo != it.item and _antigo_e_deste(est, projeto, it, titulo_antigo):
            hist = [{**h, "item": titulo_antigo} for h in est.historico(projeto, titulo_antigo)] + hist
    seg = ctx.segredos()
    links = _ler_links(ctx.pasta).get(projeto, {}).get(it.item, {})
    d_item = _anotador(ctx, est, reg)(vista.item_json(reg, it), it)
    # R3-12: cada etapa diz o ramo (`short`, …): a página de um short mostra a linha do tempo do short
    return {"item": _sem_privado(d_item), "historico": hist,
            "jobs": [_job_publico(j, seg) for j in jobs],
            "arquivos": _arquivos(reg, lp, it, links),
            "marcas": est.marcas(projeto).get((projeto, it.item), {}),
            "etapas": [{"id": e, "rotulo": lp.etapa(e).rotulo, "ator": lp.etapa(e).ator,
                        "ramo": lp.etapa(e).sub_loop or ""} for e in lp.ids]}


def url_do_link(ctx, reg, lp, it, nome: str) -> str | None:
    """A URL do link `nome` do item (a que `/autopilot/abrir/{projeto}/{item}/{nome}` redireciona): `links.json` (escrito
    pelo daemon) ou, para `fontes_pub`, o `fontes.json` da pasta de produção. `None` = não há link para abrir. A rota
    `abrir` e o comando online `abrir_link` (08.3) chamam esta mesma função."""
    url = _ler_links(ctx.pasta).get(it.projeto, {}).get(it.item, {}).get(nome)
    if not url and nome == "fontes_pub":
        url = url_fontes_pub(reg, lp, it)
    return url


def url_fontes_pub(reg, lp, it) -> str | None:
    """O `pub_url` do `fontes.json` da pasta de produção do item (o Doc de fontes publicado), ou `None`."""
    pasta = _pasta_producao(reg, lp, it)
    try:
        url = json.loads((pasta / "fontes.json").read_bytes().decode("utf-8")).get("pub_url") if pasta else None
    except (OSError, ValueError, AttributeError):
        url = None
    return url if isinstance(url, str) and url else None


def achar_arquivo(ctx, est, projeto: str, item_id: str, nome: str) -> dict:
    """O `arquivos[]` do item que a tela pode ler inline (`ver`); 404 se não houver."""
    reg, lp, it = achar_item(ctx, est, projeto, item_id)
    links = _ler_links(ctx.pasta).get(projeto, {}).get(it.item, {})
    arq = next((a for a in _arquivos(reg, lp, it, links) if a["nome"] == nome and a.get("ver")), None)
    if arq is None:
        raise RespostaErro(404, f"{nome!r} não é um arquivo legível deste item")
    return arq


def ler_arquivo_e_bytes(ctx, arq: dict) -> tuple:
    """`(texto sem segredo, bytes crus)` de UMA leitura do arquivo de `achar_arquivo`. Os BYTES crus vêm da mesma leitura
    do texto (sem corrida entre os dois). 413 acima de 2 MB."""
    p = Path(arq["caminho"])
    if p.stat().st_size > MAX_ARQUIVO:
        raise RespostaErro(413, f"{p.name} tem mais de 2 MB — abra pelo caminho")
    dados = p.read_bytes()
    return limpar_texto(dados.decode("utf-8", errors="replace"), ctx.segredos()), dados


def ler_arquivo(ctx, arq: dict) -> str:
    """O texto do arquivo de `achar_arquivo`, sem segredo. 413 acima de 2 MB."""
    return ler_arquivo_e_bytes(ctx, arq)[0]


def montar_botoes(ctx) -> dict:
    """`GET /autopilot/botoes` — os botões do registro com os campos que a tela pede (`campos` sem valor padrão)."""
    reg = ctx.reg()
    out = {}
    for nome in sorted(botoes_do_registro(reg)):
        a = reg.acoes.get(nome) or {}
        padrao = set((a.get("valores") or {}).keys())
        out[nome] = {"campos": [c for c in a.get("campos") or [] if c not in padrao],
                     "escopo": nome in ("decisao", "decisao_politica"),
                     # R3-5: o que gasta (montagem, narração paga) ou não se desfaz pede confirmação
                     "pesado": bool(a.get("http")) or nome in PESADOS,
                     "perigoso": nome in PERIGOSOS,
                     "depois": a.get("depois")}
    return {"botoes": out}


def montar_agentes(ctx, est, projeto: Optional[str] = None) -> dict:
    """`GET /autopilot/agentes[?projeto=]`"""
    reg = ctx.reg()
    onde: dict = {}
    for p, lp in reg.loops.items():
        for eid in lp.ids:
            for ag in lp.etapa(eid).agentes or ():
                onde.setdefault(ag, set()).add((p, eid))
    motores = set(reg.globais.get("motores") or [])
    pasta_agentes = Path(reg.raizes["workspace"]) / ".claude" / "agents"
    vivos = est.jobs_vivos()
    paradas = est.paradas_abertas()
    ultimos = [dict(r) for r in est.db.execute(
        "SELECT * FROM jobs WHERE tipo IN ('ia','codigo') ORDER BY id DESC LIMIT 500")]
    out = []
    for ag, lugares in sorted(onde.items()):
        if projeto and not any(p == projeto for p, _ in lugares):
            continue
        tipo = ("motor" if ag in motores else
                "agente" if (pasta_agentes / f"{ag}.md").exists() else "outro")
        rodando = [{"projeto": j["projeto"], "item": j["item"], "etapa": j.get("etapa"), "desde": j.get("inicio"),
                    "acao": j["acao"]} for j in vivos if (j["projeto"], j.get("etapa")) in lugares]
        em_parada = [{"projeto": x["projeto"], "item": x["item"], "etapa": x["etapa"], "quando": x["quando"]}
                     for x in paradas if (x["projeto"], x["etapa"]) in lugares]
        ult = next((j for j in ultimos if (j["projeto"], j.get("etapa")) in lugares), None)
        out.append({
            "nome": ag, "tipo": tipo, "projetos": sorted({p for p, _ in lugares}),
            "etapas": sorted({e for _, e in lugares}),
            "estado": "rodando" if rodando else ("parada" if em_parada else "parado"),
            "rodando": rodando, "paradas": em_parada,
            "ultimo_job": ({"id": ult["id"], "projeto": ult["projeto"], "item": ult["item"], "acao": ult["acao"],
                            "inicio": ult.get("inicio"), "fim": ult.get("fim"), "rc": ult.get("rc"),
                            "custo_usd_equivalente": _custo(ult)} if ult else None)})
    return {"agentes": out, "gerado_em": agora()}


def montar_pendencias(ctx) -> dict:
    """`GET /autopilot/pendencias` (só leitura)"""
    return pendencias.ler(ctx.pendencias_arq)


def montar_config(ctx, senha_ligada: bool) -> dict:
    """`GET /autopilot/config` (`senha_ligada` = a API local tem `SYNKRA_TOKEN`)"""
    c = config_global.ler(ctx.global_yaml)
    return {**c, "pausado": bool(ler_controle(ctx.pasta).get("pausado")), "senha_ligada": bool(senha_ligada),
            "modos_validos": list(registro.MODOS)}
