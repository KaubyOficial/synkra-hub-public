# -*- coding: utf-8 -*-
"""Base dos testes da API (Épico 03): os loops de exemplo num SQLite temporário, com os dados, o `_global.yaml` e o
`PENDENCIAS.md` em cópias — nada real é lido nem escrito."""
from __future__ import annotations

import shutil
import warnings
from dataclasses import replace
from pathlib import Path

from _base import FIXTURES, RAIZ_HUB, TmpCase, registro_so  # noqa: F401
from autopilot import tick
from autopilot.estado import Estado

warnings.filterwarnings("ignore", message=".*httpx.*")
from fastapi.testclient import TestClient  # noqa: E402

from autopilot.api import create_app  # noqa: E402

SENHA = "senha-de-teste-123"


class ApiCase(TmpCase):
    TOKEN = ""

    def setUp(self):
        super().setUp()
        reg = registro_so("artigos", "tarefas")
        shutil.copytree(RAIZ_HUB / "examples" / "dados", self.tmp / "dados")
        self.reg = replace(reg, raizes={**reg.raizes, "dados": str(self.tmp / "dados")})
        self.pasta = self.tmp / "estado"
        self.estado = Estado(self.pasta / "autopilot.db")
        self.tk = tick.rodar(self.reg, self.estado)
        self.global_yaml = self.tmp / "_global.yaml"
        shutil.copyfile(RAIZ_HUB / "loops" / "_global.yaml", self.global_yaml)
        self.app = create_app(token=self.TOKEN, pasta=self.pasta, db=self.pasta / "autopilot.db",
                              carregar_registro=lambda: self.reg, segredos=lambda: [],
                              pendencias_arq=RAIZ_HUB / "examples" / "PENDENCIAS.md", global_yaml=self.global_yaml,
                              sse_max_s=1.5, sse_intervalo_s=0.1, **self.extra_app())
        self.c = TestClient(self.app, base_url="http://127.0.0.1:5296")   # sem senha: só o nome desta máquina (06.4)

    def extra_app(self) -> dict:
        return {}

    def tearDown(self):
        self.c.close()
        self.estado.fechar()
        super().tearDown()

    def cab(self) -> dict:
        return {"X-Synkra-Token": self.TOKEN} if self.TOKEN else {}
