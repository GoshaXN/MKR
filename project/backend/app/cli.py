"""
CLI для инициализации начальных данных (Спринт 2).
Запуск: python -m app.cli seed
"""
import argparse
from datetime import datetime, timezone
from getpass import getpass

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import hash_password, validate_login, validate_password_strength
from app.db.session import SessionLocal
from app.models.models import Queue, QueueMember, Status, User, UserSession


def _create_initial_user(
    db: Session,
    login: str,
    password: str,
    role: str,
    *,
    full_name: str | None = None,
    is_teacher: bool = False,
) -> User | None:
    if not password:
        return None
    login = validate_login(login)
    validate_password_strength(password)
    existing = db.scalar(select(User).where(User.login == login))
    if existing is not None:
        if existing.role != role:
            raise ValueError(f"Логин {login} занят учётной записью с другой ролью.")
        return None

    user = User(
        login=login,
        password_hash=hash_password(password),
        role=role,
        is_teacher=is_teacher,
        full_name=full_name,
    )
    db.add(user)
    db.flush()
    return user


def seed() -> None:
    db = SessionLocal()
    try:
        # 1. Статусы
        default_statuses = [
            ("DRAFT", "Черновик"),
            ("SUBMITTED", "Подано"),
            ("IN_PROGRESS", "В работе"),
            ("UNDER_REVIEW", "На рассмотрении"),
            ("AT_RESPONSIBLE", "У ответственного"),
            ("AT_TEACHER", "У преподавателя"),
            ("IN_SYSTEM_UPDATE", "В системе изменения"),
            ("ACCEPTED", "Принято"),
            ("REJECTED", "Отклонено"),
        ]
        for code, name in default_statuses:
            existing_status = db.scalar(select(Status).where(Status.code == code))
            if existing_status is None:
                db.add(Status(code=code, name=name))
            elif existing_status.name != name:
                existing_status.name = name

        # 2. Общая очередь дирекции
        default_queue = db.scalar(
            select(Queue).where(Queue.is_default.is_(True), Queue.is_active.is_(True))
        )
        if default_queue is None:
            default_queue = Queue(
                name="Общая очередь дирекции",
                is_active=True,
                is_default=True,
            )
            db.add(default_queue)
            db.flush()

        _create_initial_user(
            db, settings.FIRST_ADMIN_LOGIN, settings.FIRST_ADMIN_PASSWORD, "ADMIN",
            full_name=settings.FIRST_ADMIN_FULL_NAME,
        )
        employee = _create_initial_user(
            db, settings.FIRST_EMPLOYEE_LOGIN, settings.FIRST_EMPLOYEE_PASSWORD,
            "EMPLOYEE", is_teacher=True,
        )
        if employee is not None:
            db.add(QueueMember(queue_id=default_queue.id, employee_id=employee.id))

        db.commit()
        print("Инициализация начальных данных завершена.")
    finally:
        db.close()


def reset_password(login: str, password: str) -> None:
    validate_password_strength(password)
    with SessionLocal.begin() as db:
        user = db.scalar(select(User).where(User.login == login))
        if user is None:
            raise ValueError("Учётная запись не найдена.")
        user.password_hash = hash_password(password)
        db.execute(
            update(UserSession)
            .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
            .values(revoked_at=datetime.now(timezone.utc))
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="CLI Электронной приёмной студентов")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("seed", help="Подготовить начальные данные")
    reset = commands.add_parser("reset-password", help="Сменить пароль и отозвать сессии")
    reset.add_argument("login", help="Логин учётной записи")
    args = parser.parse_args()
    try:
        if args.command == "seed":
            seed()
        else:
            password = getpass("Новый пароль: ")
            if password != getpass("Повторите пароль: "):
                raise ValueError("Пароли не совпадают.")
            reset_password(args.login, password)
    except ValueError as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
