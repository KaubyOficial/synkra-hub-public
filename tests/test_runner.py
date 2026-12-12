# -*- coding: utf-8 -*-
"""Story 02.2 — runner de código: rc, timeout com a árvore morta, acento, 50 MB, caminho com espaço, argv."""
from __future__ import annotations

import os
import sys
import time
import unittest

from _daemon_base import DaemonCase
from autopilot import comando as cmd
from autopilot.runner import Executor, resultado_ia, tail, vivo


class TestRunner(DaemonCase):
    def montado(self, codigo_py: str, *, timeout_min=5.0, acao="teste", pasta=None):
        pasta = pasta or (self.tmp / "work dir" / "sub pasta")
        pasta.mkdir(parents=True, exist_ok=True)
        script = pasta / "filho.py"
        script.write_bytes(codigo_py.encode("utf-8"))
        return cmd.Montado(argv=[sys.executable, str(script)], cwd=str(pasta), timeout_min=timeout_min, tipo="codigo",
                           acao=acao)

    def rodar(self, m, teto=60.0):
        ex = Executor(self.estado, self.tmp / "estado" / "logs")
        jid = ex.iniciar(m, projeto="artigos", item="ART-001", linha=10, etapa="narracao")
        t0 = time.time()
        while time.time() - t0 < teto:
            fechados = ex.observar()
            if fechados:
                return fechados[0]
            time.sleep(0.2)
        self.fail(f"o job {jid} não terminou em {teto} s")

    def test_sai_0(self):
        job, fim = self.rodar(self.montado("print('ok')"))
        self.assertEqual(job["rc"], 0)
        self.assertFalse(fim.falhou)
        self.assertIn("ok", fim.tail)
        self.assertTrue(job["log_path"].endswith(".log"))
        self.assertIn("estado", job["log_path"])

    def test_sai_3_e_falha_com_o_tail(self):
        job, fim = self.rodar(self.montado("import sys\nfor i in range(100): print('linha', i)\nsys.exit(3)"))
        self.assertEqual(job["rc"], 3)
        self.assertTrue(fim.falhou)
        self.assertIn("rc 3", fim.motivo)
        self.assertEqual(len(fim.tail.splitlines()), 40)
        self.assertIn("linha 99", fim.tail)

    def test_timeout_mata_a_arvore(self):
        neto = ("import subprocess, sys, time, pathlib\n"
                "p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'])\n"
                "pathlib.Path('neto.pid').write_text(str(p.pid))\n"
                "time.sleep(120)\n")
        m = self.montado(neto, timeout_min=0.03)
        job, fim = self.rodar(m)
        self.assertTrue(fim.falhou)
        self.assertIn("timeout", fim.motivo)
        neto_pid = int((self.tmp / "work dir" / "sub pasta" / "neto.pid").read_text())
        for _ in range(30):
            if not vivo(neto_pid):
                break
            time.sleep(0.2)
        self.assertFalse(vivo(neto_pid), "o neto ficou vivo: o taskkill /T não pegou a árvore")

    def test_acento_e_emoji_no_log(self):
        job, fim = self.rodar(self.montado("print('narração ✅ Größe — ação')"))
        self.assertIn("narração ✅ Größe — ação", fim.tail)
        from pathlib import Path
        self.assertIn("narração ✅", Path(job["log_path"]).read_bytes().decode("utf-8"))

    def test_50_mb_de_saida_nao_incha_o_daemon(self):
        job, fim = self.rodar(self.montado("import sys\nlinha = 'x' * 1023 + '\\n'\n"
                                           "for _ in range(51200): sys.stdout.write(linha)\nprint('FIM')"))
        self.assertEqual(job["rc"], 0)
        import os
        self.assertGreater(os.path.getsize(job["log_path"]), 50 * 1024 * 1024)
        self.assertIn("FIM", tail(job["log_path"]))

    def test_caminho_com_espaco_e_cwd(self):
        job, fim = self.rodar(self.montado("import os; print('CWD=' + os.getcwd())"))
        self.assertIn("work dir", fim.tail)
        self.assertIn("sub pasta", fim.tail)

    def test_ambiente_do_filho_sem_a_sessao_do_claude_code(self):
        self.env(CLAUDECODE="1", CLAUDE_CODE_SESSION_ID="abc", CLAUDE_CODE_ENTRYPOINT="cli")
        job, fim = self.rodar(self.montado("import os\nprint(sorted(k for k in os.environ if k == 'CLAUDECODE' or k.startswith('CLAUDE_CODE_')))\n"
                                           "print(os.environ['PYTHONUTF8'], os.environ['PYTHONIOENCODING'])"))
        self.assertIn("[]", fim.tail)
        self.assertIn("1 utf-8", fim.tail)

    def test_programa_inexistente_fecha_o_job_sem_iniciar(self):
        ex = Executor(self.estado, self.tmp / "logs")
        m = cmd.Montado(argv=[str(self.tmp / "nao-existe.exe")], cwd=str(self.tmp), timeout_min=1, tipo="codigo",
                        acao="x")
        jid = ex.iniciar(m, projeto="artigos", item="ART-1")
        self.assertIsNotNone(self.estado.job(jid)["fim"])
        self.assertIn("não iniciou", self.estado.job(jid)["motivo"])

    def test_pid_reaproveitado_nunca_e_morto(self):
        """Depois de um reboot o PID do job antigo é de outro programa (vivo, hora de criação diferente):
        o job fecha como morto e a árvore desse programa NÃO é tocada, mesmo com o timeout vencido."""
        jid = self.estado.abrir_job(projeto="artigos", item="ART-001", acao="publicar_artigo", tipo="codigo",
                                    log_path=self.tmp / "x.log", timeout_min=1, inicio="2026-10-01T10:00:00-03:00")
        self.estado.atualizar_job(jid, pid=os.getpid(), pid_criado=123)
        mortos = []
        ex = Executor(self.estado, self.tmp / "logs", matar=mortos.append)
        (job, fim), = ex.observar()
        self.assertEqual(mortos, [])
        self.assertIsNone(job["rc"])
        self.assertIn("reiniciou", fim.motivo)

    def test_orfao_de_verdade_e_morto_no_timeout(self):
        jid = self.estado.abrir_job(projeto="artigos", item="ART-001", acao="publicar_artigo", tipo="codigo",
                                    log_path=self.tmp / "x.log", timeout_min=1, inicio="2026-10-01T10:00:00-03:00")
        self.estado.atualizar_job(jid, pid=4242, pid_criado=777)
        mortos = []
        ex = Executor(self.estado, self.tmp / "logs", matar=mortos.append, esta_vivo=lambda p: True,
                      criado_em=lambda p: 777)
        (job, fim), = ex.observar()
        self.assertEqual(mortos, [4242])
        self.assertIn("timeout", fim.motivo)

    def test_criacao_do_proprio_processo(self):
        from autopilot.runner import criacao
        self.assertEqual(criacao(os.getpid()), criacao(os.getpid()))
        self.assertIsNotNone(criacao(os.getpid()))

    def test_job_de_daemon_anterior_e_observado_pelo_pid(self):
        """O daemon reiniciou: o job do SQLite com PID morto é fechado com rc desconhecido (decide a sonda)."""
        jid = self.estado.abrir_job(projeto="artigos", item="ART-001", acao="publicar_artigo", tipo="codigo",
                                    log_path=self.tmp / "x.log")
        self.estado.atualizar_job(jid, pid=999999)
        ex = Executor(self.estado, self.tmp / "logs", esta_vivo=lambda pid: False)
        (job, fim), = ex.observar()
        self.assertIsNone(job["rc"])
        self.assertFalse(fim.falhou)
        self.assertIn("reiniciou", fim.motivo)


class TestArgv(DaemonCase):
    def test_argv_das_acoes_do_exemplo(self):
        """As ações de `loops/_acoes.yaml`, partidas em argumentos, com o Python e o claude resolvidos."""
        reg, p = self.reg, cmd.Programas(python=["PY"], claude=["CLAUDE"])
        v = {"slug": "artigos", "codigo": "ART-001"}
        m = cmd.montar(reg, "gerar_rascunho", v, p)
        self.assertEqual(m.argv, ["CLAUDE", "-p", "/rascunho ART-001", "--output-format", "json", "--permission-mode", "auto"])
        self.assertEqual(m.tipo, "ia")
        self.assertEqual(cmd.montar(reg, "publicar_artigo", v, p).argv, ["PY", "-c", 'print("publicando ART-001")'])

    def test_fala_com_espaco_e_aspas_vira_um_argumento(self):
        fala = 'ajustes: o bloco 3 diz "nunca" — troque por "raramente"'
        reg = self.reg
        reg.acoes["responder"] = {"tipo": "ia", "comando": "claude -p {fala} --resume {sessao}", "cwd": "{workspace}",
                                  "timeout_min": 5}
        m = cmd.montar(reg, "responder", {"fala": fala, "sessao": "s-1"}, cmd.Programas(python=["PY"], claude=["CLAUDE"]))
        self.assertEqual(m.argv[:3], ["CLAUDE", "-p", fala])
        self.assertEqual(m.argv[3:5], ["--resume", "s-1"])

    def test_placeholder_sem_valor_e_erro_claro(self):
        with self.assertRaises(cmd.ComandoInvalido) as cx:
            cmd.montar(self.reg, "gerar_rascunho", {"slug": "artigos"}, cmd.Programas(python=["PY"], claude=["C"]))
        self.assertIn("{codigo}", str(cx.exception))

    def test_python_do_daemon_nunca_e_o_pythonw(self):
        import autopilot.comando as c
        velho = c.sys.executable
        try:
            c.sys.executable = r"C:\Python314\pythonw.exe"
            self.assertEqual(c._python_padrao(), r"C:\Python314\python.exe")
        finally:
            c.sys.executable = velho

    def test_resultado_ia_pega_a_ultima_linha_json(self):
        arq = self.tmp / "ia.log"
        arq.write_text('==== cab\n{"nao": "é este"}\nprosa\n{"type": "result", "session_id": "s9"}\n==== fim\n',
                       encoding="utf-8")
        self.assertEqual(resultado_ia(arq)["session_id"], "s9")


if __name__ == "__main__":
    unittest.main()
