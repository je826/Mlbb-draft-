#!/usr/bin/env python3
"""
Telegram-бот аренды курьерских электровелосипедов Hualu H9.
Работает на чистом стандартном Python 3 (без pip install!) через Telegram Bot API.

Возможности:
1. Для новых курьеров (0 лишних вопросов в личку):
   - Полная информация по комплектации (Hualu H9 + 2 АКБ 60В/21А·ч + зарядное устройство + держатель для телефона)
   - Актуальные цены, залог и условия хранения
   - Реальное наличие свободных велосипедов + запись в лист ожидания
   - Ответы на частые вопросы (права, реальный пробег, проколы, зима)
   - Пошаговая анкета бронирования (отсеивает неадекватов и присылает готовую карточку владельцу)
2. Для действующих арендаторов:
   - Сдача еженедельного фотоотчёта / чека оплаты прямо через бота
   - Памятка по зимней эксплуатации, зарядке 2 АКБ и быстрой самодиагностике
   - Кнопка «Сообщить о поломке» с отправкой фото/описания владельцу
3. Админ-панель прямо в Telegram (/admin):
   - Изменение числа свободных велосипедов кнопками (+1 / -1)
   - Изменение цен, залога и района выдачи прямо сообщением в чате
   - Одобрение/отклонение заявок в 1 клик (курьеру сам уходит ответ с адресом/контактом)
   - Рассылка по листу ожидания, когда освободился велосипед
"""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = BASE_DIR / "config.json"
DB_PATH = BASE_DIR / "rental_bot.db"


# ---------------------------------------------------------------------------
# Загрузка и сохранение конфигурации
# ---------------------------------------------------------------------------


def load_config() -> dict[str, Any]:
    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def save_config(cfg: dict[str, Any]) -> None:
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)


# ---------------------------------------------------------------------------
# База данных SQLite (состояния анкет, заявки, лист ожидания)
# ---------------------------------------------------------------------------


def init_db(db_path: Path = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS user_state (
            user_id INTEGER PRIMARY KEY,
            state TEXT NOT NULL DEFAULT 'idle',
            draft_json TEXT NOT NULL DEFAULT '{}'
        );

        CREATE TABLE IF NOT EXISTS bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            username TEXT,
            full_name TEXT,
            phone_and_name TEXT,
            delivery_service TEXT,
            rent_period TEXT,
            night_storage TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS waitlist (
            user_id INTEGER PRIMARY KEY,
            username TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        """
    )
    conn.commit()
    return conn


def get_state(conn: sqlite3.Connection, user_id: int) -> tuple[str, dict[str, Any]]:
    row = conn.execute(
        "SELECT state, draft_json FROM user_state WHERE user_id = ?", (user_id,)
    ).fetchone()
    if not row:
        return "idle", {}
    return row["state"], json.loads(row["draft_json"] or "{}")


def set_state(
    conn: sqlite3.Connection,
    user_id: int,
    state: str,
    draft: dict[str, Any] | None = None,
) -> None:
    draft_str = json.dumps(draft or {}, ensure_ascii=False)
    conn.execute(
        """
        INSERT INTO user_state (user_id, state, draft_json)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, draft_json = excluded.draft_json
        """,
        (user_id, state, draft_str),
    )
    conn.commit()


# ---------------------------------------------------------------------------
# Обёртка Telegram Bot API (чистый urllib)
# ---------------------------------------------------------------------------


class TelegramAPI:
    def __init__(self, token: str):
        self.base_url = f"https://api.telegram.org/bot{token}"

    def call(self, method: str, payload: dict[str, Any]) -> dict[str, Any]:
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/{method}",
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=35) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")
            print(f"[API HTTP Error] {method}: {e.code} {body}", file=sys.stderr)
            return {"ok": False, "description": body}
        except Exception as e:
            print(f"[API Error] {method}: {e}", file=sys.stderr)
            return {"ok": False, "description": str(e)}

    def send_message(
        self,
        chat_id: int,
        text: str,
        keyboard: list[list[dict[str, str]]] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "chat_id": chat_id,
            "text": text,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }
        if keyboard is not None:
            payload["reply_markup"] = {"inline_keyboard": keyboard}
        return self.call("sendMessage", payload)

    def edit_or_send(
        self,
        chat_id: int,
        message_id: int | None,
        text: str,
        keyboard: list[list[dict[str, str]]] | None = None,
    ) -> dict[str, Any]:
        if message_id:
            payload: dict[str, Any] = {
                "chat_id": chat_id,
                "message_id": message_id,
                "text": text,
                "parse_mode": "HTML",
                "disable_web_page_preview": True,
            }
            if keyboard is not None:
                payload["reply_markup"] = {"inline_keyboard": keyboard}
            res = self.call("editMessageText", payload)
            if res.get("ok"):
                return res
        return self.send_message(chat_id, text, keyboard)

    def forward_message(self, chat_id: int, from_chat_id: int, message_id: int) -> dict[str, Any]:
        return self.call(
            "forwardMessage",
            {"chat_id": chat_id, "from_chat_id": from_chat_id, "message_id": message_id},
        )

    def answer_callback(self, callback_id: str, text: str = "") -> None:
        payload: dict[str, Any] = {"callback_query_id": callback_id}
        if text:
            payload["text"] = text
        self.call("answerCallbackQuery", payload)


# ---------------------------------------------------------------------------
# Тексты экранов и клавиатуры
# ---------------------------------------------------------------------------


def main_menu_keyboard(cfg: dict[str, Any], is_admin: bool = False) -> list[list[dict[str, str]]]:
    free = cfg["free_bikes"]
    badge = f"🟢 Свободно сейчас: {free} шт." if free > 0 else "🔴 Все заняты (лист ожидания)"
    kb = [
        [{"text": f"🚲 Комплектация {cfg['bike_model']}", "callback_data": "screen_specs"}],
        [{"text": "💰 Цены, залог и условия", "callback_data": "screen_prices"}],
        [{"text": badge, "callback_data": "screen_availability"}],
        [{"text": "❓ Частые вопросы (права, АКБ, зима)", "callback_data": "screen_faq"}],
        [{"text": "📝 Забронировать велосипед", "callback_data": "book_start"}],
        [{"text": "🔧 Я уже арендую (отчёт / ТО / помощь)", "callback_data": "screen_rider"}],
    ]
    if is_admin:
        kb.append([{"text": "⚙️ Админ-панель владельца", "callback_data": "admin_menu"}])
    return kb


def back_home_kb() -> list[list[dict[str, str]]]:
    return [
        [{"text": "📝 Забронировать Hualu H9", "callback_data": "book_start"}],
        [{"text": "⬅️ В главное меню", "callback_data": "screen_home"}],
    ]


def render_home_text(cfg: dict[str, Any]) -> str:
    free = cfg["free_bikes"]
    status_line = (
        f"🟢 <b>Свободно прямо сейчас:</b> {free} из {cfg['total_bikes']} велосипедов"
        if free > 0
        else "🔴 <b>Сейчас все велосипеды на линии</b> (можно встать в очередь)"
    )
    return (
        f"⚡ <b>Аренда курьерских электровелосипедов {cfg['bike_model']} ({cfg['city']})</b>\n\n"
        f"{status_line}\n\n"
        f"🔋 <b>Главный плюс:</b> выдаём сразу <b>2 аккумулятора 60В / 21 А·ч</b> + зарядку + держатель для телефона — "
        f"спокойно хватает на полную курьерскую смену без простоев.\n\n"
        f"Выберите нужный раздел кнопками ниже — вся информация и бронь прямо здесь без ожидания ответа в личке 👇"
    )


def render_specs_text(cfg: dict[str, Any]) -> str:
    items = "\n".join(f"✅ {item}" for item in cfg["kit_items"])
    return (
        f"🚲 <b>Модель и точная комплектация: {cfg['bike_model']}</b>\n\n"
        f"<b>Что входит в комплект при выдаче:</b>\n"
        f"{items}\n\n"
        f"ℹ️ <i>{cfg['not_included']}</i>\n\n"
        f"<b>Характеристики велосипеда:</b>\n"
        f"• <b>Батареи:</b> 2× 60В / 21 А·ч (суммарно 42 А·ч — пока работаете на первой, вторая заряжается)\n"
        f"• <b>Тормоза:</b> дисковые гидравлические (передние и задние)\n"
        f"• <b>Подвеска:</b> мягкий двухподвес (передняя амортизационная вилка + задние пружины)\n"
        f"• <b>Под груз:</b> передняя корзина + крепкий задний багажник\n"
        f"• <b>Удобство и защита:</b> сигнализация, NFC-запуск, яркая фара, поворотники\n"
        f"• <b>Права:</b> маркировка 240W — права и регистрация в ГИБДД не нужны"
    )


def render_prices_text(cfg: dict[str, Any]) -> str:
    return (
        f"💰 <b>Тарифы на аренду {cfg['bike_model']} (с 2 АКБ 60В/21А·ч)</b>\n\n"
        f"• <b>1 неделя:</b> {cfg['price_week']} ₽ <i>(всего ~{round(cfg['price_week'] / 7)} ₽/день)</i>\n"
        f"• <b>2 недели:</b> {cfg['price_2weeks']} ₽\n"
        f"• <b>1 месяц:</b> {cfg['price_month']} ₽\n"
        f"• <b>Посуточно (от 3 дней):</b> {cfg['price_day']} ₽/сутки\n\n"
        f"🔒 <b>Залог:</b> {cfg['deposit']} ₽ <i>(возвращается при сдаче исправного чистого велосипеда и комплекта)</i>\n\n"
        f"📋 <b>Обязательные условия:</b>\n"
        f"1. Возраст 18+, паспорт РФ для договора аренды.\n"
        f"2. Ночное хранение — в помещении/подъезде/кладовке/частном доме (не бросать непристёгнутым на улице).\n"
        f"3. Раз в неделю (по воскресеньям) — короткий фотоотчёт через этого бота (колодки, резина, пломбы на АКБ).\n"
        f"4. Ледяной АКБ с мороза заряжать только после отогрева 1.5–2 часа при комнатной температуре.\n\n"
        f"📍 <b>Выдача:</b> {cfg['pickup_location']}"
    )


def render_faq_text(cfg: dict[str, Any]) -> str:
    return (
        f"❓ <b>Ответы на частые вопросы</b>\n\n"
        f"<b>1. На сколько реально хватает 2 АКБ 60В/21А·ч?</b>\n"
        f"— Одного АКБ зимой в рабочем курьерском режиме (до 30 км/ч) хватает на 4–5 часов плотной доставки, летом — на 55+ км. "
        f"С двумя АКБ по 21 А·ч вы откатываете полноценную смену 9–12 часов без потери заработка.\n\n"
        f"<b>2. А зарядка и держатель телефона точно есть? А термосумка или цепь?</b>\n"
        f"— Да: сам велосипед {cfg['bike_model']}, <b>2 АКБ 60В/21А·ч, зарядное устройство и держатель для телефона</b> идут в комплекте. "
        f"Больше ничего дополнительно не прилагается — термокороб берёте в службе доставки или свой.\n\n"
        f"<b>3. Нужны ли водительские права?</b>\n"
        f"— Нет, заводская гравировка мотор-колеса до 240W — по ПДД приравнивается к велосипеду.\n\n"
        f"<b>4. Кто оплачивает ремонт и расходники?</b>\n"
        f"— Естественный износ при бережной езде обслуживаем мы. Проколы шин, разбитый при падении пластик/ручки и стёртый «металл по металлу» тормозной диск (если вовремя не сообщили о колодках) оплачивает арендатор.\n\n"
        f"<b>5. Как взять велосипед?</b>\n"
        f"— Нажмите «📝 Забронировать Hualu H9» ниже и ответьте на 4 коротких вопроса (займёт 30 секунд). Мы сразу свяжемся и назначим время выдачи!"
    )


def render_rider_menu_text() -> str:
    return (
        "🔧 <b>Кабинет действующего арендатора</b>\n\n"
        "Здесь вы можете без ожидания в личке:\n"
        "• сдать воскресный фотоотчёт (колодки, колёса, пломбы АКБ) или чек оплаты;\n"
        "• открыть памятку, что делать, если байк не реагирует на газ или замёрз;\n"
        "• сообщить о поломке или износе тормозных колодок."
    )


def rider_keyboard() -> list[list[dict[str, str]]]:
    return [
        [{"text": "📸 Отправить фотоотчёт / чек оплаты", "callback_data": "rider_report"}],
        [{"text": "❄️ Памятка: мороз, зарядка АКБ и если не едет", "callback_data": "rider_winter_guide"}],
        [{"text": "🆘 Сообщить о поломке / стёртых колодках", "callback_data": "rider_issue"}],
        [{"text": "⬅️ В главное меню", "callback_data": "screen_home"}],
    ]


def render_winter_guide_text() -> str:
    return (
        "❄️ <b>Памятка курьеру: как не остаться без велосипеда зимой</b>\n\n"
        "🔋 <b>1. Золотое правило зарядки 2 АКБ 60В/21А·ч:</b>\n"
        "• <b>НИКОГДА</b> не втыкайте зарядку в ледяной аккумулятор сразу с улицы! Оставьте АКБ отогреться дома 1.5–2 часа — иначе литий деградирует и BMS уйдёт в защиту.\n"
        "• Сначала вставляйте вилку зарядника в розетку 220В, и только потом штекер в АКБ (чтобы не искрил разъём).\n\n"
        "🛑 <b>2. Дисплей горит, но на ручку газа не реагирует (тишина):</b>\n"
        "• Посмотрите на экран: если горит значок тормоза <code>(!)</code> — от снега/льда чуть не вернулась до конца тормозная ручка. Отщёлкните обе ручки тормоза вперёд пальцами — мотор сразу поедет!\n\n"
        "⚡ <b>3. Если мотор пищит/дёргается на месте:</b>\n"
        "• <b>НЕ ЗАЖИМАЙТЕ ГАЗ!</b> Сразу отпустите ручку газа (иначе за 5 секунд сгорит контроллер) и нажмите кнопку «🆘 Сообщить о поломке».\n\n"
        "💧 <b>4. Мойка:</b>\n"
        "• Не бейте керхером с близкого расстояния в ось заднего колеса, под сиденье (где контроллер) и в дисплей на руле."
    )


# ---------------------------------------------------------------------------
# Админ-панель
# ---------------------------------------------------------------------------


def render_admin_text(cfg: dict[str, Any], conn: sqlite3.Connection) -> str:
    pending = conn.execute("SELECT COUNT(*) AS c FROM bookings WHERE status = 'pending'").fetchone()["c"]
    waiting = conn.execute("SELECT COUNT(*) AS c FROM waitlist").fetchone()["c"]
    return (
        f"⚙️ <b>Админ-панель проката ({cfg['bike_model']})</b>\n\n"
        f"🚲 <b>Свободно сейчас:</b> {cfg['free_bikes']} из {cfg['total_bikes']} шт.\n"
        f"📩 <b>Новых заявок:</b> {pending} | ⏳ <b>В листе ожидания:</b> {waiting}\n\n"
        f"💰 <b>Текущие тарифы:</b>\n"
        f"• Сутки: {cfg['price_day']} ₽ | Неделя: {cfg['price_week']} ₽\n"
        f"• 2 недели: {cfg['price_2weeks']} ₽ | Месяц: {cfg['price_month']} ₽\n"
        f"• Залог: {cfg['deposit']} ₽\n"
        f"📍 Выдача: {cfg['pickup_location']}"
    )


def admin_keyboard() -> list[list[dict[str, str]]]:
    return [
        [
            {"text": "➕ Свободный (+1)", "callback_data": "adm_free_inc"},
            {"text": "➖ Свободный (-1)", "callback_data": "adm_free_dec"},
        ],
        [{"text": "💵 Изменить цены / залог", "callback_data": "adm_edit_prices"}],
        [{"text": "📍 Изменить адрес/район выдачи", "callback_data": "adm_edit_location"}],
        [{"text": "🔔 Уведомить лист ожидания о свободном байке", "callback_data": "adm_notify_waitlist"}],
        [{"text": "⬅️ В главное меню", "callback_data": "screen_home"}],
    ]


# ---------------------------------------------------------------------------
# Обработка входящих обновлений
# ---------------------------------------------------------------------------


def handle_callback(
    api: TelegramAPI,
    conn: sqlite3.Connection,
    cfg: dict[str, Any],
    cb: dict[str, Any],
) -> None:
    cb_id = cb["id"]
    user = cb["from"]
    user_id = user["id"]
    username = user.get("username") or ""
    msg = cb.get("message") or {}
    chat_id = msg.get("chat", {}).get("id", user_id)
    msg_id = msg.get("message_id")
    data = cb.get("data", "")
    is_admin = bool(cfg.get("admin_id") and user_id == int(cfg["admin_id"]))

    api.answer_callback(cb_id)

    if data == "screen_home":
        set_state(conn, user_id, "idle")
        api.edit_or_send(chat_id, msg_id, render_home_text(cfg), main_menu_keyboard(cfg, is_admin))

    elif data == "screen_specs":
        api.edit_or_send(chat_id, msg_id, render_specs_text(cfg), back_home_kb())

    elif data == "screen_prices":
        api.edit_or_send(chat_id, msg_id, render_prices_text(cfg), back_home_kb())

    elif data == "screen_faq":
        api.edit_or_send(chat_id, msg_id, render_faq_text(cfg), back_home_kb())

    elif data == "screen_availability":
        if cfg["free_bikes"] > 0:
            text = (
                f"🟢 <b>Сейчас свободно: {cfg['free_bikes']} шт. {cfg['bike_model']}</b>\n\n"
                f"Комплект полностью готов к работе: 2 заряженных АКБ 60В/21А·ч, зарядное устройство и держатель для телефона.\n"
                f"Оставьте заявку ниже, чтобы закрепить велосипед за собой!"
            )
            kb = back_home_kb()
        else:
            text = (
                f"🔴 <b>Сейчас все {cfg['total_bikes']} велосипеда в аренде.</b>\n\n"
                f"Нажмите кнопку ниже — как только освободится {cfg['bike_model']}, бот первым делом пришлёт вам уведомление!"
            )
            kb = [
                [{"text": "🔔 Сообщить мне, когда освободится", "callback_data": "join_waitlist"}],
                [{"text": "⬅️ В главное меню", "callback_data": "screen_home"}],
            ]
        api.edit_or_send(chat_id, msg_id, text, kb)

    elif data == "join_waitlist":
        conn.execute(
            "INSERT OR IGNORE INTO waitlist (user_id, username) VALUES (?, ?)",
            (user_id, username),
        )
        conn.commit()
        api.edit_or_send(
            chat_id,
            msg_id,
            "✅ <b>Вы добавлены в лист ожидания!</b> Как только освободится велосипед, бот сразу напишет вам.",
            [[{"text": "⬅️ В главное меню", "callback_data": "screen_home"}]],
        )

    # --- Анкета бронирования ---
    elif data == "book_start":
        set_state(conn, user_id, "book_step_name", {})
        api.edit_or_send(
            chat_id,
            msg_id,
            "📝 <b>Заявка на аренду Hualu H9 (шаг 1 из 4)</b>\n\n"
            "Напишите в чат ваше <b>Имя и номер телефона</b> для связи (например: <i>Иван, +7 999 123-45-67</i>):",
            [[{"text": "❌ Отмена", "callback_data": "screen_home"}]],
        )

    elif data.startswith("book_period:"):
        _, draft = get_state(conn, user_id)
        draft["rent_period"] = data.split(":", 1)[1]
        set_state(conn, user_id, "book_step_storage", draft)
        api.edit_or_send(
            chat_id,
            msg_id,
            "📝 <b>Шаг 4 из 4: Где велосипед будет храниться ночью?</b>\n\n"
            "Напишите коротко (например: <i>в квартире с грузовым лифтом / на 1 этаже / в кладовке / в частном доме</i>):",
            [[{"text": "❌ Отмена", "callback_data": "screen_home"}]],
        )

    # --- Кабинет действующего курьера ---
    elif data == "screen_rider":
        set_state(conn, user_id, "idle")
        api.edit_or_send(chat_id, msg_id, render_rider_menu_text(), rider_keyboard())

    elif data == "rider_winter_guide":
        api.edit_or_send(
            chat_id,
            msg_id,
            render_winter_guide_text(),
            [[{"text": "⬅️ Назад в кабинет курьера", "callback_data": "screen_rider"}]],
        )

    elif data == "rider_report":
        set_state(conn, user_id, "awaiting_report")
        api.edit_or_send(
            chat_id,
            msg_id,
            "📸 <b>Отправка еженедельного отчёта / чека оплаты</b>\n\n"
            "Пришлите сюда фото (колодки, состояние шин, целые пломбы на 2 АКБ или скрин чека оплаты) — бот сразу передаст их владельцу.",
            [[{"text": "❌ Отмена", "callback_data": "screen_rider"}]],
        )

    elif data == "rider_issue":
        set_state(conn, user_id, "awaiting_issue")
        api.edit_or_send(
            chat_id,
            msg_id,
            "🆘 <b>Сообщение о поломке / износе расходников</b>\n\n"
            "Опишите текстом (или пришлите фото с подписью), что случилось с велосипедом и где вы сейчас находитесь:",
            [[{"text": "❌ Отмена", "callback_data": "screen_rider"}]],
        )

    # --- Админка ---
    elif data == "admin_menu" and is_admin:
        set_state(conn, user_id, "idle")
        api.edit_or_send(chat_id, msg_id, render_admin_text(cfg, conn), admin_keyboard())

    elif data in ("adm_free_inc", "adm_free_dec") and is_admin:
        delta = 1 if data == "adm_free_inc" else -1
        cfg["free_bikes"] = max(0, min(cfg["total_bikes"], cfg["free_bikes"] + delta))
        save_config(cfg)
        api.edit_or_send(chat_id, msg_id, render_admin_text(cfg, conn), admin_keyboard())

    elif data == "adm_edit_prices" and is_admin:
        set_state(conn, user_id, "adm_waiting_prices")
        api.edit_or_send(
            chat_id,
            msg_id,
            "💵 <b>Изменение цен</b>\n\n"
            "Отправьте 5 чисел через пробел в формате:\n"
            "<code>СУТКИ НЕДЕЛЯ 2_НЕДЕЛИ МЕСЯЦ ЗАЛОГ</code>\n\n"
            f"Сейчас стоит:\n<code>{cfg['price_day']} {cfg['price_week']} {cfg['price_2weeks']} {cfg['price_month']} {cfg['deposit']}</code>",
            [[{"text": "❌ Отмена", "callback_data": "admin_menu"}]],
        )

    elif data == "adm_edit_location" and is_admin:
        set_state(conn, user_id, "adm_waiting_location")
        api.edit_or_send(
            chat_id,
            msg_id,
            "📍 Отправьте новым сообщением текст района/адреса выдачи:",
            [[{"text": "❌ Отмена", "callback_data": "admin_menu"}]],
        )

    elif data == "adm_notify_waitlist" and is_admin:
        rows = conn.execute("SELECT user_id FROM waitlist").fetchall()
        sent = 0
        for r in rows:
            res = api.send_message(
                r["user_id"],
                f"🟢 <b>Освободился электровелосипед {cfg['bike_model']} (2 АКБ 60В/21А·ч)!</b>\n\n"
                f"Если актуально — нажмите кнопку ниже и оставьте быструю заявку, пока его не забрали:",
                [[{"text": "📝 Забронировать сейчас", "callback_data": "book_start"}]],
            )
            if res.get("ok"):
                sent += 1
        conn.execute("DELETE FROM waitlist")
        conn.commit()
        api.edit_or_send(
            chat_id,
            msg_id,
            f"✅ Уведомление отправлено {sent} курьерам из листа ожидания!\n\n" + render_admin_text(cfg, conn),
            admin_keyboard(),
        )

    elif data.startswith("adm_approve:") and is_admin:
        booking_id = int(data.split(":", 1)[1])
        row = conn.execute("SELECT * FROM bookings WHERE id = ?", (booking_id,)).fetchone()
        if row:
            conn.execute("UPDATE bookings SET status = 'approved' WHERE id = ?", (booking_id,))
            conn.commit()
            api.send_message(
                row["user_id"],
                f"✅ <b>Ваша заявка #{booking_id} на аренду {cfg['bike_model']} одобрена!</b>\n\n"
                f"📍 <b>Место выдачи:</b> {cfg['pickup_location']}\n"
                f"👤 <b>Контакт для согласования точного времени:</b> {cfg['owner_contact']}\n"
                f"Не забудьте взять с собой паспорт РФ и сумму аренды + залога.",
            )
            api.send_message(chat_id, f"✅ Заявка #{booking_id} одобрена, курьеру отправлено приглашение и ваш контакт.")

    elif data.startswith("adm_reject:") and is_admin:
        booking_id = int(data.split(":", 1)[1])
        row = conn.execute("SELECT * FROM bookings WHERE id = ?", (booking_id,)).fetchone()
        if row:
            conn.execute("UPDATE bookings SET status = 'rejected' WHERE id = ?", (booking_id,))
            conn.commit()
            api.send_message(
                row["user_id"],
                f"К сожалению, сейчас мы не можем подтвердить заявку #{booking_id} (нет свободного велосипеда на выбранные условия).",
            )
            api.send_message(chat_id, f"❌ Заявка #{booking_id} отклонена.")


def handle_message(
    api: TelegramAPI,
    conn: sqlite3.Connection,
    cfg: dict[str, Any],
    msg: dict[str, Any],
) -> None:
    user = msg.get("from", {})
    user_id = user.get("id", 0)
    username = user.get("username") or ""
    full_name = " ".join(filter(None, [user.get("first_name"), user.get("last_name")]))
    chat_id = msg["chat"]["id"]
    text = (msg.get("text") or "").strip()
    admin_id = int(cfg.get("admin_id") or 0)
    is_admin = bool(admin_id and user_id == admin_id)

    # Полезная команда для первоначальной привязки владельца за 5 секунд
    if text == "/myid":
        api.send_message(
            chat_id,
            f"🆔 Ваш Telegram ID: <code>{user_id}</code>\n"
            f"Впишите это число в поле <code>\"admin_id\"</code> в файле <code>config.json</code>.",
        )
        return

    if text in ("/start", "/menu"):
        set_state(conn, user_id, "idle")
        api.send_message(chat_id, render_home_text(cfg), main_menu_keyboard(cfg, is_admin))
        return

    if text == "/admin" and admin_id == 0:
        cfg["admin_id"] = user_id
        if username:
            cfg["owner_contact"] = f"@{username}"
        save_config(cfg)
        set_state(conn, user_id, "idle")
        api.send_message(
            chat_id,
            "✅ <b>Вы успешно привязаны как владелец бота!</b>\n\n" + render_admin_text(cfg, conn),
            admin_keyboard(),
        )
        return

    if text == "/admin" and is_admin:
        set_state(conn, user_id, "idle")
        api.send_message(chat_id, render_admin_text(cfg, conn), admin_keyboard())
        return

    state, draft = get_state(conn, user_id)

    # --- Пошаговое заполнение анкеты курьером ---
    if state == "book_step_name" and text:
        draft["phone_and_name"] = text
        set_state(conn, user_id, "book_step_service", draft)
        api.send_message(
            chat_id,
            "📝 <b>Шаг 2 из 4:</b> В какой доставке работаете или планируете работать? "
            "<i>(например: Яндекс, Самокат, Купер, ВкусВилл, местная доставка)</i>",
            [[{"text": "❌ Отмена", "callback_data": "screen_home"}]],
        )
        return

    if state == "book_step_service" and text:
        draft["delivery_service"] = text
        set_state(conn, user_id, "book_step_period", draft)
        api.send_message(
            chat_id,
            "📝 <b>Шаг 3 из 4:</b> Выберите желаемый срок аренды:",
            [
                [{"text": f"1 неделя ({cfg['price_week']} ₽)", "callback_data": "book_period:1 неделя"}],
                [{"text": f"2 недели ({cfg['price_2weeks']} ₽)", "callback_data": "book_period:2 недели"}],
                [{"text": f"1 месяц ({cfg['price_month']} ₽)", "callback_data": "book_period:1 месяц"}],
                [{"text": f"Несколько суток ({cfg['price_day']} ₽/сут)", "callback_data": "book_period:Посуточно"}],
                [{"text": "❌ Отмена", "callback_data": "screen_home"}],
            ],
        )
        return

    if state == "book_step_storage" and text:
        draft["night_storage"] = text
        cur = conn.execute(
            """
            INSERT INTO bookings (user_id, username, full_name, phone_and_name, delivery_service, rent_period, night_storage)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                username,
                full_name,
                draft.get("phone_and_name", ""),
                draft.get("delivery_service", ""),
                draft.get("rent_period", ""),
                draft.get("night_storage", ""),
            ),
        )
        conn.commit()
        booking_id = cur.lastrowid
        set_state(conn, user_id, "idle")

        api.send_message(
            chat_id,
            f"✅ <b>Заявка #{booking_id} принята!</b>\n\n"
            f"Мы проверим анкету и пришлём подтверждение с точным временем и местом выдачи прямо сюда в бота.",
            [[{"text": "⬅️ В главное меню", "callback_data": "screen_home"}]],
        )

        if admin_id:
            user_link = f"@{username}" if username else f"<a href='tg://user?id={user_id}'>{full_name or user_id}</a>"
            api.send_message(
                admin_id,
                f"🔥 <b>НОВАЯ ЗАЯВКА НА АРЕНДУ #{booking_id} ({cfg['bike_model']})</b>\n\n"
                f"👤 <b>Профиль:</b> {user_link} (ID: <code>{user_id}</code>)\n"
                f"📞 <b>Имя и телефон:</b> {draft.get('phone_and_name')}\n"
                f"🎒 <b>Доставка:</b> {draft.get('delivery_service')}\n"
                f"📅 <b>Срок:</b> {draft.get('rent_period')}\n"
                f"🏠 <b>Ночное хранение:</b> {draft.get('night_storage')}",
                [
                    [
                        {"text": "✅ Одобрить заявку", "callback_data": f"adm_approve:{booking_id}"},
                        {"text": "❌ Отклонить", "callback_data": f"adm_reject:{booking_id}"},
                    ]
                ],
            )
        return

    # --- Приём фотоотчёта / поломки от действующего курьера ---
    if state in ("awaiting_report", "awaiting_issue"):
        kind = "📸 ФОТООТЧЁТ / ОПЛАТА" if state == "awaiting_report" else "🆘 ПОЛОМКА / ТО"
        user_link = f"@{username}" if username else f"<a href='tg://user?id={user_id}'>{full_name or user_id}</a>"
        if admin_id:
            api.send_message(admin_id, f"<b>{kind}</b> от курьера {user_link} (ID <code>{user_id}</code>):")
            api.forward_message(admin_id, chat_id, msg["message_id"])
        set_state(conn, user_id, "idle")
        api.send_message(
            chat_id,
            "✅ Принято и передано владельцу! Если нужно отправить ещё фото — нажмите кнопку в кабинете курьера ещё раз.",
            rider_keyboard(),
        )
        return

    # --- Ввод настроек в админке ---
    if state == "adm_waiting_prices" and is_admin and text:
        parts = text.replace(",", " ").split()
        if len(parts) == 5 and all(p.isdigit() for p in parts):
            cfg["price_day"], cfg["price_week"], cfg["price_2weeks"], cfg["price_month"], cfg["deposit"] = [
                int(p) for p in parts
            ]
            save_config(cfg)
            set_state(conn, user_id, "idle")
            api.send_message(chat_id, "✅ Цены обновлены!\n\n" + render_admin_text(cfg, conn), admin_keyboard())
        else:
            api.send_message(chat_id, "⚠️ Нужно ровно 5 целых чисел через пробел (сутки неделя 2недели месяц залог).")
        return

    if state == "adm_waiting_location" and is_admin and text:
        cfg["pickup_location"] = text
        save_config(cfg)
        set_state(conn, user_id, "idle")
        api.send_message(chat_id, "✅ Адрес выдачи обновлён!\n\n" + render_admin_text(cfg, conn), admin_keyboard())
        return

    # На любое случайное сообщение открываем главное меню, чтобы курьер не терялся
    api.send_message(chat_id, render_home_text(cfg), main_menu_keyboard(cfg, is_admin))


# ---------------------------------------------------------------------------
# Автотест логики без реального токена (--self-test)
# ---------------------------------------------------------------------------


class DummyAPI(TelegramAPI):
    def __init__(self) -> None:
        super().__init__("TEST_TOKEN")
        self.sent: list[dict[str, Any]] = []

    def call(self, method: str, payload: dict[str, Any]) -> dict[str, Any]:
        self.sent.append({"method": method, "payload": payload})
        return {"ok": True, "result": {"message_id": len(self.sent)}}


def run_self_test() -> None:
    cfg = load_config()
    cfg["admin_id"] = 999
    test_db = BASE_DIR / "test_tmp.db"
    if test_db.exists():
        test_db.unlink()
    conn = init_db(test_db)
    api = DummyAPI()

    try:
        # 1. Старт курьера
        handle_message(api, conn, cfg, {"from": {"id": 101, "username": "courier1"}, "chat": {"id": 101}, "text": "/start"})
        assert "2 аккумулятора 60В / 21 А·ч" in api.sent[-1]["payload"]["text"]

        # 2. Экран комплектации (проверяем наличие зарядки, 2 АКБ 60В/21А и держателя)
        handle_callback(api, conn, cfg, {"id": "cb1", "from": {"id": 101}, "message": {"chat": {"id": 101}, "message_id": 1}, "data": "screen_specs"})
        specs_txt = api.sent[-1]["payload"]["text"]
        assert "2 аккумулятора 60В / 21 А·ч" in specs_txt
        assert "Зарядное устройство" in specs_txt
        assert "Держатель для телефона" in specs_txt

        # 3. Полное прохождение анкеты бронирования
        handle_callback(api, conn, cfg, {"id": "cb2", "from": {"id": 101}, "message": {"chat": {"id": 101}, "message_id": 1}, "data": "book_start"})
        handle_message(api, conn, cfg, {"from": {"id": 101, "username": "courier1"}, "chat": {"id": 101}, "text": "Артём +79990001122"})
        handle_message(api, conn, cfg, {"from": {"id": 101, "username": "courier1"}, "chat": {"id": 101}, "text": "Яндекс Еда"})
        handle_callback(api, conn, cfg, {"id": "cb3", "from": {"id": 101}, "message": {"chat": {"id": 101}, "message_id": 2}, "data": "book_period:1 неделя"})
        handle_message(api, conn, cfg, {"from": {"id": 101, "username": "courier1"}, "chat": {"id": 101}, "text": "В квартире с грузовым лифтом"})

        # Проверяем, что админу улетела карточка заявки #1
        admin_msgs = [m for m in api.sent if m["payload"].get("chat_id") == 999]
        assert len(admin_msgs) == 1
        assert "НОВАЯ ЗАЯВКА НА АРЕНДУ #1" in admin_msgs[0]["payload"]["text"]

        # 4. Одобрение заявки админом
        handle_callback(api, conn, cfg, {"id": "cb4", "from": {"id": 999}, "message": {"chat": {"id": 999}, "message_id": 5}, "data": "adm_approve:1"})
        row = conn.execute("SELECT status FROM bookings WHERE id = 1").fetchone()
        assert row["status"] == "approved"
        print("[OK] rental_bot.py self-test passed (все экраны, комплектация, анкета и админка работают штатно).")
    finally:
        conn.close()
        if test_db.exists():
            test_db.unlink()


# ---------------------------------------------------------------------------
# Главный цикл Long Polling
# ---------------------------------------------------------------------------


def resolve_bot_token(cfg: dict[str, Any]) -> str:
    import re

    for env_key in (
        "BOT_TOKEN",
        "TELEGRAM_BOT_TOKEN",
        "TELEGRAM_TOKEN",
        "TOKEN",
        "TG_BOT_TOKEN",
        "TG_TOKEN",
        "API_TOKEN",
    ):
        val = os.environ.get(env_key, "").strip()
        if val:
            return val
    # Автопоиск токена формата BotFather в любой переменной окружения хостинга (например, bothost.ru)
    token_re = re.compile(r"^\d{8,12}:[A-Za-z0-9_-]{30,50}$")
    for val in os.environ.values():
        v = val.strip()
        if token_re.match(v):
            return v
    env_file = BASE_DIR / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                cleaned = v.strip().strip('"').strip("'")
                if k.strip() in ("BOT_TOKEN", "TELEGRAM_BOT_TOKEN", "TOKEN") or token_re.match(cleaned):
                    return cleaned
    return (cfg.get("bot_token") or "").strip()


def main() -> None:
    if "--self-test" in sys.argv:
        run_self_test()
        return

    cfg = load_config()
    token = resolve_bot_token(cfg)
    if not token or "ВСТАВЬТЕ" in token:
        print(
            "⚠️ Укажите ваш токен от @BotFather в файле rental-bot/config.json (поле \"bot_token\")!",
            file=sys.stderr,
        )
        sys.exit(1)

    conn = init_db()
    api = TelegramAPI(token)
    api.call("deleteWebhook", {"drop_pending_updates": False})
    offset = 0
    print(f"🚀 Бот проката {cfg['bike_model']} запущен! Нажмите Ctrl+C для остановки.", flush=True)
    print("💡 Чтобы привязать админку, напишите боту в Telegram команду /myid и вставьте число в config.json.")

    while True:
        try:
            cfg = load_config()
            resp = api.call("getUpdates", {"offset": offset, "timeout": 25})
            if not resp.get("ok"):
                time.sleep(3)
                continue
            for upd in resp.get("result", []):
                offset = upd["update_id"] + 1
                if "callback_query" in upd:
                    handle_callback(api, conn, cfg, upd["callback_query"])
                elif "message" in upd:
                    handle_message(api, conn, cfg, upd["message"])
        except KeyboardInterrupt:
            print("\nБот остановлен.")
            break
        except Exception as e:
            print(f"[Loop error] {e}", file=sys.stderr)
            time.sleep(3)


if __name__ == "__main__":
    main()
