from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import desc, func, select, update
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models.models import Notification, User, UserNotificationSettings
from app.schemas.schemas import (
    NotificationListResponse,
    NotificationOut,
    NotificationSettingsOut,
    NotificationSettingsUpdateRequest,
)
from app.services.notifications import notify_user

router = APIRouter(prefix="/notifications", tags=["notifications"])


def serialize_notification_settings(
    prefs: UserNotificationSettings | None,
) -> NotificationSettingsOut:
    if prefs is None:
        return NotificationSettingsOut()
    return NotificationSettingsOut(
        email_enabled=prefs.email_enabled,
        telegram_enabled=prefs.telegram_enabled,
        telegram_chat_id=prefs.telegram_chat_id,
        max_enabled=prefs.max_enabled,
        max_contact=prefs.max_contact,
    )


def apply_notification_settings_update(
    db: Session,
    user: User,
    *,
    fields_set: set[str],
    email_enabled: bool | None = None,
    telegram_enabled: bool | None = None,
    telegram_chat_id: str | None = None,
    max_enabled: bool | None = None,
    max_contact: str | None = None,
) -> UserNotificationSettings:
    prefs = user.notification_settings or db.get(UserNotificationSettings, user.id)
    if prefs is None:
        prefs = UserNotificationSettings(user_id=user.id, email_enabled=bool(user.email))
        db.add(prefs)
        user.notification_settings = prefs

    if "telegram_chat_id" in fields_set:
        prefs.telegram_chat_id = telegram_chat_id.strip() if telegram_chat_id else None
    if "max_contact" in fields_set:
        prefs.max_contact = max_contact.strip() if max_contact else None
    if "email_enabled" in fields_set and email_enabled is not None:
        if email_enabled and not user.email:
            raise HTTPException(
                422,
                "Чтобы включить уведомления по почте, сначала укажите email в профиле",
            )
        prefs.email_enabled = email_enabled
    if "telegram_enabled" in fields_set and telegram_enabled is not None:
        if telegram_enabled and not prefs.telegram_chat_id:
            raise HTTPException(
                422,
                "Чтобы включить уведомления в Telegram, укажите Chat ID или @username",
            )
        prefs.telegram_enabled = telegram_enabled
    if "max_enabled" in fields_set and max_enabled is not None:
        if max_enabled and not prefs.max_contact:
            raise HTTPException(
                422,
                "Чтобы включить уведомления в Max, укажите идентификатор или контакт в Max",
            )
        prefs.max_enabled = max_enabled

    if not user.email:
        prefs.email_enabled = False
    if not prefs.telegram_chat_id:
        prefs.telegram_enabled = False
    if not prefs.max_contact:
        prefs.max_enabled = False

    prefs.updated_at = datetime.now(timezone.utc)
    return prefs


@router.get("", response_model=NotificationListResponse)
def list_notifications(
    limit: int = Query(default=30, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NotificationListResponse:
    total = (
        db.scalar(
            select(func.count())
            .select_from(Notification)
            .where(Notification.user_id == current_user.id)
        )
        or 0
    )
    unread_count = (
        db.scalar(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.user_id == current_user.id,
                Notification.is_read.is_(False),
            )
        )
        or 0
    )
    rows = db.scalars(
        select(Notification)
        .where(Notification.user_id == current_user.id)
        .order_by(desc(Notification.created_at))
        .limit(limit)
    ).all()
    return NotificationListResponse(
        items=[NotificationOut.model_validate(row) for row in rows],
        unread_count=unread_count,
        total=total,
    )


@router.get("/settings", response_model=NotificationSettingsOut)
def get_notification_settings(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NotificationSettingsOut:
    prefs = current_user.notification_settings or db.get(
        UserNotificationSettings, current_user.id
    )
    return serialize_notification_settings(prefs)


@router.patch("/settings", response_model=NotificationSettingsOut)
def update_notification_settings(
    payload: NotificationSettingsUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NotificationSettingsOut:
    prefs = apply_notification_settings_update(
        db,
        current_user,
        fields_set=set(payload.model_fields_set),
        email_enabled=payload.email_enabled,
        telegram_enabled=payload.telegram_enabled,
        telegram_chat_id=payload.telegram_chat_id,
        max_enabled=payload.max_enabled,
        max_contact=payload.max_contact,
    )
    db.commit()
    db.refresh(prefs)
    return serialize_notification_settings(prefs)


@router.patch("/{notification_id}/read", response_model=NotificationOut)
def mark_notification_read(
    notification_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NotificationOut:
    row = db.scalar(
        select(Notification).where(
            Notification.id == notification_id,
            Notification.user_id == current_user.id,
        )
    )
    if row is None:
        raise HTTPException(404, "Уведомление не найдено")
    row.is_read = True
    db.commit()
    db.refresh(row)
    return NotificationOut.model_validate(row)


@router.post("/read-all", response_model=dict[str, int])
def mark_all_notifications_read(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    result = db.execute(
        update(Notification)
        .where(
            Notification.user_id == current_user.id,
            Notification.is_read.is_(False),
        )
        .values(is_read=True)
    )
    db.commit()
    return {"updated": int(result.rowcount or 0)}


@router.post("/test", response_model=NotificationOut, status_code=201)
def send_test_notification(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NotificationOut:
    notification = notify_user(
        db,
        current_user.id,
        "Тестовое уведомление",
        "Проверка доставки уведомлений из Электронной приёмной по подключённым каналам.",
    )
    db.commit()
    db.refresh(notification)
    return NotificationOut.model_validate(notification)
