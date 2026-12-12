# -*- coding: utf-8 -*-
"""Story 02.1 — lock, 2ª instância, lock órfão, ciclo com sonda que explode, pausado, parada limpa."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from unittest import mock

from _base import RAIZ_HUB
from _daemon_base import DaemonCase, item
from autopilot import daemon, registro


class TestLock(DaemonCase):
    def test_tomar_e_segunda_instancia(self):
        pasta = self.tmp / "estado"
        daemon.tomar_lock(pasta)
        d = json.loads((pasta / "daemon.lock").read_text())
        self.assertEqual(d["pid"], os.getpid())
        with self.assertRaises(daemon.JaRoda) as cx:
            daemon.tomar_lock(pasta)
        self.assertIn(f"pid {os.getpid()}", str(cx.exception))
        daemon.soltar_lock(pasta)
        self.assertFalse((pasta / "daemon.lock").exists())

    def test_lock_de_pid_morto_e_assumido(self):
        pasta = self.tmp / "estado"
        (pasta / "daemon.lock").write_text(json.dumps({"pid": 999999, "inicio": "2026-10-27T10:00:00-03:00"}))
        daemon.tomar_lock(pasta, esta_vivo=lambda pid: False)
        self.assertEqual(json.loads((pasta / "daemon.lock").read_text())["pid"], os.getpid())

    def test_pid_reaproveitado_por_outro_programa_e_orfao(self):
        dono = {"pid": 4242}
        self.assertFalse(daemon.dono_vivo(dono, esta_vivo=lambda p: True, imagem=lambda p: r"C:\Windows\notepad.exe"))
        self.assertTrue(daemon.dono_vivo(dono, esta_vivo=lambda p: True,
                                         imagem=lambda p: r"C:\Python314\pythonw.exe"))

    def test_segunda_instancia_pelo_terminal_sai_0(self):
        """`python -m autopilot daemon` com outro no ar: imprime "já roda (pid N desde HH:MM)" e sai 0."""
        pasta = self.tmp / "estado"
        daemon.tomar_lock(pasta)
        r = subprocess.run([sys.executable, "-m", "autopilot", "--db", str(pasta / "autopilot.db"), "daemon",
                            "--uma-vez"], cwd=str(RAIZ_HUB), capture_output=True, timeout=60,
                           env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        self.assertEqual(r.returncode, 0, r.stderr.decode("utf-8", "replace"))
        self.assertIn(f"já roda (pid {os.getpid()} desde", r.stdout.decode("utf-8"))


class TestCiclo(DaemonCase):
    def test_pausado_sonda_mas_nao_dispara(self):
        daemon.escrever_controle(self.tmp / "estado", pausado=True, por="teste")
        self.sonda.por(item("artigos", "ART-001", "rascunho", codigo="ART-001"))
        orq = self.orquestrador()
        c = orq.ciclo()
        self.assertTrue(c.pausado)
        self.assertEqual(c.disparos, [])
        self.assertEqual(self.sonda.chamadas, 1)                      # a tela precisa: sonda continua
        st = json.loads((self.tmp / "estado" / "daemon.json").read_text(encoding="utf-8"))
        self.assertTrue(st["pausado"])
        daemon.escrever_controle(self.tmp / "estado", pausado=False, por="teste")
        c = orq.ciclo()
        self.assertEqual(len(c.disparos), 1)
        self.esperar_jobs(orq)

    def test_sonda_que_explode_nao_derruba_o_laco(self):
        self.sonda.explode = True
        orq = self.orquestrador()
        self.assertEqual(daemon.laco(orq, uma_vez=True), 0)
        st = json.loads((self.tmp / "estado" / "daemon.json").read_text(encoding="utf-8"))
        self.assertIn("a sonda explodiu", st["erro"])

    def test_projeto_com_erro_de_sonda_nao_e_verificado_nem_some(self):
        self.sonda.por(item("artigos", "ART-001", "rascunho", codigo="ART-001"))
        orq = self.orquestrador()
        orq.ciclo()
        self.esperar_jobs(orq)
        self.sonda.erros["artigos"] = "Google fora"
        c = orq.ciclo()
        self.assertEqual(c.verificados, [])                           # confere quando a sonda voltar
        self.assertEqual(c.paradas_novas, [])
        self.assertEqual(c.disparos, [])                              # e o item NÃO dispara de novo antes disso
        self.assertEqual(len(self.chamadas_claude()), 1)

    def test_registro_invalido_segue_com_o_anterior(self):
        orq = self.orquestrador()
        orq.ciclo()
        orq._carregar = lambda: (_ for _ in ()).throw(registro.RegistroInvalido(["quebrado"]))
        c = orq.ciclo()
        self.assertIs(orq.reg, self.reg)
        self.assertEqual(c.erro, "")

    def test_parar_sai_limpo_e_registra_os_orfaos(self):
        self.estado.abrir_job(projeto="artigos", item="ART-001", acao="publicar_artigo", tipo="codigo")
        from autopilot.runner import criacao
        self.estado.atualizar_job(1, pid=os.getpid(), pid_criado=criacao(os.getpid()))   # "vivo": é este processo
        orq = self.orquestrador()
        (self.tmp / "estado" / "parar").write_bytes(b"1")
        with self.assertLogs("autopilot.daemon", level="WARNING") as cx:
            self.assertEqual(daemon.laco(orq, dormir=lambda s: None, max_ciclos=5), 0)
        self.assertTrue(any("órfão (parada pedida)" in m for m in cx.output))
        self.assertFalse((self.tmp / "estado" / "parar").exists())
        self.assertEqual(len(self.estado.jobs_vivos()), 1)            # o filho FICA (o comando retoma)

    def test_primeiro_inicio_nasce_pausado(self):
        pasta = self.tmp / "estado-novo"
        orig = daemon.laco
        daemon.laco = lambda orq, uma_vez=False: 0
        try:
            # a nuvem desligada (hermético: com SUPABASE_* no .env REAL do hub o `principal` passaria `nuvem=` ao laço)
            with mock.patch("autopilot.nuvem.do_ambiente", lambda **kw: None):
                daemon.principal(uma_vez=True, pasta=pasta, db=pasta / "a.db", loops=None)
        finally:
            daemon.laco = orig
        self.assertTrue(daemon.ler_controle(pasta)["pausado"])
        self.assertFalse((pasta / "daemon.lock").exists())            # soltou o lock na saída


class TestSubida(DaemonCase):
    def test_b14_o_daemon_ao_subir_fecha_os_botoes_que_ficaram_abertos(self):
        from autopilot.estado import Estado
        pasta = self.tmp / "estado-b14"
        pasta.mkdir()
        e = Estado(pasta / "a.db")
        jid, _ = e.abrir_botao(projeto="artigos", item="ART-002", acao="aprovar")      # o PC caiu no meio do botão
        e.fechar()
        orig = daemon.laco
        daemon.laco = lambda orq, uma_vez=False: 0
        try:
            with mock.patch("autopilot.nuvem.do_ambiente", lambda **kw: None):
                daemon.principal(uma_vez=True, pausado=True, pasta=pasta, db=pasta / "a.db", loops=None)
        finally:
            daemon.laco = orig
        e = Estado(pasta / "a.db")
        try:
            j = e.job(jid)
            self.assertIsNotNone(j["fim"])
            self.assertEqual((j["rc"], j["verificado"]), (-1, "orfao"))
        finally:
            e.fechar()


class TestCli(DaemonCase):
    def cli(self, *args):
        r = subprocess.run([sys.executable, "-m", "autopilot", "--db", str(self.tmp / "estado" / "autopilot.db"), *args],
                           cwd=str(RAIZ_HUB), capture_output=True, timeout=60,
                           env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        return r.returncode, r.stdout.decode("utf-8"), r.stderr.decode("utf-8")

    def test_pausar_retomar(self):
        rc, out, _ = self.cli("pausar")
        self.assertEqual(rc, 0)
        self.assertIn("pausado", out)
        self.assertTrue(daemon.ler_controle(self.tmp / "estado")["pausado"])
        self.cli("retomar")
        self.assertFalse(daemon.ler_controle(self.tmp / "estado")["pausado"])

    def test_tick_com_daemon_no_ar_e_recusado(self):
        daemon.tomar_lock(self.tmp / "estado")
        rc, _, err = self.cli("tick", "--uma-vez")
        self.assertEqual(rc, 2)
        self.assertIn("daemon está no ar", err)


if __name__ == "__main__":
    unittest.main()
