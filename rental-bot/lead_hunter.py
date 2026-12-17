#!/usr/bin/env python3
"""
Ловец горячих клиентов на аренду Hualu H9 в Telegram-чатах (24/7).
Полный бесплатный аналог платных сервисов «лидогенерации из Telegram».

Как работает:
1. Ваш дополнительный/рабочий Telegram-аккаунт вступает в чаты курьеров, доставки и барахолки.
2. Скрипт тихо читает новые сообщения (никому ничего сам не спамит — риск бана 0%).
3. Отсеивает чужую рекламу прокатов, вакансии и ботов.
4. Как только живой курьер пишет «где взять велик в аренду / ищу колхозник / сниму электровелосипед» —
   мгновенно присылает карточку лида вам в личку через вашего Telegram-бота вместе с готовым ответом,
   переводящим клиента сразу в вашего бота!
"""

from __future__ import annotations

import html
import json
import re
import sqlite3
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = BASE_DIR / "config.json"
HUNTER_CONFIG_PATH = BASE_DIR / "hunter_config.json"
DEDUP_DB_PATH = BASE_DIR / "leads_seen.db"

# 1. Слова, означающие ПРЕДМЕТ (электровелосипед / транспорт курьера)
BIKE_WORDS = (
    "электровел",
    "электро вел",
    "велик",
    "велосипед",
    "колхозник",
    "монстр",
    "вело ",
    "байк",
    "hualu",
    "minako",
    "минако",
    "wenbox",
    "maikaolin",
)

# 2. Слова, означающие ГОРЯЧИЙ СПРОС НА АРЕНДУ (человек САМ ищет!)
RENT_INTENT_WORDS = (
    "сниму",
    "снять",
    "в аренду",
    "арендовать",
    "аренда",
    "где взять",
    "кто сдает",
    "кто сдаёт",
    "ищу",
    "нужен",
    "посоветуйте прокат",
    "подскажите прокат",
    "хочу взять",
)

# 3. Стоп-слова ЧУЖОЙ РЕКЛАМЫ и ВАКАНСИЙ (отсеиваем конкурентов и рекрутеров!)
SPAM_STOP_WORDS = (
    "сдам в аренду",
    "сдаю в аренду",
    "сдаем в аренду",
    "сдаём в аренду",
    "наш прокат",
    "в наличии свободн",
    "приглашаем курьеров",
    "требуются курьеры",
    "доход до",
    "ежедневные выплаты",
    "бонус за друга",
    "переходи по ссылке",
    "пиши в лс слово",
    "вакансия",
    "продам ",
    "продаю ",
)


def classify_message(text: str) -> tuple[bool, str]:
    """
    Возвращает (is_hot_lead, reason).
    Отбирает только сообщения живых людей, которые ищут электровелосипед в аренду.
    """
    if not text:
        return False, "empty"
    clean = text.strip().lower().replace("ё", "е")

    # Длинные рекламные простыни и ссылки на чужих ботов сразу отбрасываем
    if len(clean) > 420:
        return False, "too_long_ad"
    if "http://" in clean or "https://" in clean or "t.me/" in clean:
        return False, "contains_link"

    for stop in SPAM_STOP_WORDS:
        if stop.replace("ё", "е") in clean:
            return False, f"stop_word:{stop}"

    has_bike = any(w in clean for w in BIKE_WORDS)
    has_intent = any(w.replace("ё", "е") in clean for w in RENT_INTENT_WORDS)

    # Прямой короткий запрос в курьерском чате вроде «кто подскажет нормальный велопрокат?»
    direct_prokat = bool(re.search(r"(где|подскажите|посоветуйте).{0,25}прокат", clean))

    if (has_bike and has_intent) or direct_prokat:
        return True, "matched_rental_intent"
    return False, "no_match"


def init_dedup_db(db_path: Path = DEDUP_DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS seen_users (
            user_id INTEGER PRIMARY KEY,
            last_seen_ts INTEGER NOT NULL
        )
        """
    )
    conn.commit()
    return conn


def is_duplicate_lead(conn: sqlite3.Connection, user_id: int, cooldown_sec: int = 43200) -> bool:
    """Не присылать одного и того же человека чаще чем раз в 12 часов."""
    now = int(time.time())
    row = conn.execute("SELECT last_seen_ts FROM seen_users WHERE user_id = ?", (user_id,)).fetchone()
    if row and (now - row[0]) < cooldown_sec:
        return True
    conn.execute(
        "INSERT INTO seen_users (user_id, last_seen_ts) VALUES (?, ?) "
        "ON CONFLICT(user_id) DO UPDATE SET last_seen_ts = excluded.last_seen_ts",
        (user_id, now),
    )
    conn.commit()
    return False


def send_lead_to_admin(bot_token: str, admin_id: int, text_html: str) -> None:
    payload = json.dumps(
        {
            "chat_id": admin_id,
            "text": text_html,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{bot_token}/sendMessage",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20):
        pass


def build_ready_reply(cfg: dict[str, Any]) -> str:
    bot_user = cfg.get("bot_username", "@ваш_бот")
    return (
        f"Привет! Увидел сообщение в чате — есть свободный курьерский {cfg['bike_model']} "
        f"сразу с 2 АКБ 60В/21А·ч, зарядкой и держателем телефона ({cfg['price_week']} ₽/нед). "
        f"Вся комплектация, условия и быстрая бронь без лишней переписки тут в боте: {bot_user}"
    )


def run_self_test() -> None:
    hot_samples = [
        "Ребят, подскажите где взять велик в аренду в Тольятти для курьера?",
        "Ищу электровелосипед колхозник в аренду на месяц с двумя батареями",
        "Кто сдает велик под доставку в Автозаводском?",
        "Сниму монстр или минако на неделю, срочно надо выйти на смену",
    ]
    spam_samples = [
        "🔥 Сдаю в аренду электровелосипеды! Наш прокат лучший в городе, пиши в ЛС!",
        "Требуются курьеры в Яндекс Еду! Доход до 6000 в день, ежедневные выплаты!",
        "Продам электровелосипед Hualu H9 бу в отличном состоянии",
        "Всем привет, как сегодня заказы в Автозаводском?",
    ]
    for s in hot_samples:
        ok, reason = classify_message(s)
        assert ok, f"Expected HOT lead for: {s} (got {reason})"
    for s in spam_samples:
        ok, reason = classify_message(s)
        assert not ok, f"Expected SPAM/IGNORE for: {s} (got {reason})"
    print("[OK] lead_hunter.py self-test passed (горячие клиенты ловятся, реклама и вакансии отсекаются).")


def main() -> None:
    if "--self-test" in sys.argv:
        run_self_test()
        return

    try:
        from telethon import TelegramClient, events
    except ImportError:
        print("Установите Telethon одной командой: pip install -r requirements.txt", file=sys.stderr)
        sys.exit(1)

    if not HUNTER_CONFIG_PATH.exists():
        sample = {
            "api_id": 0,
            "api_hash": "ВСТАВЬТЕ_API_HASH_С_MY_TELEGRAM_ORG",
            "only_keywords_in_chat_title": [],
        }
        HUNTER_CONFIG_PATH.write_text(json.dumps(sample, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Создан файл {HUNTER_CONFIG_PATH}. Заполните api_id и api_hash с https://my.telegram.org !")
        sys.exit(1)

    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    hcfg = json.loads(HUNTER_CONFIG_PATH.read_text(encoding="utf-8"))

    if not hcfg.get("api_id") or "ВСТАВЬТЕ" in hcfg.get("api_hash", ""):
        print("Заполните api_id и api_hash в hunter_config.json (получить бесплатно на https://my.telegram.org)!")
        sys.exit(1)

    dedup_conn = init_dedup_db()
    client = TelegramClient(str(BASE_DIR / "hunter_session"), int(hcfg["api_id"]), hcfg["api_hash"])

    @client.on(events.NewMessage(incoming=True))
    async def handler(event: Any) -> None:
        if event.is_private:
            return
        sender = await event.get_sender()
        if not sender or getattr(sender, "bot", False):
            return

        text = event.raw_text or ""
        is_hot, _ = classify_message(text)
        if not is_hot:
            return

        if is_duplicate_lead(dedup_conn, sender.id):
            return

        chat = await event.get_chat()
        chat_title = html.escape(getattr(chat, "title", "Чат"))
        chat_username = getattr(chat, "username", None)
        msg_link = (
            f"https://t.me/{chat_username}/{event.id}"
            if chat_username
            else "<i>закрытая группа (найдите по названию чата)</i>"
        )

        sender_name = html.escape(
            " ".join(filter(None, [getattr(sender, "first_name", ""), getattr(sender, "last_name", "")]))
            or "Пользователь"
        )
        sender_user = getattr(sender, "username", None)
        profile_str = f"@{sender_user}" if sender_user else f"<a href='tg://user?id={sender.id}'>{sender_name}</a>"

        reply_template = html.escape(build_ready_reply(cfg))
        alert_html = (
            f"🎯 <b>НАЙДЕН ГОРЯЧИЙ КЛИЕНТ НА АРЕНДУ!</b>\n\n"
            f"💬 <b>Чат:</b> {chat_title}\n"
            f"👤 <b>Кто ищет:</b> {profile_str}\n"
            f"🔗 <b>Сообщение:</b> {msg_link}\n\n"
            f"📝 <b>Текст запроса:</b>\n<i>{html.escape(text)}</i>\n\n"
            f"👇 <b>Нажмите на текст ниже, чтобы скопировать и отправить ему в ЛС:</b>\n"
            f"<code>{reply_template}</code>"
        )
        send_lead_to_admin(cfg["bot_token"], int(cfg["admin_id"]), alert_html)
        print(f"[LEAD] {chat_title} | {sender_name}: {text[:80]}")

    print("🛰 Ловец клиентов запущен и слушает все ваши группы 24/7...")
    client.start()
    client.run_until_disconnected()


if __name__ == "__main__":
    main()
