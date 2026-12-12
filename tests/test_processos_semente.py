# -*- coding: utf-8 -*-
"""A semente dos processos: tabela em Markdown -> SQL idempotente. Donos e responsáveis vêm de `pessoas.json`."""
from __future__ import annotations

import unittest

from _base import FIXTURES
from autopilot import processos_semente as ps


class TestSemente(unittest.TestCase):
    def test_fixture_entra_o_que_vale_e_fica_de_fora_o_resto(self):
        leitura = ps.ler((FIXTURES / "processos-validados-exemplo.md").read_text(encoding="utf-8"))
        self.assertEqual(len(leitura.processos), 7)
        self.assertEqual(len(leitura.ignoradas), 2)
        por = {p.nome: p for p in leitura.processos}
        self.assertEqual((por["Conferir o extrato"].dono, por["Conferir o extrato"].responsavel), ("person_a", "person_a"))
        self.assertEqual((por["Ler o resumo da semana"].dono, por["Ler o resumo da semana"].responsavel), ("person_b", "person_b"))
        self.assertEqual(por["Contabilidade: guia do mês"].dono, "terceiro")

    def test_sql_e_idempotente_e_acha_o_autor_pelo_nome_de_pessoas_json(self):
        sql = ps.sql_semente(ps.ler((FIXTURES / "processos-validados-exemplo.md").read_text(encoding="utf-8")))
        self.assertIn("on conflict (area, nome) do nothing", sql)
        self.assertIn("nome ilike 'Alex%'", sql)
        self.assertIn("nome ilike 'Sam%'", sql)


if __name__ == "__main__":
    unittest.main()
