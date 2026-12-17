#!/usr/bin/env python3
"""Точка входа для автозапуска на хостинге (bothost.ru и др.)."""
import runpy
from pathlib import Path

if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "rental-bot" / "rental_bot.py"
    runpy.run_path(str(target), run_name="__main__")
