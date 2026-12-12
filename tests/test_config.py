# -*- coding: utf-8 -*-
"""Story 03.7 — a tela de ajustes muda o `_global.yaml` cirurgicamente (byte-idêntico sem mudança; 1 linha com
mudança) e o `pausado` vai ao `controle.json` do daemon, não ao YAML."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import unittest

from _api_base import ApiCase
from _base import RAIZ_HUB, TmpCase
from autopilot import config_global as cg


def _sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


class TestConfigGlobal(TmpCase):
    def setUp(self):
        super().setUp()
        self.arq = self.tmp / "_global.yaml"
        shutil.copyfile(RAIZ_HUB / "loops" / "_global.yaml", self.arq)

    def test_ler_o_real(self):
        c = cg.ler(self.arq)
        self.assertEqual(set(c["modos"]), {"artigos", "tarefas"})
        self.assertIsInstance(c["tick_segundos"], int)

    def test_sem_mudanca_byte_identico_e_mtime_parado(self):
        c = cg.ler(self.arq)
        antes, mt = _sha(self.arq), os.path.getmtime(self.arq)
        r = cg.escrever(modos=dict(c["modos"]), tick_segundos=c["tick_segundos"], arquivo=self.arq)
        self.assertEqual(r["mudou"], [])
        self.assertEqual((_sha(self.arq), os.path.getmtime(self.arq)), (antes, mt))

    def test_uma_mudanca_uma_linha(self):
        antes = self.arq.read_bytes().decode("utf-8").splitlines()
        atual = cg.ler(self.arq)["modos"]["artigos"]
        novo = "pausado" if atual != "pausado" else "observar"
        r = cg.escrever(modos={"artigos": novo}, arquivo=self.arq)
        self.assertEqual(r["mudou"], ["modos.artigos"])
        depois = self.arq.read_bytes().decode("utf-8").splitlines()
        dif = [(a, b) for a, b in zip(antes, depois) if a != b]
        self.assertEqual(len(antes), len(depois))
        self.assertEqual(dif, [(f"  artigos: {atual}", f"  artigos: {novo}")])
        self.assertEqual(cg.ler(self.arq)["modos"]["artigos"], novo)

    def test_comentario_na_linha_fica(self):
        t = self.arq.read_bytes().decode("utf-8").replace("  tarefas: ", "  tarefas: ", 1)
        linhas = t.splitlines(keepends=True)
        i = next(n for n, ln in enumerate(linhas) if ln.startswith("  tarefas:"))
        linhas[i] = linhas[i].rstrip("\r\n") + "   # exemplo\n"
        self.arq.write_bytes("".join(linhas).encode("utf-8"))
        cg.escrever(modos={"tarefas": "pausado"}, arquivo=self.arq)
        self.assertIn("  tarefas: pausado   # exemplo\n", self.arq.read_bytes().decode("utf-8"))

    def test_tick_muda_so_a_linha_dele(self):
        cg.escrever(tick_segundos=90, arquivo=self.arq)
        self.assertIn("\ntick_segundos: 90\n", self.arq.read_bytes().decode("utf-8"))

    def test_invalido_nao_escreve_nada(self):
        antes = _sha(self.arq)
        for kw in ({"modos": {"artigos": "ligado"}}, {"modos": {"nada": "autonomo"}}, {"tick_segundos": 2},
                   {"modos": {"artigos": "pausado"}, "tick_segundos": 99999}):
            with self.assertRaises(cg.ConfigInvalida):
                cg.escrever(arquivo=self.arq, **kw)
        self.assertEqual(_sha(self.arq), antes)


class TestConfigApi(ApiCase):
    def test_get_e_put(self):
        d = self.c.get("/autopilot/config").json()
        self.assertIn("artigos", d["modos"])
        self.assertFalse(d["senha_ligada"])
        r = self.c.put("/autopilot/config", json={"modos": {"tarefas": "pausado"}, "pausado": True})
        self.assertEqual(r.status_code, 200, r.text)
        d = r.json()
        self.assertEqual(d["modos"]["tarefas"], "pausado")
        self.assertTrue(d["pausado"])
        self.assertIn("pausado", d["mudou"])
        ctl = json.loads((self.pasta / "controle.json").read_bytes().decode("utf-8"))
        self.assertTrue(ctl["pausado"])
        self.assertEqual(ctl["por"], "tela (ajustes)")

    def test_put_invalido_422(self):
        self.assertEqual(self.c.put("/autopilot/config", json={"modos": {"artigos": "x"}}).status_code, 422)
        self.assertEqual(self.c.put("/autopilot/config", json={"outra": 1}).status_code, 422)


if __name__ == "__main__":
    unittest.main()
