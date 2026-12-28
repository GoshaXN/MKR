"""Напоминания сотрудникам о приближении срока рассмотрения заявки."""
import logging
import math
from datetime import datetime, timezone

from sqlalchemy import delete, select

from app.db.session import SessionLocal
from app.models.models import (
    Application,
    ApplicationDeadlineReminder,
    QueueMember,
    Status,
    Template,
    TemplateVersion,
    User,
)
from app.services.notifications import notify_user

log = logging.getLogger(__name__)

# За сколько дней до окончания срока предупреждать. 0 — срок уже истёк.
REMINDER_THRESHOLDS = (2, 1, 0)
FINAL_STATUSES = ("ACCEPTED", "REJECTED")
EXCLUDED_STATUSES = ("DRAFT",) + FINAL_STATUSES


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _days_label(days: int, is_overdue: bool) -> str:
    if is_overdue:
        return "Срок рассмотрения заявки истёк"
    if days == 1:
        return "Остался 1 день до окончания срока рассмотрения заявки"
    if 2 <= days <= 4:
        return f"Осталось {days} дня до окончания срока рассмотрения заявки"
    return f"Осталось {days} дней до окончания срока рассмотрения заявки"


def threshold_for(due_at: datetime, now: datetime) -> int | None:
    """Возвращает порог напоминания: 0 при просрочке, иначе 1..3 или None."""
    delta = _utc(due_at) - now
    if delta.total_seconds() <= 0:
        return 0
    days_left = math.ceil(delta.total_seconds() / 86400)
    if days_left <= 1:
        return 1
    if days_left <= 2:
        return 2
    return None


def process_deadline_reminders(db, now: datetime | None = None) -> int:
    """Создаёт напоминания для ответственных сотрудников (или очереди)."""
    now = now or datetime.now(timezone.utc)
    stmt = (
        select(Application)
        .join(Status, Application.status_id == Status.id)
        .join(TemplateVersion, Application.template_version_id == TemplateVersion.id)
        .join(Template, TemplateVersion.template_id == Template.id)
        .where(
            Application.due_at.is_not(None),
            Status.code.not_in(EXCLUDED_STATUSES),
        )
    )
    apps = db.scalars(stmt).all()
    sent = 0
    for app in apps:
        threshold = threshold_for(app.due_at, now)
        if threshold is None:
            continue
        exists = db.get(ApplicationDeadlineReminder, (app.id, threshold))
        if exists is not None:
            continue

        recipients: set = set()
        if app.assigned_employee_id is not None:
            recipients.add(app.assigned_employee_id)
        elif app.queue_id is not None:
            recipients.update(
                db.scalars(
                    select(QueueMember.employee_id).where(QueueMember.queue_id == app.queue_id)
                ).all()
            )
        if not recipients:
            continue

        due_label = _utc(app.due_at).astimezone(timezone.utc).strftime("%d.%m.%Y %H:%M UTC")
        title = _days_label(threshold, threshold == 0)
        message = (
            f"Заявка {app.number or ''} «{app.template_version.template.name}». "
            f"Срок рассмотрения: до {due_label}."
        ).strip()
        for recipient_id in recipients:
            user = db.get(User, recipient_id)
            if user is None or not user.is_active:
                continue
            notify_user(
                db,
                recipient_id,
                f"{title} · {app.number or app.id}",
                message,
                application_id=app.id,
            )
        db.add(ApplicationDeadlineReminder(application_id=app.id, threshold_days=threshold, sent_at=now))
        sent += 1
    db.flush()
    return sent


def reset_reminders(db, application_id) -> None:
    """После изменения срока напоминания можно отправлять заново."""
    db.execute(
        delete(ApplicationDeadlineReminder).where(
            ApplicationDeadlineReminder.application_id == application_id
        )
    )


def _check() -> None:
    with SessionLocal.begin() as db:
        process_deadline_reminders(db)
