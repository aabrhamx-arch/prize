from __future__ import annotations

import hashlib
import base64
import json
import logging
import random
from typing import Any
from urllib.parse import urlencode
from decimal import Decimal, InvalidOperation

import httpx

LOGGER = logging.getLogger("telegram_bot")
_support_users: set[str] = set()
_reply_targets: dict[str, str] = {}
_wallet_flows: dict[str, dict[str, Any]] = {}


def webhook_secret(token: str) -> str:
    return hashlib.sha256(("ab-prize-webhook:" + token).encode()).hexdigest()


def _url(base_url: str, action: str | None = None, path: str = "") -> str:
    url = base_url.rstrip("/") + path
    return url + ("?" + urlencode({"action": action}) if action else "")


async def _api(token: str, method: str, payload: dict[str, Any]) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(f"https://api.telegram.org/bot{token}/{method}", json=payload)
        response.raise_for_status()
        result = response.json()
    if not result.get("ok"):
        raise RuntimeError("Telegram API rejected " + method + ".")
    return result.get("result") or {}


async def configure_bot(token: str, app_url: str) -> str:
    if not token or not app_url.startswith("https://"):
        return ""
    me = await _api(token, "getMe", {})
    await _api(token, "setWebhook", {
        "url": _url(app_url, path="/api/telegram/webhook"),
        "secret_token": webhook_secret(token),
        "allowed_updates": ["message", "callback_query"],
        "drop_pending_updates": False,
    })
    await _api(token, "setChatMenuButton", {
        "menu_button": {"type": "web_app", "text": "Play", "web_app": {"url": app_url}},
    })
    return str(me.get("username") or "")


def _labels(language: str) -> dict[str, str]:
    if language == "am":
        return {
            "play": "🎮 መጫወት", "deposit": "💰 ገንዘብ አስገባ", "withdraw": "💸 ገንዘብ አውጣ",
            "balance": "💰 ቀሪ ሂሳብ", "contact": "📞 አግኙን", "more": "☰ ተጨማሪ",
            "language": "🌐 ቋንቋ", "support": "📞 ድጋፍ", "back": "⬅ ተመለስ",
            "owner": "🛠 የባለቤት ገጽ", "partner": "✅ የአጋር ማረጋገጫ",
        }
    return {
        "play": "🎮 Play", "deposit": "💰 Deposit", "withdraw": "💸 Withdraw",
        "balance": "💰 Balance", "contact": "📞 Contact Us", "more": "☰ More",
        "language": "🌐 Language", "support": "📞 Support", "back": "⬅ Back",
        "owner": "🛠 Owner dashboard", "partner": "✅ Partner approvals",
    }


def _web_app_button(text: str, url: str) -> dict[str, Any]:
    return {"text": text, "web_app": {"url": url}}


def _reply_keyboard(app_url: str, language: str, owner: bool = False, partner: bool = False) -> dict[str, Any]:
    text = _labels(language)
    if owner:
        keyboard = [
            [_web_app_button(text["owner"], _url(app_url, path="/owner"))],
            [{"text": text["more"]}],
        ]
    elif partner:
        keyboard = [
            [_web_app_button(text["partner"], _url(app_url, path="/partner"))],
            [{"text": text["more"]}],
        ]
    else:
        keyboard = [
            [{"text": text["deposit"]}, {"text": text["more"]}],
        ]
    return {"keyboard": keyboard, "resize_keyboard": True, "is_persistent": True, "input_field_placeholder": "Choose an option"}


def _more_keyboard(app_url: str, language: str, owner: bool = False, partner: bool = False) -> dict[str, Any]:
    text = _labels(language)
    if owner:
        rows = [
            [_web_app_button(text["owner"], _url(app_url, path="/owner")), {"text": text["language"]}],
            [{"text": text["support"]}, {"text": text["back"]}],
        ]
    elif partner:
        rows = [
            [_web_app_button(text["partner"], _url(app_url, path="/partner")), {"text": text["language"]}],
            [{"text": text["support"]}, {"text": text["back"]}],
        ]
    else:
        rows = [
            [{"text": text["balance"]}, {"text": text["language"]}],
            [{"text": text["deposit"]}, {"text": text["withdraw"]}],
            [{"text": text["support"]}, {"text": text["back"]}],
        ]
    return {"keyboard": rows, "resize_keyboard": True, "is_persistent": True, "input_field_placeholder": "More options"}


def _inline_menu(app_url: str, language: str, owner: bool = False, partner: bool = False) -> dict[str, Any]:
    text = _labels(language)
    if owner:
        rows = [[_web_app_button(text["owner"], _url(app_url, path="/owner"))]]
    elif partner:
        rows = [[_web_app_button(text["partner"], _url(app_url, path="/partner"))]]
    else:
        rows = [
            [_web_app_button(text["play"], _url(app_url, "play"))],
            [{"text": text["deposit"], "callback_data": "deposit"}, {"text": text["withdraw"], "callback_data": "withdraw"}],
            [{"text": text["balance"], "callback_data": "balance"}, {"text": text["contact"], "callback_data": "contact"}],
        ]
    return {"inline_keyboard": rows}


async def _language(store: Any, user_id: str) -> str:
    if not store:
        return "en"
    try:
        return await store.bot_language(user_id)
    except Exception:
        LOGGER.warning("Could not read bot language preference.")
        return "en"


async def _send(token: str, chat_id: str | int, text: str, reply_markup: dict[str, Any] | None = None) -> None:
    payload: dict[str, Any] = {"chat_id": chat_id, "text": text[:3900]}
    if reply_markup:
        payload["reply_markup"] = reply_markup
    await _api(token, "sendMessage", payload)


async def _send_welcome_photo(token: str, chat_id: str | int, image_url: str,
                              caption: str, reply_markup: dict[str, Any]) -> None:
    if image_url.startswith("data:image/"):
        header, encoded = image_url.split(",", 1)
        mime = header[5:].split(";", 1)[0]
        content = base64.b64decode(encoded, validate=True)
        extension = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}.get(mime, "img")
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(
                f"https://api.telegram.org/bot{token}/sendPhoto",
                data={"chat_id": str(chat_id), "caption": caption[:1024], "reply_markup": json.dumps(reply_markup)},
                files={"photo": (f"welcome.{extension}", content, mime)},
            )
            response.raise_for_status()
            result = response.json()
        if not result.get("ok"):
            raise RuntimeError("Telegram API rejected sendPhoto.")
        return
    await _api(token, "sendPhoto", {
        "chat_id": chat_id,
        "photo": image_url,
        "caption": caption[:1024],
        "reply_markup": reply_markup,
    })


async def _wallet_action(token: str, chat_id: str | int, user_id: str, action: str,
                         store: Any, language: str, name: str, username: str,
                         app_url: str, owner_id: str) -> None:
    if user_id == "" or user_id == owner_id:
        await _send(token, chat_id, "The owner account does not use a player wallet.")
        return
    partner = bool(await store.partner_role(user_id)) if store else False
    if partner:
        await _send(token, chat_id, "Partner accounts use the partner approvals page.")
        return
    if not store:
        await _send(token, chat_id, "Wallet service is temporarily unavailable. Please try again later.")
        return
    member = await store.ensure_member(user_id, name, username)
    if action == "balance":
        message = (f"💰 ቀሪ ሂሳብ\nያለ ቀሪ: Br {member['balance']:,.2f}\nበጨዋታ የተያዘ: Br {member['locked']:,.2f}"
                   if language == "am" else
                   f"💰 Balance\nAvailable: Br {member['balance']:,.2f}\nLocked: Br {member['locked']:,.2f}")
        await _send(token, chat_id,
                    message,
                    _reply_keyboard(app_url, language))
        return
    if action == "deposit":
        accounts = await store.payment_accounts()
        if not accounts:
            await _send(token, chat_id, "Deposits are not available right now. Please contact support.")
            return
        destination = random.SystemRandom().choice(accounts)
        _wallet_flows[user_id] = {"kind": "deposit", "step": "amount", "destination": destination}
        message = (f"💳 ገንዘብ አስገባ\nወደዚህ አካውንት ይላኩ:\nስም: {destination['telebirr_name']}\nTeleBirr: {destination['telebirr_number']}\n\n"
                   "የላኩትን መጠን በብር ያስገቡ (ቢያንስ Br 50)."
                   if language == "am" else
                   "💳 Deposit\nSend your transfer to this account:\n"
                   f"Name: {destination['telebirr_name']}\nTeleBirr: {destination['telebirr_number']}\n\n"
                   "Enter the amount you sent in Birr (minimum Br 50).")
        await _send(token, chat_id,
                    message,
                    _reply_keyboard(app_url, language))
        return
    if action == "withdraw":
        destination = await store.deposit_destination("withdraw_approver")
        if not destination.get("partner_id"):
            await _send(token, chat_id, "Withdrawals are not available right now. Please contact support.")
            return
        _wallet_flows[user_id] = {"kind": "withdraw", "step": "amount", "destination": destination}
        message = ("💸 ገንዘብ አውጣ\nማውጣት የሚፈልጉትን መጠን በብር ያስገቡ (ቢያንስ Br 100)."
                   if language == "am" else
                   "💸 Withdraw\nEnter the amount to withdraw in Birr (minimum Br 100).")
        await _send(token, chat_id, message,
                    _reply_keyboard(app_url, language))


async def _handle_wallet_flow(token: str, chat_id: str | int, user_id: str, raw_text: str,
                              store: Any, language: str, name: str, username: str,
                              app_url: str) -> bool:
    flow = _wallet_flows.get(user_id)
    if not flow:
        return False
    if raw_text.casefold() in {"/cancel", "cancel", "❌ cancel"}:
        _wallet_flows.pop(user_id, None)
        await _send(token, chat_id, "ተሰርዟል።" if language == "am" else "Cancelled.", _reply_keyboard(app_url, language))
        return True
    try:
        if flow["step"] == "amount":
            amount = Decimal(raw_text.replace(",", "").strip())
            minimum = Decimal("50") if flow["kind"] == "deposit" else Decimal("100")
            if not amount.is_finite() or amount < minimum:
                message = (f"ቢያንስ Br {minimum:,.0f} ያስገቡ፣ ወይም /cancel ይላኩ።" if language == "am" else
                           f"Enter an amount of at least Br {minimum:,.0f}, or send /cancel.")
                await _send(token, chat_id, message)
                return True
            flow["amount"] = amount.quantize(Decimal("0.01"))
            if flow["kind"] == "deposit":
                flow["step"] = "reference"
                await _send(token, chat_id, "የTeleBirr ግብይት ማጣቀሻ ቁጥር አሁን ይላኩ።" if language == "am" else "Now send the TeleBirr transaction reference.")
            else:
                flow["step"] = "phone"
                await _send(token, chat_id, "ገንዘቡ የሚደርስበትን TeleBirr ቁጥር ያስገቡ።" if language == "am" else "Enter the TeleBirr number that should receive the withdrawal.")
            return True
        if flow["step"] == "reference":
            reference = raw_text.strip()
            if not reference or reference.startswith("/"):
                await _send(token, chat_id, "የTeleBirr ማጣቀሻ ቁጥሩን ይላኩ፣ ወይም /cancel ይላኩ።" if language == "am" else "Send the TeleBirr transaction reference, or send /cancel.")
                return True
            await store.ensure_member(user_id, name, username)
            await store.create_payment(user_id, "deposit", flow["amount"], reference=reference,
                                       destination=flow["destination"])
            _wallet_flows.pop(user_id, None)
            await _send(token, chat_id, "✅ የገንዘብ ማስገባት ጥያቄዎ ተልኳል። ከተፈቀደ በኋላ ይገባል።" if language == "am" else "✅ Deposit request sent. It will appear in your wallet after approval.",
                        _reply_keyboard(app_url, language))
            return True
        if flow["step"] == "phone":
            phone = "".join(char for char in raw_text if char.isdigit() or char == "+")
            digits = "".join(char for char in phone if char.isdigit())
            if len(digits) < 6:
                await _send(token, chat_id, "ትክክለኛ የTeleBirr ቁጥር ያስገቡ፣ ወይም /cancel ይላኩ።" if language == "am" else "Enter a valid TeleBirr number, or send /cancel.")
                return True
            await store.ensure_member(user_id, name, username)
            await store.create_payment(user_id, "withdraw", flow["amount"], phone=phone,
                                       destination=flow["destination"])
            _wallet_flows.pop(user_id, None)
            await _send(token, chat_id, "✅ የገንዘብ ማውጣት ጥያቄዎ ለፈቃድ ተልኳል።" if language == "am" else "✅ Withdrawal request sent for approval.",
                        _reply_keyboard(app_url, language))
            return True
    except InvalidOperation:
        await _send(token, chat_id, "መጠኑን በቁጥር ያስገቡ፣ ወይም /cancel ይላኩ።" if language == "am" else "Enter a valid amount using numbers, or send /cancel.")
        return True
    except ValueError as exc:
        await _send(token, chat_id, str(exc) or "Could not submit that request. Please try again.")
        return True
    return False


async def _support_prompt(token: str, chat_id: str | int, user_id: str, app_url: str, language: str, owner: bool, partner: bool) -> None:
    _support_users.add(user_id)
    message = "Send your support message here. It will be delivered to the site owner." if language != "am" else "የድጋፍ መልዕክትዎን እዚህ ይላኩ። ለባለቤቱ ይደርሳል።"
    await _send(token, chat_id, message, _reply_keyboard(app_url, language, owner, partner))


async def handle_update(update: dict[str, Any], token: str, app_url: str, owner_id: str, store: Any) -> None:
    callback = update.get("callback_query")
    if callback:
        actor = callback.get("from") or {}
        user_id = str(actor.get("id", ""))
        message = callback.get("message") or {}
        chat_id = (message.get("chat") or {}).get("id")
        data = str(callback.get("data", ""))
        if not user_id or chat_id is None:
            return
        await _api(token, "answerCallbackQuery", {"callback_query_id": callback["id"]})
        actor_name = " ".join(part for part in [actor.get("first_name", ""), actor.get("last_name", "")] if part).strip() or "Player"
        actor_username = actor.get("username") or ""
        language = await _language(store, user_id)
        partner = bool(await store.partner_role(user_id)) if store and user_id != owner_id else False
        if data in {"deposit", "withdraw", "balance"}:
            await _wallet_action(token, chat_id, user_id, data, store, language, actor_name,
                                 actor_username, app_url, owner_id)
        elif data == "contact":
            partner = bool(await store.partner_role(user_id)) if store else False
            _wallet_flows.pop(user_id, None)
            await _support_prompt(token, chat_id, user_id, app_url, language, user_id == owner_id, partner)
        elif data == "language":
            await _api(token, "sendMessage", {
                "chat_id": chat_id,
                "text": "Choose your menu language / የምናሌ ቋንቋ ይምረጡ",
                "reply_markup": {"inline_keyboard": [[
                    {"text": "English", "callback_data": "language:en"},
                    {"text": "አማርኛ", "callback_data": "language:am"},
                ]]},
            })
        elif data in {"language:en", "language:am"}:
            language = data.split(":", 1)[1]
            if store:
                await store.set_bot_language(user_id, language)
            localized = "Menu language set to English." if language == "en" else "የምናሌ ቋንቋ ወደ አማርኛ ተቀይሯል።"
            partner = bool(await store.partner_role(user_id)) if store else False
            await _send(token, chat_id, localized, _reply_keyboard(app_url, language, user_id == owner_id, partner))
        elif data.startswith("support_reply:") and user_id == owner_id:
            _reply_targets[user_id] = data.split(":", 1)[1]
            await _send(token, chat_id, "Send the reply message now.")
        return

    message = update.get("message")
    if not message:
        return
    chat = message.get("chat") or {}
    actor = message.get("from") or {}
    user_id = str(actor.get("id", ""))
    chat_id = chat.get("id")
    if not user_id or chat_id is None or chat.get("type") != "private":
        return
    name = " ".join(part for part in [actor.get("first_name", ""), actor.get("last_name", "")] if part).strip() or "Player"
    username = actor.get("username") or ""
    raw_text = str(message.get("text", "")).strip()
    normalized = raw_text.casefold()
    language = await _language(store, user_id)
    owner = user_id == owner_id
    partner = bool(await store.partner_role(user_id)) if store and not owner else False
    labels = _labels(language)

    if not owner and not partner and store and (normalized.startswith("/start") or normalized.startswith("/menu")):
        try:
            await store.ensure_member(user_id, name, username)
        except Exception:
            LOGGER.warning("Could not create or refresh the Telegram member record.")

    if owner and user_id in _reply_targets and raw_text:
        recipient = _reply_targets.pop(user_id)
        await _send(token, recipient, "Reply from AB Prize support:\n" + raw_text)
        await _send(token, chat_id, "Support reply sent.")
        return
    menu_texts = {
        "💰 deposit", "deposit", "💰 ገንዘብ አስገባ", "ገንዘብ አስገባ",
        "💸 withdraw", "withdraw", "💸 ገንዘብ አውጣ", "ገንዘብ አውጣ",
        "💰 balance", "balance", "💰 ቀሪ ሂሳብ", "ቀሪ ሂሳብ",
        "☰ more", "☰ ተጨማሪ", "more", "ተጨማሪ",
        "⬅ back", "⬅ ተመለስ", "back", "ተመለስ",
        "🌐 language", "🌐 ቋንቋ", "language", "ቋንቋ",
        "📞 support", "📞 ድጋፍ", "📞 contact us", "contact us", "support",
    }
    if user_id in _support_users and not raw_text.startswith("/") and normalized not in menu_texts:
        _support_users.discard(user_id)
        if owner_id:
            await _api(token, "sendMessage", {
                "chat_id": owner_id,
                "text": f"Support message from {name} (@{username or 'no username'}) · Telegram ID {user_id}",
                "reply_markup": {"inline_keyboard": [[{"text": "Reply", "callback_data": "support_reply:" + user_id}]]},
            })
            await _api(token, "forwardMessage", {"chat_id": owner_id, "from_chat_id": chat_id, "message_id": message["message_id"]})
            sent = "Your message was sent to the owner." if language != "am" else "መልዕክትዎ ለባለቤቱ ተልኳል።"
            await _send(token, chat_id, sent, _reply_keyboard(app_url, language, owner, partner))
        else:
            await _send(token, chat_id, "Support is not configured yet.", _reply_keyboard(app_url, language, owner, partner))
        return

    if normalized.startswith("/start") or normalized.startswith("/menu"):
        _wallet_flows.pop(user_id, None)
        _support_users.discard(user_id)
        welcome = f"Welcome to AB Prize, {name}! Choose a button to play or manage your wallet." if language != "am" else f"ወደ AB Prize እንኳን ደህና መጡ {name}! ለመጫወት ወይም ዋሌትዎን ለማስተዳደር ቁልፍ ይምረጡ።"
        sent_photo = False
        if store:
            try:
                bot_ad = next((ad for ad in await store.list_ads(active_only=True)
                               if ad.get("show_in_bot_welcome") and ad.get("image_url")), None)
                if bot_ad:
                    caption = "\n".join(part for part in (welcome, bot_ad.get("title", ""), bot_ad.get("body", "")) if part).strip()
                    await _send_welcome_photo(token, chat_id, bot_ad["image_url"], caption,
                                              _inline_menu(app_url, language, owner, partner))
                    sent_photo = True
            except Exception:
                LOGGER.exception("Could not send the selected Telegram welcome advertisement.")
        if not sent_photo:
            await _api(token, "sendMessage", {
                "chat_id": chat_id,
                "text": welcome,
                "reply_markup": _inline_menu(app_url, language, owner, partner),
            })
        await _send(token, chat_id, "Main menu" if language != "am" else "ዋና ምናሌ", _reply_keyboard(app_url, language, owner, partner))
        return

    action_texts = {
        "deposit": {"💰 deposit", "deposit", "💰 ገንዘብ አስገባ", "ገንዘብ አስገባ", "/deposit"},
        "withdraw": {"💸 withdraw", "withdraw", "💸 ገንዘብ አውጣ", "ገንዘብ አውጣ", "/withdraw"},
        "balance": {"💰 balance", "balance", "💰 ቀሪ ሂሳብ", "ቀሪ ሂሳብ", "/balance"},
    }
    for action, choices in action_texts.items():
        if normalized in choices:
            _support_users.discard(user_id)
            _wallet_flows.pop(user_id, None)
            await _wallet_action(token, chat_id, user_id, action, store, language, name, username, app_url, owner_id)
            return

    if await _handle_wallet_flow(token, chat_id, user_id, raw_text, store, language, name, username, app_url):
        return

    if normalized in {"☰ more", "☰ ተጨማሪ", "more", "ተጨማሪ"}:
        await _send(token, chat_id, "More options" if language != "am" else "ተጨማሪ አማራጮች", _more_keyboard(app_url, language, owner, partner))
    elif normalized in {"⬅ back", "⬅ ተመለስ", "back", "ተመለስ"}:
        await _send(token, chat_id, "Main menu" if language != "am" else "ዋና ምናሌ", _reply_keyboard(app_url, language, owner, partner))
    elif normalized in {"🌐 language", "🌐 ቋንቋ", "language", "ቋንቋ"}:
        await _api(token, "sendMessage", {
            "chat_id": chat_id,
            "text": "Choose your menu language / የምናሌ ቋንቋ ይምረጡ",
            "reply_markup": {"inline_keyboard": [[
                {"text": "English", "callback_data": "language:en"},
                {"text": "አማርኛ", "callback_data": "language:am"},
            ]]},
        })
    elif normalized in {"📞 support", "📞 ድጋፍ", "📞 contact us", "contact us", "support"}:
        await _support_prompt(token, chat_id, user_id, app_url, language, owner, partner)
    elif raw_text and not raw_text.startswith("/"):
        await _send(token, chat_id, "Use the menu buttons below. Tap Support if you need help." if language != "am" else "ከታች ያሉትን የምናሌ ቁልፎች ይጠቀሙ። እገዛ ከፈለጉ ድጋፍን ይጫኑ።", _reply_keyboard(app_url, language, owner, partner))
