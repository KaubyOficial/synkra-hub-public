# -*- coding: utf-8 -*-
"""Job vivo do autopilot no item: a máquina ainda trabalha, mesmo com o arquivo já no gate (achado da prova
02.7, 29/10: o `/roteiro` grava `etapa: outline` antes da revisão e do v2 — o inbox mostrava "Aprovar")."""
from __future__ import annotations

import unittest

from _daemon_base import item
from autopilot import vista

JOB = {"id": 1, "acao": "roteiro_ate_pausa", "tipo": "ia", "desde": "2026-10-29T11:36:29-03:00", "pid": 1}


def gate(**detalhe):
    it = item("delta", "A.006", "roteiro.aprovar", linha=7, **detalhe)
    it.ator = "humano"
    return it


class TestRodando(unittest.TestCase):
    def test_gate_sem_job_e_dele(self):
        it = gate()
        self.assertFalse(it.rodando)
        self.assertTrue(it.dele)

    def test_gate_com_job_vivo_nao_e_dele(self):
        it = gate(job=JOB)
        self.assertTrue(it.rodando)
        self.assertFalse(it.dele)
        self.assertFalse(it.to_json()["dele"])

    def test_parada_com_job_continua_dele(self):
        it = gate(job=JOB)
        it.parada = {"origem": "autopilot", "erro": "x"}
        self.assertTrue(it.dele)

    def test_fim_nunca_e_dele(self):
        it = gate()
        it.fim = True
        self.assertFalse(it.dele)

    def test_contagem_poe_o_rodando_na_maquina(self):
        c = vista.contagem([gate(), gate(job=JOB)])
        self.assertEqual((c["dele"], c["maquina"]), (1, 1))


if __name__ == "__main__":
    unittest.main()
