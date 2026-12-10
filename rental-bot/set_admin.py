#!/usr/bin/env python3
"""Привязка вашего Telegram ID администратора одной командой с телефона."""
import json
import sys
from pathlib import Path

cfg_path = Path(__file__).resolve().parent / "config.json"
if len(sys.argv) < 2 or not sys.argv[1].isdigit():
    print("Использование: python3 set_admin.py ВАШ_ЧИСЛОВОЙ_ID")
    sys.exit(1)

cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
cfg["admin_id"] = int(sys.argv[1])
cfg_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
print(f"✅ Готово! Администратор {cfg['admin_id']} привязан. Откройте бота в Telegram и нажмите /admin")
