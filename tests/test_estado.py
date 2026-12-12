# -*- coding: utf-8 -*-
"""Story 01.6 — o SQLite: upsert, histórico só na mudança, `desde` estável, reconstrução, backup das marcas."""
from __future__ import annotations

import json
import unittest

from _base import TmpCase
from autopilot.estado import Estado
from autopilot.modelo import Item, Resultado


def res(*itens, projeto="alpha", erro=""):
    return Resultado(projeto=projeto, itens=[Item(projeto=projeto, item=i, tipo="video", etapa=e, desde=d)
                                             for i, e, d in itens], erro=erro)


class TestEstado(TmpCase):
    def setUp(self):
        super().setUp()
        self.db = self.tmp / "estado" / "autopilot.db"
        self.e = Estado(self.db)

    def tearDown(self):
        self.e.fechar()
        super().tearDown()

    def test_upsert_e_historico_so_na_mudanca(self):
        self.e.gravar_resultado(res(("K.001", "narracao", None)), "2026-10-27T10:00:00")
        self.e.gravar_resultado(res(("K.001", "narracao", None)), "2026-10-27T10:01:00")
        self.e.gravar_resultado(res(("K.001", "postagem", None)), "2026-10-27T10:02:00")
        self.assertEqual([(h["de"], h["para"]) for h in self.e.historico("alpha", "K.001")],
                         [(None, "narracao"), ("narracao", "postagem")])
        self.assertEqual(len(self.e.itens("alpha")), 1)

    def test_desde_estavel_e_semeado_pela_fonte(self):
        self.e.gravar_resultado(res(("K.001", "narracao", "2026-10-20T09:00:00")), "2026-10-27T10:00:00")
        self.e.gravar_resultado(res(("K.001", "narracao", "2026-10-25T09:00:00")), "2026-10-27T10:05:00")
        self.assertEqual(self.e.itens("alpha")[0]["desde"], "2026-10-20T09:00:00")   # não muda sem mudar de etapa
        self.e.gravar_resultado(res(("K.001", "postagem", None)), "2026-10-27T10:10:00")
        self.assertEqual(self.e.itens("alpha")[0]["desde"], "2026-10-27T10:10:00")   # sem fonte: o tick

    def test_item_que_some_sai_com_historico(self):
        self.e.gravar_resultado(res(("K.L36", "roteiro.pesquisa", None)), "2026-10-27T10:00:00")
        self.e.gravar_resultado(res(("K.007", "roteiro.outline", None)), "2026-10-27T10:01:00")
        self.assertEqual([r["item"] for r in self.e.itens("alpha")], ["K.007"])
        self.assertEqual(self.e.historico("alpha", "K.L36")[-1]["para"], "(saiu)")

    def test_sonda_com_erro_nao_apaga_nada(self):
        self.e.gravar_resultado(res(("K.001", "narracao", None)))
        self.e.gravar_resultado(res(projeto="alpha", erro="Google fora"))
        self.assertEqual(len(self.e.itens("alpha")), 1)
        self.assertEqual(self.e.projeto_info("alpha")["erro"], "Google fora")

    def test_reconstrucao_depois_de_apagar_o_db(self):
        self.e.gravar_resultado(res(("K.001", "narracao", None), ("K.002", "publicar", None)))
        self.e.marcar("alpha", "K.003", "escrita_final_ok")
        self.e.fechar()
        for arq in self.db.parent.glob("autopilot.db*"):
            arq.unlink()
        self.e = Estado(self.db)
        self.assertEqual(self.e.itens(), [])
        self.assertIsNotNone(self.e.restaurado_de)                                  # marcas voltam do backup
        self.assertEqual(self.e.marcas(), {("alpha", "K.003"): {"escrita_final_ok": "1"}})
        self.e.gravar_resultado(res(("K.001", "narracao", None), ("K.002", "publicar", None)))
        self.assertEqual(len(self.e.itens("alpha")), 2)                              # um tick refaz os itens

    def test_marcas_quando(self):
        self.e.marcar("tarefas", "revisao-2026-11-16", "visto", quando="2026-11-02T15:00:00-03:00")
        self.e.marcar("alpha", "K.003", "escrita_final_ok", quando="2026-11-01T10:00:00-03:00")
        self.assertEqual(self.e.marcas_quando("tarefas"),
                         {("tarefas", "revisao-2026-11-16"): {"visto": "2026-11-02T15:00:00-03:00"}})
        self.assertEqual(len(self.e.marcas_quando()), 2)

    def test_backup_diario_das_marcas(self):
        self.e.marcar("alpha", "K.003", "escrita_final_ok")
        arq = self.e.backup_marcas("2026-10-27")
        self.assertEqual(arq.name, "marcas-2026-10-27.json")
        self.assertEqual(json.loads(arq.read_bytes())[0]["chave"], "escrita_final_ok")
        self.e.desmarcar("alpha", "K.003", "escrita_final_ok")
        self.assertEqual(self.e.marcas(), {})

    def test_wal_e_idempotente(self):
        self.assertEqual(self.e.db.execute("PRAGMA journal_mode").fetchone()[0].lower(), "wal")
        Estado(self.db).fechar()                                                     # 2ª abertura não quebra


if __name__ == "__main__":
    unittest.main()
