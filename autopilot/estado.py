# -*- coding: utf-8 -*-
"""estado.py — story 01.6. O SQLite do autopilot: cache da tela + histórico, NUNCA fonte (NFR1).

Apagar `estado/autopilot.db` e rodar um tick reconstrói `itens` e `projetos` inteiros a partir das
fontes reais. `marcas` (ex.: `escrita_final_ok`, que nenhuma coluna da planilha refaz) tem backup JSON em
`estado/marcas-YYYY-MM-DD.json` (reescrito a cada marca) e é restaurada sozinha do mais novo quando o banco
nasce vazio. Desde o 06.2 o daemon também copia o banco inteiro uma vez por dia (`estado-backup/`, 7 dias; as
marcas também são espelhadas lá — fora de `estado/`, R2-12, para apagar `estado/` inteiro não as levar):
o banco novo traz de volta `historico`, os jobs terminados e as `paradas` da cópia mais nova — perde-se só o
que aconteceu depois dela. No Windows o banco aberto não pode ser apagado (PermissionError, medido): apagar =
parar o daemon e a API antes.

Épico 02: `jobs` é escrita pelo daemon (um job = uma ação disparada, ou um botão dele, `tipo = botao`),
`paradas` guarda as falhas do autopilot (Q7: sem retry; só `relancar` fecha) e `pedidos` guarda o `depois`
de um botão (ex.: `ajustes` → `roteiro_responder`), que o daemon consome no próximo tick com vaga.
O banco é aberto por mais de um processo (daemon + terminal): `busy_timeout` de 10 s.
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
from datetime import datetime
from pathlib import Path

from . import arquivo
from .modelo import Item

RAIZ_HUB = Path(__file__).resolve().parent.parent
PASTA_ESTADO = RAIZ_HUB / "estado"
#: cópias diárias do banco em `estado/backup/` (06.2)
BACKUPS_GUARDADOS = 7

ESQUEMA = """
CREATE TABLE IF NOT EXISTS itens (
  projeto TEXT NOT NULL, item TEXT NOT NULL, tipo TEXT NOT NULL, etapa TEXT NOT NULL, ator TEXT,
  codigo TEXT, detalhe_json TEXT NOT NULL DEFAULT '{}', avisos_json TEXT NOT NULL DEFAULT '[]',
  parada_json TEXT, links_json TEXT NOT NULL DEFAULT '[]', desde TEXT NOT NULL, atualizado TEXT NOT NULL,
  PRIMARY KEY (projeto, item)
);
CREATE TABLE IF NOT EXISTS historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT, projeto TEXT NOT NULL, item TEXT NOT NULL,
  de TEXT, para TEXT, quando TEXT NOT NULL, por TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS historico_item ON historico (projeto, item, id);
CREATE TABLE IF NOT EXISTS paradas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, projeto TEXT NOT NULL, item TEXT NOT NULL, etapa TEXT NOT NULL,
  quando TEXT NOT NULL, erro TEXT NOT NULL, log_path TEXT, relancada_em TEXT
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, projeto TEXT NOT NULL, item TEXT NOT NULL, acao TEXT NOT NULL,
  pid INTEGER, inicio TEXT NOT NULL, fim TEXT, rc INTEGER, log_path TEXT
);
CREATE TABLE IF NOT EXISTS pedidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, projeto TEXT NOT NULL, item TEXT NOT NULL, acao TEXT NOT NULL,
  valores_json TEXT NOT NULL DEFAULT '{}', criado TEXT NOT NULL, por TEXT NOT NULL DEFAULT '',
  consumido TEXT, job_id INTEGER
);
CREATE TABLE IF NOT EXISTS marcas (
  projeto TEXT NOT NULL, item TEXT NOT NULL, chave TEXT NOT NULL, valor TEXT NOT NULL, quando TEXT NOT NULL,
  PRIMARY KEY (projeto, item, chave)
);
CREATE TABLE IF NOT EXISTS projetos (
  projeto TEXT PRIMARY KEY, info_json TEXT NOT NULL, atualizado TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ticks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, inicio TEXT NOT NULL, segundos REAL NOT NULL, resumo_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ciclos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, inicio TEXT NOT NULL, segundos REAL NOT NULL, ws_mb REAL, pico_ws_mb REAL,
  privada_mb REAL, gc_ms REAL, jobs_vivos INTEGER NOT NULL DEFAULT 0, ia_vivos INTEGER NOT NULL DEFAULT 0,
  disparos INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS vinculos (
  chave TEXT PRIMARY KEY, titulo TEXT, codigo TEXT, quando TEXT NOT NULL
);
"""


COLUNAS_NOVAS = {
    "itens": [("links_json", "TEXT NOT NULL DEFAULT '[]'")],
    # tipo: ia | codigo | botao · linha: a linha da planilha (o item muda de ID quando o roteiro reserva o
    # código: K.L36 -> K.007) · assinatura: etapa + detalhe no disparo (para conferir que avançou) ·
    # verificado: quando o daemon conferiu o resultado contra a sonda seguinte
    "jobs": [("tipo", "TEXT NOT NULL DEFAULT 'codigo'"), ("linha", "INTEGER"), ("etapa", "TEXT"),
             ("assinatura", "TEXT"), ("argv_json", "TEXT"), ("cwd", "TEXT"), ("timeout_min", "REAL"),
             ("sessao", "TEXT"), ("custo_json", "TEXT"), ("resultado", "TEXT"), ("tail", "TEXT"),
             ("motivo", "TEXT"), ("verificado", "TEXT"), ("pedido_id", "INTEGER"),
             # a hora de criação do filho (FILETIME do Windows): um PID reaproveitado depois de um reboot
             # (explorer, Chrome, um editor) NÃO é o job — sem isto o timeout mataria a árvore errada
             ("pid_criado", "INTEGER"),
             # R2-06: o título da linha no disparo — casar por LINHA só com o mesmo título (uma linha apagada acima
             # desloca todo mundo e o título novo da linha 7 herdava o job do vídeo que subiu para a 6)
             ("titulo", "TEXT")],
    "paradas": [("acao", "TEXT"), ("rc", "INTEGER"), ("tail", "TEXT"), ("job_id", "INTEGER"), ("linha", "INTEGER"),
                ("titulo", "TEXT")],
    # R1-5: a etapa do item quando ele apertou o botão — pedido de etapa que já passou é descartado com o motivo
    "pedidos": [("etapa", "TEXT"), ("motivo", "TEXT")],
}


def agora() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _j(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True)


class EstadoJobs:
    """Os métodos do Épico 02 (jobs, paradas, pedidos), misturados no `Estado`."""

    # ── jobs ─────────────────────────────────────────────────────────────────────────────────────────
    def abrir_job(self, *, projeto, item, acao, tipo, linha=None, etapa=None, assinatura=None, argv=None,
                  cwd=None, timeout_min=None, log_path=None, pedido_id=None, inicio=None, titulo=None) -> int:
        cur = self.db.execute(
            "INSERT INTO jobs (projeto, item, acao, tipo, linha, etapa, assinatura, argv_json, cwd, timeout_min,"
            " log_path, pedido_id, inicio, titulo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (projeto, item, acao, tipo, linha, etapa, assinatura, _j(argv) if argv is not None else None, cwd,
             timeout_min, str(log_path) if log_path else None, pedido_id, inicio or agora(), titulo))
        self.db.commit()
        return int(cur.lastrowid)

    def abrir_botao(self, *, projeto, item, acao, linha=None, etapa=None, titulo=None, janela_s: float = 20,
                    inicio=None, teto_s: float = 600) -> tuple:
        """R1-4: o toque dele vira linha em `jobs` (fim NULL) ANTES do comando rodar, numa transação que conferiu
        o duplicado: mesmo botão no mesmo item ainda rodando, ou terminado COM SUCESSO há < `janela_s`. Serve CLI e API (e
        dois processos: o `BEGIN IMMEDIATE` serializa). Devolve (job_id, None) ou (None, job_duplicado).

        B-14/B-15 (EPIC 11): «ainda rodando» (`fim` vazio) só vale enquanto o toque é mais novo que o teto do botão
        (`teto_s`, o do `acoes._rodar`: 600 s); um mais velho é de um PC que caiu no meio e é fechado aqui como órfão
        (`rc = -1`, `verificado = 'orfao'`), em vez de barrar o botão para sempre. E um toque que FALHOU (`rc` ≠ 0) não
        é «o mesmo pedido»: quem re-clica ao ver o erro executa de novo."""
        inicio = inicio or agora()
        t0 = datetime.fromisoformat(inicio).timestamp()
        limite = datetime.fromtimestamp(t0 - janela_s).astimezone().isoformat(timespec="seconds")
        limite_teto = datetime.fromtimestamp(t0 - teto_s).astimezone().isoformat(timespec="seconds")
        self.db.commit()
        self.db.execute("BEGIN IMMEDIATE")
        try:
            self.db.execute(
                "UPDATE jobs SET fim = ?, rc = -1, verificado = 'orfao' WHERE projeto = ? AND item = ? AND acao = ?"
                " AND tipo = 'botao' AND fim IS NULL AND inicio < ?", (inicio, projeto, item, acao, limite_teto))
            dup = self.db.execute(
                "SELECT * FROM jobs WHERE projeto = ? AND item = ? AND acao = ? AND tipo = 'botao'"
                " AND (fim IS NULL OR (inicio >= ? AND rc = 0)) ORDER BY id DESC LIMIT 1",
                (projeto, item, acao, limite)).fetchone()
            if dup is not None:
                self.db.rollback()
                return None, dict(dup)
            cur = self.db.execute(
                "INSERT INTO jobs (projeto, item, acao, tipo, linha, etapa, inicio, titulo) VALUES (?,?,?,?,?,?,?,?)",
                (projeto, item, acao, "botao", linha, etapa, inicio, titulo))
            self.db.commit()
            return int(cur.lastrowid), None
        except BaseException:
            self.db.rollback()
            raise

    def fechar_botoes_orfaos(self, motivo_fim: str | None = None) -> int:
        """B-14: na subida do daemon, todo toque de botão sem `fim` é de uma execução que morreu junto (a deste PC não
        sobrevive ao daemon): `fim` agora, `rc = -1`, `verificado = 'orfao'`. Só `tipo = 'botao'` (os jobs de IA/código têm o
        PID e o próximo daemon os observa). Devolve quantos fechou."""
        cur = self.db.execute("UPDATE jobs SET fim = ?, rc = -1, verificado = 'orfao' WHERE tipo = 'botao' AND fim IS NULL",
                              (motivo_fim or agora(),))
        self.db.commit()
        return cur.rowcount

    def botoes_desde(self, projeto: str, item: str, desde: str) -> list:
        """Os toques dele que deram certo neste item depois de `desde` (a última leitura da sonda)."""
        return [dict(r) for r in self.db.execute(
            "SELECT * FROM jobs WHERE projeto = ? AND item = ? AND tipo = 'botao' AND rc = 0 AND fim IS NOT NULL"
            " AND fim >= ? ORDER BY id", (projeto, item, desde))]

    def sessoes_do_autopilot(self) -> set:
        """Os `session_id` dos `claude -p` do autopilot (a guarda de sessão manual não os confunde com ele)."""
        return {r[0] for r in self.db.execute("SELECT DISTINCT sessao FROM jobs WHERE sessao IS NOT NULL")}

    def atualizar_job(self, job_id: int, **campos):
        if not campos:
            return
        if "custo_json" in campos and not isinstance(campos["custo_json"], (str, type(None))):
            campos["custo_json"] = _j(campos["custo_json"])
        sets = ", ".join(f"{k} = ?" for k in campos)
        self.db.execute(f"UPDATE jobs SET {sets} WHERE id = ?", (*campos.values(), job_id))
        self.db.commit()

    def job(self, job_id: int) -> dict | None:
        r = self.db.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return dict(r) if r else None

    def jobs_vivos(self) -> list:
        """Jobs do daemon (ia/codigo) sem `fim`."""
        return [dict(r) for r in self.db.execute(
            "SELECT * FROM jobs WHERE fim IS NULL AND tipo IN ('ia', 'codigo') ORDER BY id")]

    def jobs_a_verificar(self) -> list:
        """Terminaram verdes e ainda não foram conferidos contra a sonda seguinte."""
        return [dict(r) for r in self.db.execute(
            "SELECT * FROM jobs WHERE fim IS NOT NULL AND verificado IS NULL AND tipo IN ('ia', 'codigo')"
            " ORDER BY id")]

    def jobs_do_item(self, projeto: str, item: str, linha: int | None = None, limite: int = 20) -> list:
        if linha is not None:
            q, a = ("SELECT * FROM jobs WHERE projeto = ? AND (item = ? OR linha = ?) ORDER BY id DESC LIMIT ?",
                    (projeto, item, linha, limite))
        else:
            q, a = "SELECT * FROM jobs WHERE projeto = ? AND item = ? ORDER BY id DESC LIMIT ?", (projeto, item, limite)
        return [dict(r) for r in self.db.execute(q, a)]

    def ultima_sessao(self, projeto: str, item: str, linha: int | None = None) -> str | None:
        """O `session_id` do último job de IA do item (para o `--resume` dos ajustes)."""
        for j in self.jobs_do_item(projeto, item, linha):
            if j["tipo"] == "ia" and j.get("sessao"):
                return j["sessao"]
        return None

    def ultimo_toque(self, projeto: str, item: str, linha: int | None = None) -> str | None:
        """Quando o autopilot (job ou botão) mexeu neste item por último (`fim`, ou `inicio` se vivo)."""
        js = self.jobs_do_item(projeto, item, linha, limite=1)
        return (js[0].get("fim") or js[0].get("inicio")) if js else None

    # ── paradas ──────────────────────────────────────────────────────────────────────────────────────
    def abrir_parada(self, *, projeto, item, etapa, erro, acao=None, rc=None, tail=None, log_path=None,
                     job_id=None, linha=None, quando=None, titulo=None) -> int:
        cur = self.db.execute(
            "INSERT INTO paradas (projeto, item, etapa, quando, erro, log_path, acao, rc, tail, job_id, linha, titulo)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (projeto, item, etapa, quando or agora(), erro, str(log_path) if log_path else None, acao, rc, tail,
             job_id, linha, titulo))
        self.db.commit()
        return int(cur.lastrowid)

    def paradas_abertas(self, projeto: str | None = None) -> list:
        q = "SELECT * FROM paradas WHERE relancada_em IS NULL" + (" AND projeto = ?" if projeto else "") + " ORDER BY id"
        return [dict(r) for r in self.db.execute(q, (projeto,) if projeto else ())]

    def parada_do_item(self, projeto: str, item: str, linha: int | None = None, titulo: str | None = None) -> dict | None:
        for p in self.paradas_abertas(projeto):
            if casa_item(p, item, linha, titulo):
                return p
        return None

    def relancar(self, parada_id: int, quando: str | None = None):
        self.db.execute("UPDATE paradas SET relancada_em = ? WHERE id = ?", (quando or agora(), parada_id))
        self.db.commit()

    def sobrepor_parada(self, projeto: str, item: str, parada: dict | None):
        """Põe (ou tira) a parada do autopilot no cache `itens` sem esperar o próximo tick."""
        self.db.execute("UPDATE itens SET parada_json = ? WHERE projeto = ? AND item = ?",
                        (_j(parada) if parada else None, projeto, item))
        self.db.commit()

    # ── pedidos (o `depois` de um botão) ─────────────────────────────────────────────────────────────
    def pedir(self, projeto: str, item: str, acao: str, valores: dict, por: str = "", etapa: str | None = None) -> int:
        cur = self.db.execute("INSERT INTO pedidos (projeto, item, acao, valores_json, criado, por, etapa)"
                              " VALUES (?,?,?,?,?,?,?)", (projeto, item, acao, _j(valores), agora(), por, etapa))
        self.db.commit()
        return int(cur.lastrowid)

    def pedido_aberto(self, projeto: str, item: str, acao: str) -> dict | None:
        """R3-6: o pedido ainda na fila desta ação neste item (um 2º toque não vira um 2º pedido)."""
        r = self.db.execute("SELECT * FROM pedidos WHERE consumido IS NULL AND projeto = ? AND item = ? AND acao = ?"
                            " ORDER BY id LIMIT 1", (projeto, item, acao)).fetchone()
        return dict(r) if r else None

    def pedidos_abertos(self) -> list:
        out = []
        for r in self.db.execute("SELECT * FROM pedidos WHERE consumido IS NULL ORDER BY id"):
            d = dict(r)
            d["valores"] = json.loads(d.pop("valores_json") or "{}")
            out.append(d)
        return out

    def consumir_pedido(self, pedido_id: int, job_id: int | None, motivo: str | None = None):
        self.db.execute("UPDATE pedidos SET consumido = ?, job_id = ?, motivo = ? WHERE id = ?",
                        (agora(), job_id, motivo, pedido_id))
        self.db.commit()

    def ligar_pedido(self, pedido_id: int, job_id: int):
        """O job que nasceu do pedido (o pedido já foi consumido ANTES do processo nascer)."""
        self.db.execute("UPDATE pedidos SET job_id = ? WHERE id = ?", (job_id, pedido_id))
        self.db.commit()

    # ── ciclos do daemon (RAM, para o soak 06.3) e vínculos do `so_itens` (R2-06) ───────────────────────
    def gravar_ciclo(self, *, inicio: str, segundos: float, ram: dict | None, gc_ms: float = 0.0, jobs_vivos: int = 0,
                     ia_vivos: int = 0, disparos: int = 0):
        ram = ram or {}
        self.db.execute("INSERT INTO ciclos (inicio, segundos, ws_mb, pico_ws_mb, privada_mb, gc_ms, jobs_vivos, ia_vivos,"
                        " disparos) VALUES (?,?,?,?,?,?,?,?,?)",
                        (inicio, round(segundos, 3), ram.get("ws"), ram.get("pico_ws"), ram.get("privada"), gc_ms,
                         jobs_vivos, ia_vivos, disparos))
        self.db.commit()

    def vinculo(self, chave: str) -> dict | None:
        r = self.db.execute("SELECT * FROM vinculos WHERE chave = ?", (chave,)).fetchone()
        return dict(r) if r else None

    def vincular(self, chave: str, *, titulo: str | None, codigo: str | None):
        self.db.execute("INSERT INTO vinculos (chave, titulo, codigo, quando) VALUES (?,?,?,?) ON CONFLICT(chave) DO "
                        "UPDATE SET titulo = COALESCE(excluded.titulo, vinculos.titulo), codigo = COALESCE("
                        "excluded.codigo, vinculos.codigo)", (chave, titulo, codigo, agora()))
        self.db.commit()


_NOME_DE_LINHA = re.compile(r"^[A-Z]+\.L\d+$")


def casa_item(x: dict, item: str, linha, titulo) -> bool:
    """Um job/parada (`x`) é deste item? Pelo nome; senão pelo TÍTULO gravado (o título A.L1 virou A.006);
    a linha sozinha só para registro antigo, sem título (R2-06: linha apagada acima desloca todo mundo).
    Nome de LINHA (`A.L1`) não basta: depois do deslocamento, outro título se chama A.L1 — aí o título decide."""
    if x.get("item") == item:
        if not (_NOME_DE_LINHA.match(item or "") and x.get("titulo") and titulo and x["titulo"] != titulo):
            return True
        return False
    if x.get("titulo"):
        return bool(titulo) and x["titulo"] == titulo
    return linha is not None and x.get("linha") is not None and int(x["linha"]) == int(linha)


class Estado(EstadoJobs):
    def __init__(self, caminho: Path | str | None = None):
        self.caminho = Path(caminho) if caminho else PASTA_ESTADO / "autopilot.db"
        self.pasta = self.caminho.parent
        self.pasta.mkdir(parents=True, exist_ok=True)
        novo = not self.caminho.exists()
        self.db = sqlite3.connect(str(self.caminho), timeout=10)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA busy_timeout=10000")
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(ESQUEMA)
        self._migrar()
        self.db.commit()
        self.restaurado_de = self._restaurar_marcas() if novo else None
        self.historico_restaurado_de = self._restaurar_historico() if novo else None

    def fechar(self):
        self.db.close()

    def _migrar(self):
        """Colunas que nasceram depois do banco (o banco é apagável, mas não precisa ser apagado)."""
        for tabela, novas in COLUNAS_NOVAS.items():
            cols = {r[1] for r in self.db.execute(f"PRAGMA table_info({tabela})")}
            for nome, tipo in novas:
                if nome not in cols:
                    self.db.execute(f"ALTER TABLE {tabela} ADD COLUMN {nome} {tipo}")

    # ── itens ────────────────────────────────────────────────────────────────────────────────────────
    def itens(self, projeto: str | None = None) -> list:
        q = "SELECT * FROM itens" + (" WHERE projeto = ?" if projeto else "") + " ORDER BY projeto, item"
        return [dict(r) for r in self.db.execute(q, (projeto,) if projeto else ())]

    def ultimas_etapas(self, projeto: str) -> dict:
        return {r["item"]: r["etapa"] for r in self.db.execute(
            "SELECT item, etapa FROM itens WHERE projeto = ?", (projeto,))}

    def gravar_resultado(self, res, quando: str | None = None) -> list:
        """Upsert dos itens de UM projeto. Mudança de etapa -> linha em `historico`. Item que sumiu da
        fonte sai de `itens` (com histórico `-> (saiu)`). Sonda com erro não apaga nada: fica o último
        estado conhecido. Devolve [(item, de, para)]."""
        quando = quando or agora()
        mudancas = []
        info = {"avisos": res.avisos, "inativo": res.inativo, "erro": res.erro, "leituras": res.leituras,
                "segundos": round(res.segundos, 2), "extra": res.extra}
        self.db.execute("INSERT INTO projetos (projeto, info_json, atualizado) VALUES (?, ?, ?) "
                        "ON CONFLICT(projeto) DO UPDATE SET info_json = excluded.info_json, "
                        "atualizado = excluded.atualizado", (res.projeto, _j(info), quando))
        if res.erro:
            self.db.commit()
            return mudancas
        antes = {r["item"]: dict(r) for r in self.db.execute(
            "SELECT * FROM itens WHERE projeto = ?", (res.projeto,))}
        vistos = set()
        for it in res.itens:
            vistos.add(it.item)
            velho = antes.get(it.item)
            # R2-06: o título na fila se chama pela LINHA (J.L16). Outro título na mesma linha (ele apagou uma linha
            # acima) é OUTRO item: não herda o `desde` nem o histórico do anterior
            outro_titulo = bool(velho) and it.tipo == "titulo" and (
                json.loads(velho.get("detalhe_json") or "{}").get("titulo") != (it.detalhe or {}).get("titulo"))
            if velho and velho["etapa"] == it.etapa and not outro_titulo:
                desde = velho["desde"]
            else:
                desde = (it.desde or quando) if not outro_titulo else quando
                de = None if outro_titulo else (velho["etapa"] if velho else None)
                mudancas.append((it.item, de, it.etapa))
                self.db.execute("INSERT INTO historico (projeto, item, de, para, quando, por) VALUES (?,?,?,?,?,?)",
                                (res.projeto, it.item, de, it.etapa, quando,
                                 "sonda (outro título na linha)" if outro_titulo else "sonda"))
            it.desde = desde
            self.db.execute(
                "INSERT INTO itens (projeto, item, tipo, etapa, ator, codigo, detalhe_json, avisos_json, parada_json,"
                " links_json, desde, atualizado) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(projeto, item) DO UPDATE"
                " SET tipo=excluded.tipo, etapa=excluded.etapa, ator=excluded.ator, codigo=excluded.codigo,"
                " detalhe_json=excluded.detalhe_json, avisos_json=excluded.avisos_json,"
                " parada_json=excluded.parada_json, links_json=excluded.links_json, desde=excluded.desde,"
                " atualizado=excluded.atualizado",
                (res.projeto, it.item, it.tipo, it.etapa, it.ator, it.codigo, _j(it.detalhe), _j(it.avisos),
                 _j(it.parada) if it.parada else None, _j(it.nomes_de_link()), desde, quando))
        for item, velho in antes.items():
            if item not in vistos:
                mudancas.append((item, velho["etapa"], None))
                self.db.execute("DELETE FROM itens WHERE projeto = ? AND item = ?", (res.projeto, item))
                self.db.execute("INSERT INTO historico (projeto, item, de, para, quando, por) VALUES (?,?,?,?,?,?)",
                                (res.projeto, item, velho["etapa"], "(saiu)", quando, "sonda"))
        self.db.commit()
        return mudancas

    def projeto_info(self, projeto: str) -> dict | None:
        r = self.db.execute("SELECT info_json, atualizado FROM projetos WHERE projeto = ?", (projeto,)).fetchone()
        return {**json.loads(r["info_json"]), "atualizado": r["atualizado"]} if r else None

    def historico(self, projeto: str, item: str) -> list:
        return [dict(r) for r in self.db.execute(
            "SELECT de, para, quando, por FROM historico WHERE projeto = ? AND item = ? ORDER BY id",
            (projeto, item))]

    def gravar_tick(self, inicio: str, segundos: float, resumo: dict):
        self.db.execute("INSERT INTO ticks (inicio, segundos, resumo_json) VALUES (?,?,?)",
                        (inicio, segundos, _j(resumo)))
        self.db.commit()

    # ── marcas ───────────────────────────────────────────────────────────────────────────────────────
    @property
    def pasta_backup(self) -> Path:
        """`synkra-hub/estado-backup/` — FORA de `estado/` (R2-12: apagar `estado/` inteiro para "reconstruir do
        zero" levava junto as marcas que nenhuma fonte refaz: escrita_final_ok, short_descartado, «vi»)."""
        return self.pasta.parent / "estado-backup"

    def _mudar_marcas(self, sql: str, args: tuple):
        """Muda e grava o backup DENTRO da mesma transação de escrita (R1-12: CLI e API marcando juntos — o backup
        do último a escrever tinha de ter as marcas dos dois; com o `BEGIN IMMEDIATE` o outro espera)."""
        self.db.commit()
        self.db.execute("BEGIN IMMEDIATE")
        try:
            self.db.execute(sql, args)
            self._gravar_backup_marcas(self._todas_marcas())
            self.db.commit()
        except BaseException:
            self.db.rollback()
            raise

    def marcar(self, projeto: str, item: str, chave: str, valor: str = "1", quando: str | None = None):
        self._mudar_marcas("INSERT INTO marcas (projeto, item, chave, valor, quando) VALUES (?,?,?,?,?) "
                           "ON CONFLICT(projeto, item, chave) DO UPDATE SET valor=excluded.valor, quando=excluded.quando",
                           (projeto, item, chave, str(valor), quando or agora()))

    def desmarcar(self, projeto: str, item: str, chave: str):
        self._mudar_marcas("DELETE FROM marcas WHERE projeto = ? AND item = ? AND chave = ?", (projeto, item, chave))

    def marcas(self, projeto: str | None = None) -> dict:
        """{(projeto, item): {chave: valor}}"""
        q = "SELECT * FROM marcas" + (" WHERE projeto = ?" if projeto else "")
        out = {}
        for r in self.db.execute(q, (projeto,) if projeto else ()):
            out.setdefault((r["projeto"], r["item"]), {})[r["chave"]] = r["valor"]
        return out

    def marcas_quando(self, projeto: str | None = None) -> dict:
        """{(projeto, item): {chave: quando}} — para quem precisa saber QUANDO a marca foi posta (o «vi» dos alertas
        dos alertas volta quando chega alerta mais novo que ele)."""
        q = "SELECT projeto, item, chave, quando FROM marcas" + (" WHERE projeto = ?" if projeto else "")
        out = {}
        for r in self.db.execute(q, (projeto,) if projeto else ()):
            out.setdefault((r["projeto"], r["item"]), {})[r["chave"]] = r["quando"]
        return out

    def _todas_marcas(self) -> list:
        return [dict(r) for r in self.db.execute(
            "SELECT projeto, item, chave, valor, quando FROM marcas ORDER BY projeto, item, chave")]

    def _gravar_backup_marcas(self, linhas: list, dia: str | None = None) -> Path:
        dia = dia or datetime.now().strftime("%Y-%m-%d")
        dados = json.dumps(linhas, ensure_ascii=False, indent=1).encode("utf-8")
        principal = self.pasta / f"marcas-{dia}.json"
        for pasta in (self.pasta, self.pasta_backup):
            try:
                pasta.mkdir(parents=True, exist_ok=True)
                arquivo.gravar(pasta / f"marcas-{dia}.json", dados)          # tmp + replace: nunca pela metade
            except OSError:
                pass                     # a marca vale mesmo sem o backup (o outro lugar e o de ontem ficam)
        return principal

    def backup_marcas(self, dia: str | None = None) -> Path:
        """`marcas-YYYY-MM-DD.json` em `estado/` E em `estado-backup/` (um por dia; o do dia é reescrito a cada
        mudança)."""
        return self._gravar_backup_marcas(self._todas_marcas(), dia)

    def _candidatos(self, padrao: str, pastas) -> list:
        """Arquivos de backup das pastas, do MAIS NOVO para o mais velho (o nome tem a data)."""
        achados = {}
        for pasta in pastas:
            for arq in Path(pasta).glob(padrao):
                achados.setdefault(arq.name, []).append(arq)
        return [a for nome in sorted(achados, reverse=True) for a in achados[nome]]

    def _restaurar_marcas(self) -> Path | None:
        """Do backup mais novo que LÊ (R1-12: o do dia truncado não pode esconder o de ontem, íntegro)."""
        for arq in self._candidatos("marcas-????-??-??.json", (self.pasta, self.pasta_backup)):
            try:
                linhas = json.loads(arq.read_bytes().decode("utf-8"))
                if not isinstance(linhas, list):
                    continue
                for m in linhas:
                    self.db.execute("INSERT OR REPLACE INTO marcas (projeto, item, chave, valor, quando) "
                                    "VALUES (?,?,?,?,?)", (m["projeto"], m["item"], m["chave"], m["valor"], m["quando"]))
            except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
                self.db.rollback()
                continue
            self.db.commit()
            return arq
        return None

    # ── cópia diária do banco (06.2, exercício 8) ────────────────────────────────────────────────────
    def snapshot(self, dia: str | None = None) -> Path:
        """`estado-backup/autopilot-YYYY-MM-DD.db` (fora de `estado/`, R2-12) pela API de backup do SQLite
        (consistente com o daemon escrevendo). Guarda os BACKUPS_GUARDADOS mais novos. O daemon chama no 1º
        ciclo e na virada do dia."""
        dia = dia or datetime.now().strftime("%Y-%m-%d")
        pasta = self.pasta_backup
        pasta.mkdir(parents=True, exist_ok=True)
        destino = pasta / f"autopilot-{dia}.db"
        tmp = destino.with_name(f"{destino.name}.{os.getpid()}.tmp")
        tmp.unlink(missing_ok=True)
        alvo = sqlite3.connect(str(tmp))
        try:
            self.db.backup(alvo)
        finally:
            alvo.close()
        arquivo.substituir(tmp, destino)
        for velho in sorted(pasta.glob("autopilot-????-??-??.db"))[:-BACKUPS_GUARDADOS]:
            velho.unlink(missing_ok=True)
        if self._todas_marcas():
            self.backup_marcas(dia)          # o espelho das marcas fora de `estado/` também é diário, não só na mudança
        return destino

    def _restaurar_historico(self) -> Path | None:
        """Banco novo + cópia diária = volta o que a fonte NÃO refaz: `historico` (as datas de etapa), os `jobs`
        (os toques dele, custo, sessão do /roteiro) e as `paradas` (aberta continua segurando o item: sem ela o
        daemon redispararia uma ação que falhou = retry escondido, Q7). Job SEM `fim` na cópia também volta
        (observação do R1, 06.1): "parar → apagar → religar" com um filho vivo não pode redisparar o item — o
        PID + hora de criação decidem no 1º ciclo (vivo = segue ocupando; morto = fecha como "daemon reiniciou").
        `itens`/`projetos` o próximo tick refaz. Cópia ilegível → tenta a anterior."""
        for copia in self._candidatos("autopilot-????-??-??.db", (self.pasta_backup, self.pasta / "backup")):
            try:
                velho = sqlite3.connect(f"file:{copia.as_posix()}?mode=ro", uri=True)
            except sqlite3.Error:
                continue
            try:
                # `marcas` também: a JSON (mais nova, restaurada antes) vence pelo INSERT OR IGNORE
                for tabela in ("historico", "jobs", "paradas", "marcas"):
                    novas = {r[1] for r in self.db.execute(f"PRAGMA table_info({tabela})")}
                    antigas = [r[1] for r in velho.execute(f"PRAGMA table_info({tabela})")]
                    cols = [c for c in antigas if c in novas]
                    if not cols:
                        continue
                    lista = ", ".join(cols)
                    linhas = velho.execute(f"SELECT {lista} FROM {tabela}").fetchall()
                    self.db.executemany(f"INSERT OR IGNORE INTO {tabela} ({lista}) VALUES "
                                        f"({', '.join('?' * len(cols))})", linhas)
            except sqlite3.Error:
                self.db.rollback()
                continue
            finally:
                velho.close()
            self.db.commit()
            return copia
        return None


def linha_para_item(r: dict) -> Item:
    """Uma linha de `itens` de volta para Item (sem ator/gate: o chamador completa pelo registro)."""
    return Item(projeto=r["projeto"], item=r["item"], tipo=r["tipo"], etapa=r["etapa"], codigo=r["codigo"] or "",
                detalhe=json.loads(r["detalhe_json"] or "{}"), avisos=json.loads(r["avisos_json"] or "[]"),
                parada=json.loads(r["parada_json"]) if r["parada_json"] else None, desde=r["desde"],
                links_nomes=json.loads(r.get("links_json") or "[]"))
