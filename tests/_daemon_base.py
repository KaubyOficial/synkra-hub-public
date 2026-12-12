# -*- coding: utf-8 -*-
"""Base dos testes do Épico 02: registro de exemplo (artigos + tarefas ligados), SQLite temporário, sonda
falsa (itens montados à mão) e programas falsos no lugar de `python …` e do `claude`.

Nenhum teste daqui chama o `claude` de verdade, uma fonte real, nem mata um PID que não seja filho do próprio teste.
"""
from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

from _base import TmpCase, registro_so
from autopilot import comando as cmd
from autopilot.estado import Estado
from autopilot.modelo import Item, Resultado, completar
from autopilot.tick import Tick, sobrepor

#: um `claude` falso: grava argv/cwd/ambiente e devolve o JSON do `--output-format json` que o teste pedir
CLAUDE_FALSO = r'''
import json, os, sys
from pathlib import Path
saida = Path(os.environ["AUTOPILOT_TESTE_SAIDA"])
saida.parent.mkdir(parents=True, exist_ok=True)
with open(saida, "a", encoding="utf-8") as f:
    f.write(json.dumps({"argv": sys.argv[1:], "cwd": os.getcwd(),
                        "sessao_no_env": sorted(k for k in os.environ if k.startswith("CLAUDE") or k == "AI_AGENT")})
            + "\n")
modo = os.environ.get("AUTOPILOT_TESTE_MODO", "ok")
import time
time.sleep(float(os.environ.get("AUTOPILOT_TESTE_DORME", "0")))      # 06.2: job de IA "longo"
if modo == "login":                                                   # 06.2: claude sem login
    print("Invalid API key · Please run /login")
    sys.exit(1)
print("conversa do modelo… ação ✓ ação")
if modo == "lixo":
    print("isto não é json")
    sys.exit(0)
res = {"type": "result", "subtype": "success", "is_error": False, "num_turns": 3, "duration_ms": 1234,
       "total_cost_usd": 0.42, "session_id": "sess-falsa-1", "result": "PAUSA: aprova o outline?",
       "permission_denials": []}
if modo == "erro":
    res.update(subtype="error_during_execution", is_error=True, result="quebrou")
if modo == "negada":
    res["permission_denials"] = [{"tool_name": "PowerShell", "tool_input": {}}]
print(json.dumps(res))
sys.exit(int(os.environ.get("AUTOPILOT_TESTE_RC", "0")))
'''

#: um `python -m comando …` falso: grava o argv e sai com o rc que o teste pedir (arquivo `rc` ao lado)
CODIGO_FALSO = r'''
import json, os, sys, time
from pathlib import Path
aqui = Path(__file__).resolve().parent
with open(aqui / "chamadas.jsonl", "a", encoding="utf-8") as f:
    f.write(json.dumps({"argv": sys.argv[1:], "cwd": os.getcwd()}) + "\n")
print("código falso: ação → ok")
erro = aqui / "stderr"                                   # 06.1: o que o comando de verdade imprime ao recusar
if erro.exists():
    print(erro.read_text(encoding="utf-8"), file=sys.stderr)
rc = aqui / "rc"
dorme = aqui / "dorme"
if dorme.exists():
    time.sleep(float(dorme.read_text()))
sys.exit(int(rc.read_text()) if rc.exists() else 0)
'''


def iso(minutos_atras: float = 0) -> str:
    return (datetime.now().astimezone() - timedelta(minutes=minutos_atras)).isoformat(timespec="seconds")


class SondaFalsa:
    """Faz o papel do `tick.rodar`: devolve os itens que o teste montou, já completados pelo registro, com a
    sobreposição do autopilot (parada/job) e gravados no SQLite — como o tick de verdade."""

    def __init__(self, reg):
        self.reg = reg
        self.itens: dict = {}             # projeto -> [Item]
        self.erros: dict = {}             # projeto -> texto
        self.explode = False
        self.chamadas = 0

    def por(self, *itens):
        for it in itens:
            self.itens.setdefault(it.projeto, []).append(it)
        return self

    def trocar(self, projeto, item_id, **mud):
        for it in self.itens.get(projeto, []):
            if it.item == item_id:
                for k, v in mud.items():
                    setattr(it, k, v)
                return it
        raise KeyError(item_id)

    def tirar(self, projeto, item_id):
        self.itens[projeto] = [i for i in self.itens.get(projeto, []) if i.item != item_id]

    def __call__(self, reg, estado):
        self.chamadas += 1
        if self.explode:
            raise RuntimeError("a sonda explodiu")
        tk = Tick(inicio=iso())
        for p in reg.loops:
            if reg.loops[p].modo == "pausado":
                continue
            res = Resultado(projeto=p, erro=self.erros.get(p, ""))
            for it in self.itens.get(p, []):
                novo = Item(projeto=it.projeto, item=it.item, tipo=it.tipo, etapa=it.etapa, codigo=it.codigo,
                            detalhe=json.loads(json.dumps(it.detalhe)), parada=it.parada, desde=it.desde,
                            avisos=list(it.avisos))
                res.itens.append(completar(novo, reg.loops[p]))
            sobrepor(estado, res)
            estado.gravar_resultado(res)
            tk.resultados[p] = res
        return tk


def item(projeto, item_id, etapa, *, tipo="video", codigo=None, desde=None, **detalhe):
    if codigo is None and tipo in ("video", "short") and "." in item_id:
        codigo = item_id.split("-S")[0] + "."
    return Item(projeto=projeto, item=item_id, tipo=tipo, etapa=etapa, codigo=codigo or "",
                detalhe=dict(detalhe), desde=desde or iso(120))


class TravasLivres:
    def __init__(self, ocupados=None):
        self.ocupados = dict(ocupados or {})

    def ocupado(self, loop, it):
        return self.ocupados.get(it.item)


class DaemonCase(TmpCase):
    PROJETOS = ("artigos", "tarefas")

    def setUp(self):
        super().setUp()
        self.reg = registro_so(*self.PROJETOS)
        self.estado = Estado(self.tmp / "estado" / "autopilot.db")
        self.sonda = SondaFalsa(self.reg)
        self.bin = self.tmp / "bin com espaço"
        self.bin.mkdir()
        (self.bin / "claude_falso.py").write_bytes(CLAUDE_FALSO.encode("utf-8"))
        (self.bin / "codigo_falso.py").write_bytes(CODIGO_FALSO.encode("utf-8"))
        self.programas = cmd.Programas(python=[sys.executable, str(self.bin / "codigo_falso.py")],
                                       claude=[sys.executable, str(self.bin / "claude_falso.py")])
        self.saida_claude = self.tmp / "claude-chamadas.jsonl"
        self._env = {}
        self.env(AUTOPILOT_TESTE_SAIDA=str(self.saida_claude), AUTOPILOT_TESTE_MODO="ok", AUTOPILOT_TESTE_RC="0")

    def env(self, **kv):
        import os
        for k, v in kv.items():
            self._env.setdefault(k, os.environ.get(k))
            os.environ[k] = v

    def tearDown(self):
        import os
        for k, v in self._env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self.estado.fechar()
        super().tearDown()

    def orquestrador(self, travas=None, **kw):
        from autopilot.daemon import Orquestrador
        return Orquestrador(self.estado, carregar_registro=lambda: self.reg, sondar=self.sonda,
                            pasta=self.tmp / "estado", programas=self.programas,
                            travas_de=lambda tk: travas or TravasLivres(), **kw)

    def esperar_jobs(self, orq, teto=30.0):
        """Espera os filhos vivos deste teste terminarem (não fecha no SQLite: isso é do próximo ciclo)."""
        t0 = time.time()
        for p in list(orq.executor.filhos.values()):
            p.wait(timeout=max(1.0, teto - (time.time() - t0)))

    def chamadas_codigo(self) -> list:
        arq = self.bin / "chamadas.jsonl"
        return [json.loads(x) for x in arq.read_text(encoding="utf-8").splitlines()] if arq.exists() else []

    def chamadas_claude(self) -> list:
        arq = self.saida_claude
        return [json.loads(x) for x in arq.read_text(encoding="utf-8").splitlines()] if arq.exists() else []
