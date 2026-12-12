# -*- coding: utf-8 -*-
"""Story 03.1 — a fila de eventos entre o daemon e o SSE (arquivo por dia, leitor por deslocamento)."""
from __future__ import annotations

import unittest
from datetime import datetime, timedelta

from _base import TmpCase
from autopilot import eventos as ev


class TestEventos(TmpCase):
    def test_emitir_e_ler_do_fim(self):
        ev.emitir(self.tmp, "tick", duracao_ms=10)
        leitor = ev.Leitor(self.tmp, do_fim=True)
        self.assertEqual(leitor.novos(), [])
        ev.emitir(self.tmp, "job_inicio", id=1, projeto="beta")
        ev.emitir(self.tmp, "job_fim", id=1, rc=0)
        tipos = [e["tipo"] for e in leitor.novos()]
        self.assertEqual(tipos, ["job_inicio", "job_fim"])
        self.assertEqual(leitor.novos(), [])

    def test_tipo_desconhecido_e_ignorado(self):
        ev.emitir(self.tmp, "qualquer", x=1)
        self.assertEqual(ev.Leitor(self.tmp, do_fim=False).novos(), [])

    def test_linha_pela_metade_espera(self):
        arq = ev.arquivo_do_dia(self.tmp)
        arq.write_bytes(b'{"tipo": "tick"}\n{"tipo": "job_')
        leitor = ev.Leitor(self.tmp, do_fim=False)
        self.assertEqual([e["tipo"] for e in leitor.novos()], ["tick"])
        with open(arq, "ab") as f:
            f.write(b'fim"}\n')
        self.assertEqual([e["tipo"] for e in leitor.novos()], ["job_fim"])

    def test_pasta_none_nao_quebra(self):
        ev.emitir(None, "tick")

    def test_rotacao_apaga_os_velhos(self):
        hoje = datetime(2026, 10, 29)
        for d in (0, 2, 4, 9):
            dia = (hoje - timedelta(days=d)).strftime("%Y-%m-%d")
            ev.arquivo_do_dia(self.tmp, dia).write_bytes(b"{}\n")
        apagados = ev.rodar_rotacao(self.tmp, hoje="2026-10-29")
        self.assertEqual(sorted(apagados), ["eventos-2026-10-20.jsonl", "eventos-2026-10-25.jsonl"])


if __name__ == "__main__":
    unittest.main()
