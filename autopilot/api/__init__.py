# -*- coding: utf-8 -*-
"""A API do autopilot (Épico 03): FastAPI na 5296, lê o SQLite que o daemon escreve e dispara só botões nomeados."""
from .app import PORTA, create_app

__all__ = ["PORTA", "create_app"]
