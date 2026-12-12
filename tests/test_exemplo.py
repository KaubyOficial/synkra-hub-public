# -*- coding: utf-8 -*-
"""Os loops de exemplo (`loops/` + `examples/dados`) de ponta a ponta: sonda `arquivo`, tick, marca que avança o item,
o que o decisor deixa disparar e as pendências de exemplo."""
from __future__ import annotations

import unittest
from dataclasses import replace

from _base import RAIZ_HUB, TmpCase, gravar, registro_so
from autopilot import decisor, pendencias, tick
from autopilot.estado import Estado


class TestExemplo(TmpCase):
    def setUp(self):
        super().setUp()
        self.reg = registro_so("artigos", "tarefas")
        self.estado = Estado(self.tmp / "estado" / "autopilot.db")

    def tearDown(self):
        self.estado.fechar()
        super().tearDown()

    def etapas(self, tk, projeto):
        return {it.item: it.etapa for it in tk.resultados[projeto].itens}

    def test_a_sonda_le_os_itens_de_exemplo(self):
        tk = tick.rodar(self.reg, self.estado)
        self.assertEqual(self.etapas(tk, "artigos"), {"ART-001": "rascunho", "ART-002": "revisao",
                                                      "ART-003": "conferencia", "ART-004": "publicado"})
        self.assertEqual(self.etapas(tk, "tarefas"), {"TAR-001": "fazer", "TAR-002": "fazer", "TAR-003": "feita"})
        self.assertEqual([it.ator for it in tk.resultados["artigos"].itens], ["ia", "humano", "terceiro", None])

    def test_marca_etapa_ok_avanca_o_item(self):
        tick.rodar(self.reg, self.estado)
        self.estado.marcar("artigos", "ART-002", "revisao_ok", "1")
        tk = tick.rodar(self.reg, self.estado)
        self.assertEqual(self.etapas(tk, "artigos")["ART-002"], "publicacao")

    def test_so_o_rascunho_dispara_e_o_gate_humano_nao(self):
        tk = tick.rodar(self.reg, self.estado)
        dec = decisor.elegiveis(self.reg, tk.resultados, self.estado, travas=decisor.Travas(None))
        self.assertEqual([(d.projeto, d.item.item, d.acao) for d in dec.disparos],
                         [("artigos", "ART-001", "gerar_rascunho")])

    def test_modo_observar_nao_dispara_nada(self):
        reg = replace(self.reg, loops={p: replace(lp, modo="observar") for p, lp in self.reg.loops.items()})
        tk = tick.rodar(reg, self.estado)
        dec = decisor.elegiveis(reg, tk.resultados, self.estado, travas=decisor.Travas(None))
        self.assertEqual(dec.disparos, [])

    def test_arquivo_ausente_vira_erro_do_projeto_sem_derrubar_o_tick(self):
        reg = replace(self.reg, raizes={**self.reg.raizes, "dados": str(self.tmp / "vazio")})
        tk = tick.rodar(reg, self.estado)
        self.assertTrue(tk.resultados["artigos"].erro)

    def test_item_sem_etapa_e_ignorado_com_aviso(self):
        pasta = self.tmp / "d"
        gravar(pasta / "artigos.json", {"itens": [{"item": "X"}, {"item": "Y", "etapa": "rascunho", "codigo": "Y"}]})
        gravar(pasta / "tarefas.json", {"itens": []})
        reg = replace(self.reg, raizes={**self.reg.raizes, "dados": str(pasta)})
        tk = tick.rodar(reg, self.estado)
        self.assertEqual(self.etapas(tk, "artigos"), {"Y": "rascunho"})
        self.assertTrue(tk.resultados["artigos"].avisos)


class TestPendenciasExemplo(unittest.TestCase):
    def test_o_arquivo_de_exemplo_tem_secoes_e_itens_abertos_por_projeto(self):
        r = pendencias.ler(RAIZ_HUB / "examples" / "PENDENCIAS.md")
        self.assertEqual(len(r["secoes"]), 4)
        self.assertEqual(r["por_projeto"]["demo-artigos"], {"secoes": 1, "itens": 2, "fonte": "docs/artigos.md"})
        self.assertEqual(r["por_projeto"]["demo-site"]["itens"], 2)


if __name__ == "__main__":
    unittest.main()
