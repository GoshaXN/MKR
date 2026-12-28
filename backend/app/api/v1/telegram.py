"""Привязка личного чата. Сырой токен получает только владелец сессии."""
import hashlib
import secrets
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.deps import require_roles
from app.db.session import get_db
from app.models.models import User

router = APIRouter(prefix="/notifications/telegram", tags=["notifications"])


class TelegramLink(BaseModel):
    url: str
    expires_at: datetime


@router.post("/link", response_model=TelegramLink)
def create_link(
    user: User = Depends(require_roles("STUDENT")),
    db: Session = Depends(get_db),
) -> TelegramLink:
    bot = db.execute(text("""
        SELECT bot_id, username FROM telegram_runtime
        WHERE last_seen > now() - interval '90 seconds'
    """)).one_or_none()
    if not bot:
        raise HTTPException(503, "Бот пока недоступен. Проверьте запуск бота и TELEGRAM_BOT_TOKEN.")
    raw = secrets.token_urlsafe(32)
    params = {"uid": user.id, "bot": bot.bot_id, "digest": hashlib.sha256(raw.encode()).hexdigest()}
    db.execute(text("""
        INSERT INTO user_notification_settings(user_id) VALUES (:uid)
        ON CONFLICT (user_id) DO NOTHING
    """), params)
    expires = db.scalar(text("""
        INSERT INTO telegram_links(user_id, token_hash, bot_id, expires_at)
        VALUES (:uid, :digest, :bot, now() + interval '15 minutes')
        ON CONFLICT (user_id) DO UPDATE SET token_hash=excluded.token_hash,
            bot_id=excluded.bot_id, expires_at=excluded.expires_at
        RETURNING expires_at
    """), params)
    if db.scalar(text("""
        SELECT telegram_chat_id FROM user_notification_settings WHERE user_id=:uid FOR UPDATE
    """), params):
        raise HTTPException(409, "Telegram уже подключён. Для замены чата сначала отключите его.")
    db.commit()
    return TelegramLink(url=f"https://t.me/{bot.username}?start={raw}", expires_at=expires)


@router.delete("", status_code=204)
def disconnect(
    user: User = Depends(require_roles("STUDENT")),
    db: Session = Depends(get_db),
) -> Response:
    params = {"uid": user.id}
    db.execute(text("DELETE FROM telegram_links WHERE user_id=:uid"), params)
    db.execute(text("""
        UPDATE user_notification_settings SET telegram_chat_id=NULL, telegram_enabled=false,
            telegram_bot_id=NULL, updated_at=now() WHERE user_id=:uid
    """), params)
    db.commit()
    return Response(status_code=204)
