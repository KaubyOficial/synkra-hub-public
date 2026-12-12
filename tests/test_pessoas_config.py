# -*- coding: utf-8 -*-
"""`pessoas.json` é a única lista de pessoas: o Python a lê, o site a importa e as migrations do Supabase repetem os ids
em `check (...)`. Este teste fecha o triângulo (o lado TypeScript está em `src/lib/pessoa.test.ts`)."""
from __future__ import annotations

import json
import re
import unittest

from _base import RAIZ_HUB
from autopilot import pessoas

CONFIG = json.loads((RAIZ_HUB / "pessoas.json").read_text(encoding="utf-8"))
IDS = [p["id"] for p in CONFIG["pessoas"]]


class TestPessoasConfig(unittest.TestCase):
    def test_python_le_o_arquivo(self):
        self.assertEqual(list(pessoas.PESSOAS), IDS)
        self.assertEqual(pessoas.PRINCIPAL, CONFIG["principal"])
        self.assertIn(pessoas.PRINCIPAL, IDS)
        self.assertEqual(pessoas.DONOS, (*IDS, "terceiro", "maquina"))
        self.assertEqual(pessoas.DONOS_DA_TABELA, (*IDS, "terceiro", "auto"))

    def test_o_site_funciona_com_duas_pessoas(self):
        self.assertEqual(len(IDS), 2)

    def test_as_migrations_repetem_os_mesmos_ids(self):
        sql = (RAIZ_HUB / "supabase" / "migrations" / "0002_donos_processos.sql").read_text(encoding="utf-8")
        lista = ", ".join(f"'{i}'" for i in IDS)
        checks = re.findall(r"check \((?:dono|responsavel) in \(([^)]*)\)\)", sql)
        self.assertGreaterEqual(len(checks), 4)
        for c in checks:
            self.assertTrue(c.startswith(lista), f"check com ids diferentes de pessoas.json: {c}")

    def test_apelido_casa_palavras_inteiras_sem_acento(self):
        self.assertEqual(pessoas.pessoa_do_quem("o revisor e a sócia"), "person_b")
        self.assertEqual(pessoas.pessoa_do_quem("A SOCIA"), "person_b")
        self.assertIsNone(pessoas.pessoa_do_quem("a sociada"))
        self.assertIsNone(pessoas.pessoa_do_quem("alguém de fora"))

    def test_dono_da_etapa(self):
        self.assertEqual(pessoas.dono_da_etapa("humano"), pessoas.PRINCIPAL)
        self.assertEqual(pessoas.dono_da_etapa("terceiro", "a sócia"), "person_b")
        self.assertEqual(pessoas.dono_da_etapa("terceiro", "a gráfica"), "terceiro")
        self.assertEqual(pessoas.dono_da_etapa("terceiro", ""), "maquina")
        self.assertEqual(pessoas.dono_da_etapa("ia"), "maquina")


if __name__ == "__main__":
    unittest.main()
