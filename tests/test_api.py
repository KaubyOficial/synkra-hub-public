# -*- coding: utf-8 -*-
"""A API sobre os loops de exemplo: rotas de leitura, senha (cabeçalho × cookie) e CSRF."""
from __future__ import annotations

import unittest

from _api_base import SENHA, ApiCase

ROTAS_GET = ["/autopilot/estado", "/autopilot/inbox", "/autopilot/projetos/artigos/itens", "/autopilot/agentes",
             "/autopilot/pendencias", "/autopilot/config", "/autopilot/health", "/autopilot/mapa"]


class TestApiAberta(ApiCase):
    """Sem SYNKRA_TOKEN: tudo responde (o bind é 127.0.0.1 — só esta máquina)."""

    def test_health_sem_senha(self):
        d = self.c.get("/autopilot/health").json()
        self.assertTrue(d["ok"])
        self.assertFalse(d["token"])

    def test_todas_as_rotas_de_leitura_respondem(self):
        for rota in ROTAS_GET:
            self.assertEqual(self.c.get(rota).status_code, 200, rota)

    def test_estado_traz_os_dois_projetos_de_exemplo(self):
        d = self.c.get("/autopilot/estado").json()
        self.assertEqual(sorted(p["id"] for p in d["projetos"]), ["artigos", "tarefas"])

    def test_inbox_so_o_que_espera_gente_e_o_dono_vem_do_pessoas_json(self):
        d = self.c.get("/autopilot/inbox").json()
        itens = [i for g in d["grupos"] for e in g["etapas"] for i in e["itens"]]
        self.assertEqual(sorted(i["item"] for i in itens), ["ART-002", "ART-003", "TAR-001", "TAR-002"])
        donos = {i["item"]: i["dono"] for i in itens}
        self.assertEqual(donos["ART-002"], "person_a")      # etapa humana
        self.assertEqual(donos["ART-003"], "person_b")      # etapa de terceiro com `quem: a sócia`
        self.assertEqual(d["por_dono"], {"person_a": 3, "person_b": 1, "terceiro": 0})

    def test_item_e_item_inexistente(self):
        d = self.c.get("/autopilot/itens/artigos/ART-002").json()
        self.assertEqual(d["item"]["etapa"], "revisao")
        self.assertIn("revisao", [e["id"] for e in d["etapas"]])
        self.assertEqual(self.c.get("/autopilot/itens/artigos/NAO-EXISTE").status_code, 404)

    def test_mapa_do_loop(self):
        d = self.c.get("/autopilot/projetos/artigos/loop").json()
        self.assertEqual([n["id"] for n in d["nos"]], ["rascunho", "revisao", "publicacao", "conferencia", "publicado"])


class TestApiComSenha(ApiCase):
    TOKEN = SENHA

    def test_sem_senha_recusa_e_com_senha_responde(self):
        self.assertEqual(self.c.get("/autopilot/estado").status_code, 401)
        self.assertEqual(self.c.get("/autopilot/estado", headers=self.cab()).status_code, 200)

    def test_escrita_sem_o_cabecalho_recusa(self):
        r = self.c.put("/autopilot/config", json={"tick_segundos": 90})
        self.assertIn(r.status_code, (401, 403))


if __name__ == "__main__":
    unittest.main()
