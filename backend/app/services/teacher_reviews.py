"""Передача обращения преподавателю. Все изменения блокируют строку заявки первой."""
import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.session import SessionLocal, get_db
from app.models.models import Application, TeacherReview, TeacherReviewSettings, User
from app.services.notifications import notify_user

log = logging.getLogger(__name__)


def utc(value: datetime) -> datetime:
    # SQLite в автономных тестах возвращает даты без смещения.
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def deadline_days(db: Session) -> int:
    row = db.get(TeacherReviewSettings, 1)
    return row.deadline_days if row else 3


def tell(db: Session, app: Application, recipient: UUID, title: str, message: str):
    # Уведомления преподавателю и ответственному доставляются внутри сайта и по
    # подключённым каналам (включая почту с общей SMTP-почты приёмной).
    notify_user(db, recipient, f"{title} · {app.number or app.id}", message,
                application_id=app.id)


def assign_once(db: Session, app: Application, employee: User):
    if app.assigned_employee_id is None:
        app.assigned_employee_id = employee.id
        tell(db, app, employee.id, "Вы назначены ответственным",
             "Проверьте обращение и зафиксируйте решение в карточке заявки.")


def open_review(app: Application) -> TeacherReview | None:
    return next((r for r in app.teacher_reviews if not r.answered_at and not r.cancelled_at), None)


def expired(review: TeacherReview, now: datetime) -> bool:
    return (review.answered_at is None and review.cancelled_at is None
            and (review.overdue_at is not None or utc(review.due_at) < now))


def mark_late(db: Session, app: Application, review: TeacherReview, now: datetime):
    if review.overdue_at is None and expired(review, now):
        review.overdue_at = now
        tell(db, app, app.assigned_employee_id, "Ответ преподавателя просрочен",
             f"{review.teacher_name}. Срок истёк {utc(review.due_at):%d.%m.%Y в %H:%M} UTC. "
             "Свяжитесь с преподавателем или верните заявку в работу.")


def forward(db: Session, app: Application, teacher_id: UUID | None, name: str | None,
            now: datetime):
    # Нельзя угадывать адресата по части фамилии. При совпадении ФИО нужен UUID.
    raw = name or (app.form_data or {}).get("teacher_name")
    label = raw.strip() if isinstance(raw, str) else ""
    teachers = select(User).where(User.role == "EMPLOYEE", User.is_active.is_(True),
                                  User.is_teacher.is_(True))
    teacher = None
    if teacher_id:
        teacher = db.scalar(teachers.where(User.id == teacher_id))
        if teacher is None:
            raise HTTPException(422, "Выберите действующего преподавателя")
    elif label:
        key = " ".join(label.split()).casefold()
        matches = [u for u in db.scalars(teachers)
                   if " ".join((u.full_name or u.login).split()).casefold() == key]
        if len(matches) > 1:
            raise HTTPException(422, "ФИО совпадают. Выберите преподавателя из списка")
        teacher = matches[0] if matches else None

    due = now + timedelta(days=deadline_days(db))
    review = TeacherReview(
        teacher_id=teacher.id if teacher else None,
        teacher_name=(teacher.full_name or teacher.login) if teacher else label or "Внешний преподаватель",
        sent_at=now, due_at=due,
    )
    app.teacher_reviews.insert(0, review)
    if teacher:
        tell(db, app, teacher.id, "Новое обращение студента",
             f"Рассмотрите обращение и зафиксируйте результат в карточке до "
             f"{due:%d.%m.%Y в %H:%M} UTC.")


def transition(db: Session, app: Application, payload, now: datetime):
    """Вызывается под FOR UPDATE до смены статуса, в той же транзакции."""
    review = open_review(app)
    if payload.status != "AT_TEACHER":
        if payload.teacher_id is not None or payload.teacher_name is not None:
            raise HTTPException(422, "Адресат задаётся только при передаче преподавателю")
        if review and payload.status is not None:
            mark_late(db, app, review, now)
            review.cancelled_at = now
        return
    if review:
        if ((payload.teacher_id and payload.teacher_id != review.teacher_id) or
                (payload.teacher_name and payload.teacher_name.strip() != review.teacher_name)):
            raise HTTPException(409, "Сначала верните заявку в работу")
        return  # повтор запроса не продлевает срок и не дублирует уведомление
    forward(db, app, payload.teacher_id, payload.teacher_name, now)


def process_overdue(db: Session, now: datetime | None = None) -> int:
    now = now or datetime.now(timezone.utc)
    rows = db.execute(
        select(Application, TeacherReview)
        .join(TeacherReview, TeacherReview.application_id == Application.id)
        .where(TeacherReview.answered_at.is_(None), TeacherReview.cancelled_at.is_(None),
               TeacherReview.overdue_at.is_(None), TeacherReview.due_at < now)
        .with_for_update(of=(Application, TeacherReview), skip_locked=True)
    ).all()
    for app, review in rows:
        mark_late(db, app, review, now)
    db.flush()
    return len(rows)


def _check():
    with SessionLocal.begin() as db:
        process_overdue(db)


async def _watch(stop: asyncio.Event):
    from app.services import deadline_reminders

    while not stop.is_set():
        try:
            await asyncio.to_thread(_check)
        except Exception:
            log.exception("Не удалось проверить сроки преподавателей")
        try:
            await asyncio.to_thread(deadline_reminders._check)
        except Exception:
            log.exception("Не удалось отправить напоминания о сроках рассмотрения")
        try:
            await asyncio.wait_for(stop.wait(), timeout=30)
        except asyncio.TimeoutError:
            pass


@asynccontextmanager
async def lifespan(app):
    # TestClient подменяет БД, фоновый поток не должен обращаться к основной.
    if get_db in app.dependency_overrides:
        yield
        return
    stop = asyncio.Event()
    task = asyncio.create_task(_watch(stop))
    try:
        yield
    finally:
        stop.set()
        await task
