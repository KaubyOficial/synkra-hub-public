# -*- coding: utf-8 -*-
"""Story 01.1 — o esquema do registro de loops e o validador (`python -m autopilot.registro --check`)."""
from __future__ import annotations

import copy
import unittest
from pathlib import Path

import yaml

from _base import TmpCase
from autopilot import registro

GLOBAL = {"tick_segundos": 60, "limites": {"ia_total": 1, "codigo_por_projeto": 1},
          "modos": {"x": "autonomo", "y": "observar"},
          "raizes": {"workspace": "C:/W", "dados": "{workspace}/dados"},
          "claude_flags": "--output-format json", "motores": ["motor-a", "escritor"]}
ACOES = {"rodar_ia": {"tipo": "ia", "comando": 'claude -p "/r-{slug}" {flags}', "cwd": "{workspace}", "timeout_min": 5},
         "rodar_cod": {"tipo": "codigo", "comando": "python -m a {slug} {codigo}", "cwd": "{workspace}", "timeout_min": 5},
         "botao": {"tipo": "humano_botao", "local": True},
         "botao_cmd": {"tipo": "humano_botao", "comando": "python -m a ok {slug} {codigo}", "depois": "rodar_ia"}}
MODELO = {"tipo": "fila", "sonda": "arquivo", "etapas": [
    {"id": "a", "ator": "humano", "gate": {"instrucao": "faça", "links": ["planilha"], "botoes": ["botao"]}},
    {"id": "b", "ator": "ia", "agentes": ["escritor"], "acao": "rodar_ia"},
    {"id": "c", "ator": "codigo", "agentes": ["motor-a"], "acao": "rodar_cod", "proximo": ["d", "b"]},
    {"id": "d", "ator": "ia", "observa": "outro sistema"},
    {"id": "fim", "fim": True}],
    "sub_loops": {"extra": {"etapas": [
        {"id": "s.a", "ator": "humano", "gate": {"instrucao": "ok"}}, {"id": "s.fim", "fim": True}]}}}


class TestRegistro(TmpCase):
    def montar(self, glob=None, acoes=None, modelo=None, projetos=None):
        d = self.tmp / "loops"
        d.mkdir(exist_ok=True)
        for nome, obj in (("_global", glob or GLOBAL), ("_acoes", acoes or ACOES), ("_canal", modelo or MODELO)):
            (d / f"{nome}.yaml").write_bytes(yaml.safe_dump(obj, allow_unicode=True).encode("utf-8"))
        for nome, obj in (projetos or {"x": {"modelo": "_canal", "slug": "x"},
                                       "y": {"modelo": "_canal", "slug": "y"}}).items():
            (d / f"{nome}.yaml").write_bytes(yaml.safe_dump(obj, allow_unicode=True).encode("utf-8"))
        return d

    def carregar(self, **kw):
        return registro.carregar(self.montar(**kw), agentes_dir=None)

    def falha(self, trecho: str, **kw):
        with self.assertRaises(registro.RegistroInvalido) as cm:
            self.carregar(**kw)
        self.assertTrue(any(trecho in e for e in cm.exception.erros), cm.exception.erros)

    def mod(self, fn):
        m = copy.deepcopy(MODELO)
        fn(m)
        return m

    # ── válido ──
    def test_valido(self):
        reg = self.carregar()
        self.assertEqual(list(reg.loops), ["x", "y"])
        x = reg.loop("x")
        self.assertEqual(x.ids, ("a", "b", "c", "d", "fim", "s.a", "s.fim"))
        self.assertEqual(x.etapa("a").proximo, ("b",))          # proximo implícito = a seguinte
        self.assertEqual(x.etapa("b").agentes, ("escritor",))
        self.assertEqual(reg.raizes["dados"], "C:/W/dados")
        self.assertEqual(x.etapa("s.a").sub_loop, "extra")
        self.assertEqual(reg.loop("y").modo, "observar")

    def test_raiz_relativa_conta_da_raiz_do_repositorio(self):
        reg = self.carregar(glob={**GLOBAL, "raizes": {"workspace": ".", "dados": "examples/dados"}})
        self.assertTrue(Path(reg.raizes["dados"]).is_absolute())
        self.assertEqual(Path(reg.raizes["dados"]), (registro.RAIZ_HUB / "examples" / "dados").resolve())

    def test_o_registro_de_exemplo_do_repositorio_carrega(self):
        reg = registro.carregar()
        self.assertEqual(sorted(reg.loops), ["artigos", "tarefas"])
        self.assertEqual(reg.loop("artigos").ids, ("rascunho", "revisao", "publicacao", "conferencia", "publicado"))

    # ── cada erro ──
    def test_etapa_sem_ator(self):
        self.falha("etapa sem ator", modelo=self.mod(lambda m: m["etapas"][1].pop("ator")))

    def test_ator_fora_do_enum(self):
        self.falha("ator 'robo'", modelo=self.mod(lambda m: m["etapas"][1].update(ator="robo")))

    def test_acao_inexistente(self):
        self.falha("não existe em _acoes.yaml", modelo=self.mod(lambda m: m["etapas"][1].update(acao="nao_ha")))

    def test_acao_de_tipo_diferente_do_ator(self):
        self.falha("é do tipo 'codigo'", modelo=self.mod(lambda m: m["etapas"][1].update(acao="rodar_cod")))

    def test_botao_que_nao_e_humano_botao(self):
        self.falha("não é ação humano_botao",
                   modelo=self.mod(lambda m: m["etapas"][0]["gate"].update(botoes=["rodar_ia"])))

    def test_etapa_ia_sem_acao(self):
        self.falha("sem `acao`", modelo=self.mod(lambda m: m["etapas"][1].pop("acao")))

    def test_humano_sem_gate(self):
        self.falha("sem `gate.instrucao`", modelo=self.mod(lambda m: m["etapas"][0].pop("gate")))

    def test_proximo_inexistente(self):
        self.falha("etapa que não existe", modelo=self.mod(lambda m: m["etapas"][2].update(proximo=["zzz"])))

    def test_ciclo_sem_saida(self):
        def ciclo(m):
            m["etapas"][2]["proximo"] = ["b"]          # c -> b -> c ...
        self.falha("ciclo sem saída", modelo=self.mod(ciclo))

    def test_loop_sem_fim(self):
        self.falha("não tem etapa `fim`", modelo=self.mod(lambda m: (m["etapas"].pop(), m.pop("sub_loops"))),
                   projetos={"x": {"modelo": "_canal"}}, glob={**GLOBAL, "modos": {"x": "autonomo"}})

    def test_projeto_sem_modo(self):
        self.falha("projeto sem `modo`", glob={**GLOBAL, "modos": {"x": "autonomo"}})

    def test_modo_de_projeto_inexistente(self):
        self.falha("projeto sem arquivo", glob={**GLOBAL, "modos": {**GLOBAL["modos"], "z": "autonomo"}})

    def test_modo_invalido(self):
        self.falha("modos.x = 'ligado'", glob={**GLOBAL, "modos": {"x": "ligado", "y": "pausado"}})

    def test_so_itens_valido(self):
        self.carregar(glob={**GLOBAL, "so_itens": {"x": ["X.001"]}})

    def test_so_itens_projeto_fora_de_modos(self):
        self.falha("so_itens.z", glob={**GLOBAL, "so_itens": {"z": ["Z.001"]}})

    def test_so_itens_lista_vazia_ou_errada(self):
        self.falha("so_itens.x tem de ser lista", glob={**GLOBAL, "so_itens": {"x": []}})
        self.falha("so_itens.x tem de ser lista", glob={**GLOBAL, "so_itens": {"x": "X.001"}})
        self.falha("so_itens tem de ser", glob={**GLOBAL, "so_itens": ["X.001"]})

    def test_link_desconhecido(self):
        self.falha("link 'site'", modelo=self.mod(lambda m: m["etapas"][0]["gate"].update(links=["site"])))

    def test_placeholder_desconhecido_na_acao(self):
        acoes = copy.deepcopy(ACOES)
        acoes["rodar_cod"]["comando"] = "python -m a {canal}"
        self.falha("placeholder desconhecido {canal}", acoes=acoes)

    def test_depois_tem_de_ser_ia_ou_codigo(self):
        acoes = copy.deepcopy(ACOES)
        acoes["botao_cmd"]["depois"] = "botao"
        self.falha("tem de ser uma ação ia ou codigo", acoes=acoes)

    def test_botao_com_dois_modos(self):
        acoes = copy.deepcopy(ACOES)
        acoes["botao"]["comando"] = "x"
        self.falha("exatamente um de comando", acoes=acoes)

    def test_agente_inexistente(self):
        d = self.montar(modelo=self.mod(lambda m: m["etapas"][2].update(agentes=["nao-existe"])))
        (self.tmp / "agents").mkdir()
        (self.tmp / "agents" / "escritor.md").write_bytes(b"x")
        with self.assertRaises(registro.RegistroInvalido) as cm:
            registro.carregar(d, agentes_dir=self.tmp / "agents")
        self.assertTrue(any("'nao-existe' não existe" in e for e in cm.exception.erros), cm.exception.erros)

    def test_todos_os_erros_de_uma_vez(self):
        def varios(m):
            m["etapas"][1].pop("ator")
            m["etapas"][2]["acao"] = "nao_ha"
        with self.assertRaises(registro.RegistroInvalido) as cm:
            self.carregar(modelo=self.mod(varios))
        self.assertGreaterEqual(len(cm.exception.erros), 2)


class TestPlaceholders(unittest.TestCase):
    def test_resolve(self):
        self.assertEqual(registro.resolver("python -m a {slug} {codigo}", {"slug": "artigos", "codigo": "A.001."}),
                         "python -m a artigos A.001.")

    def test_resolve_dict_e_lista(self):
        self.assertEqual(registro.resolver({"p": "{pasta}", "l": ["{n}"]}, {"pasta": "A.001", "n": 2}),
                         {"p": "A.001", "l": ["2"]})

    def test_desconhecido(self):
        with self.assertRaises(registro.PlaceholderInvalido):
            registro.resolver("{canal}", {"canal": "x"})

    def test_sem_valor(self):
        with self.assertRaises(registro.PlaceholderInvalido):
            registro.resolver("{slug}", {})

    def test_placeholders_listados(self):
        self.assertEqual(registro.placeholders({"a": "{slug} {n}", "b": ["{pasta}"]}), {"slug", "n", "pasta"})


if __name__ == "__main__":
    unittest.main()
