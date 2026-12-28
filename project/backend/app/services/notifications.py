"""Сервис уведомлений пользователей: внутрисистемные + Email, Telegram, Max."""
import json
import logging
import smtplib
from email.message import EmailMessage
from typing import Any
from urllib.error import URLError
from urllib.request import Request, urlopen
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.models import Notification, User, UserNotificationSettings

logger = logging.getLogger(__name__)


def _send_email(recipient: str, title: str, message: str) -> dict[str, Any]:
    if not settings.SMTP_HOST:
        return {"channel": "EMAIL", "target": recipient, "status": "queued_no_smtp"}
    try:
        msg = EmailMessage()
        msg["Subject"] = title
        msg["From"] = settings.SMTP_FROM or settings.SMTP_USER or "noreply@reception.local"
        msg["To"] = recipient
        msg.set_content(message)
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=5) as smtp:
            if settings.SMTP_USE_TLS:
                smtp.starttls()
            if settings.SMTP_USER and settings.SMTP_PASSWORD:
                smtp.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            smtp.send_message(msg)
        return {"channel": "EMAIL", "target": recipient, "status": "sent"}
    except Exception as exc:
        logger.warning("Email notification failed: %s", exc)
        return {"channel": "EMAIL", "target": recipient, "status": "failed"}


def _send_telegram(chat_id: str, title: str, message: str) -> dict[str, Any]:
    if not settings.TELEGRAM_BOT_TOKEN:
        return {"channel": "TELEGRAM", "target": chat_id, "status": "queued_no_bot_token"}
    url = f"https://api.telegram.org/bot{settings.TELEGRAM_BOT_TOKEN}/sendMessage"
    payload = json.dumps({"chat_id": chat_id, "text": f"{title}\n\n{message}"}).encode("utf-8")
    req = Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urlopen(req, timeout=5) as resp:
            if 200 <= resp.status < 300:
                return {"channel": "TELEGRAM", "target": chat_id, "status": "sent"}
            return {"channel": "TELEGRAM", "target": chat_id, "status": "failed"}
    except (URLError, OSError) as exc:
        logger.warning("Telegram notification failed: %s", exc)
        return {"channel": "TELEGRAM", "target": chat_id, "status": "failed"}


def _send_max(contact: str, title: str, message: str) -> dict[str, Any]:
    if not settings.MAX_BOT_TOKEN:
        return {"channel": "MAX", "target": contact, "status": "queued_no_bot_token"}
    payload = json.dumps({"user_id": contact, "text": f"{title}\n\n{message}"}).encode("utf-8")
    req = Request(
        settings.MAX_API_URL,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": settings.MAX_BOT_TOKEN,
        },
        method="POST",
    )
    try:
        with urlopen(req, timeout=5) as resp:
            if 200 <= resp.status < 300:
                return {"channel": "MAX", "target": contact, "status": "sent"}
            return {"channel": "MAX", "target": contact, "status": "failed"}
    except (URLError, OSError) as exc:
        logger.warning("Max notification failed: %s", exc)
        return {"channel": "MAX", "target": contact, "status": "failed"}


def notify_user(
    db: Session,
    user_id: UUID,
    title: str,
    message: str,
    *,
    application_id: UUID | None = None,
    in_app_only: bool = False,
) -> Notification:
    """Создаёт уведомление в БД и отправляет его по всем подключённым каналам."""
    prefs = None if in_app_only else db.get(UserNotificationSettings, user_id)

    channels: list[dict[str, Any]] = [{"channel": "IN_APP", "status": "delivered"}]

    if not in_app_only:
        user = db.get(User, user_id)
        if user is not None and user.email:
            # Письма отправляются с той же почты, что и подтверждение email (SMTP_FROM).
            # Если пользователь ещё не менял настройки, почта включена по умолчанию.
            email_enabled = prefs.email_enabled if prefs is not None else True
            if email_enabled:
                channels.append(_send_email(user.email, title, message))
        if prefs is not None:
            if prefs.telegram_enabled and prefs.telegram_chat_id:
                channels.append(_send_telegram(prefs.telegram_chat_id, title, message))
            if prefs.max_enabled and prefs.max_contact:
                channels.append(_send_max(prefs.max_contact, title, message))

    notification = Notification(
        user_id=user_id,
        application_id=application_id,
        title=title,
        message=message,
        channels=channels,
        is_read=False,
    )
    db.add(notification)
    return notification
