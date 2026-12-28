from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import desc, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.api.deps import require_roles
from app.core.security import hash_password, validate_login, validate_password_strength
from app.db.session import get_db
from app.models.models import (
    AuditLog,
    Queue,
    QueueMember,
    StudentProfile,
    User,
    UserSession,
)
from app.schemas.schemas import (
    AdminUserCreateRequest,
    AdminUserItem,
    AdminUserUpdateRequest,
    PaginatedResponse,
    StudentProfileOut,
)

router = APIRouter(
    prefix="/admin/users",
    tags=["admin-users"],
)


def _serialize_admin_user(user: User) -> AdminUserItem:
    profile = None
    if user.role == "STUDENT":
        profile = (
            StudentProfileOut.model_validate(user.student_profile)
            if user.student_profile is not None
            else StudentProfileOut()
        )
    return AdminUserItem(
        id=user.id,
        login=user.login,
        role=user.role,
        is_teacher=user.is_teacher,
        is_active=user.is_active,
        full_name=user.full_name,
        email=user.email,
        created_at=user.created_at,
        student_profile=profile,
    )


@router.get("", response_model=PaginatedResponse[AdminUserItem])
def list_admin_users(
    q: str | None = Query(default=None, max_length=100),
    role: str | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=100),
    _: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> PaginatedResponse[AdminUserItem]:
    stmt = select(User)
    if q and q.strip():
        term = q.strip()
        stmt = stmt.where(
            or_(
                User.login.icontains(term, autoescape=True),
                User.full_name.icontains(term, autoescape=True),
                User.email.icontains(term, autoescape=True),
            )
        )
    if role:
        stmt = stmt.where(User.role == role.upper())
    if is_active is not None:
        stmt = stmt.where(User.is_active.is_(is_active))

    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.options(selectinload(User.student_profile))
        .order_by(desc(User.created_at))
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    return PaginatedResponse(
        items=[_serialize_admin_user(u) for u in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=AdminUserItem, status_code=status.HTTP_201_CREATED)
def create_admin_user(
    payload: AdminUserCreateRequest,
    admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> AdminUserItem:
    try:
        login = validate_login(payload.login)
        validate_password_strength(payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    if db.scalar(select(User.id).where(User.login == login)) is not None:
        raise HTTPException(status_code=409, detail="Пользователь с таким логином уже существует")

    is_teacher = bool(payload.is_teacher) if payload.role == "EMPLOYEE" else False
    user = User(
        login=login,
        password_hash=hash_password(payload.password),
        role=payload.role,
        is_teacher=is_teacher,
        is_active=payload.is_active,
        full_name=payload.full_name.strip() if payload.full_name else None,
        email=str(payload.email) if payload.email else None,
    )
    db.add(user)
    db.flush()

    if user.role == "STUDENT":
        profile = StudentProfile(
            user_id=user.id,
            group_name=payload.group_name.strip() if payload.group_name else None,
            course=payload.course,
            programme=payload.programme.strip() if payload.programme else None,
            department=payload.department.strip() if payload.department else None,
        )
        db.add(profile)
        user.student_profile = profile
    elif user.role == "EMPLOYEE":
        default_queue = db.scalar(
            select(Queue).where(Queue.is_default.is_(True), Queue.is_active.is_(True))
        )
        if default_queue is not None:
            db.add(QueueMember(queue_id=default_queue.id, employee_id=user.id))

    db.add(
        AuditLog(
            actor_id=admin.id,
            action="USER_CREATED",
            details={
                "target_user_id": str(user.id),
                "login": user.login,
                "role": user.role,
                "is_teacher": user.is_teacher,
                "is_active": user.is_active,
            },
        )
    )
    db.commit()
    db.refresh(user)
    return _serialize_admin_user(user)


@router.patch("/{user_id}", response_model=AdminUserItem)
def update_admin_user(
    user_id: UUID,
    payload: AdminUserUpdateRequest,
    admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> AdminUserItem:
    user = db.scalar(
        select(User).options(selectinload(User.student_profile)).where(User.id == user_id)
    )
    if user is None:
        raise HTTPException(status_code=404, detail="Пользователь не найден")

    fields_set = set(payload.model_fields_set)
    next_role = payload.role if "role" in fields_set and payload.role is not None else user.role
    next_active = (
        payload.is_active if "is_active" in fields_set and payload.is_active is not None else user.is_active
    )

    # Защита последнего активного администратора
    if user.role == "ADMIN" and user.is_active and (next_role != "ADMIN" or not next_active):
        remaining = (
            db.scalar(
                select(func.count())
                .select_from(User)
                .where(User.role == "ADMIN", User.is_active.is_(True), User.id != user.id)
            )
            or 0
        )
        if remaining == 0:
            raise HTTPException(
                status_code=409,
                detail="Нельзя деактивировать или сменить роль единственного активного администратора",
            )

    if "login" in fields_set and payload.login is not None:
        try:
            new_login = validate_login(payload.login)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if new_login != user.login:
            exists = db.scalar(select(User.id).where(User.login == new_login, User.id != user.id))
            if exists is not None:
                raise HTTPException(status_code=409, detail="Логин уже занят")
            user.login = new_login

    revoke_sessions = False
    if "password" in fields_set and payload.password:
        try:
            validate_password_strength(payload.password)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        user.password_hash = hash_password(payload.password)
        revoke_sessions = True

    if "full_name" in fields_set:
        user.full_name = payload.full_name.strip() if payload.full_name else None
    if "email" in fields_set:
        user.email = str(payload.email) if payload.email else None

    role_changed = next_role != user.role
    user.role = next_role
    if next_role != "EMPLOYEE":
        user.is_teacher = False
    elif "is_teacher" in fields_set and payload.is_teacher is not None:
        user.is_teacher = payload.is_teacher

    if not next_active and user.is_active:
        revoke_sessions = True
    user.is_active = next_active

    if next_role == "STUDENT":
        profile = user.student_profile
        if profile is None:
            profile = StudentProfile(user_id=user.id)
            db.add(profile)
            user.student_profile = profile
        if "group_name" in fields_set:
            profile.group_name = payload.group_name.strip() if payload.group_name else None
        if "course" in fields_set:
            profile.course = payload.course
        if "programme" in fields_set:
            profile.programme = payload.programme.strip() if payload.programme else None
        if "department" in fields_set:
            profile.department = payload.department.strip() if payload.department else None
    elif next_role == "EMPLOYEE" and role_changed:
        default_queue = db.scalar(
            select(Queue).where(Queue.is_default.is_(True), Queue.is_active.is_(True))
        )
        if default_queue is not None:
            exists_member = db.scalar(
                select(QueueMember.employee_id).where(
                    QueueMember.queue_id == default_queue.id,
                    QueueMember.employee_id == user.id,
                )
            )
            if exists_member is None:
                db.add(QueueMember(queue_id=default_queue.id, employee_id=user.id))

    if revoke_sessions:
        db.execute(
            update(UserSession)
            .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
            .values(revoked_at=datetime.now(timezone.utc))
        )

    db.add(
        AuditLog(
            actor_id=admin.id,
            action="USER_UPDATED",
            details={
                "target_user_id": str(user.id),
                "login": user.login,
                "role": user.role,
                "is_teacher": user.is_teacher,
                "is_active": user.is_active,
                "changed_fields": sorted(f for f in fields_set if f != "password"),
                "password_reset": "password" in fields_set and bool(payload.password),
            },
        )
    )
    db.commit()
    db.refresh(user)
    return _serialize_admin_user(user)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_admin_user(
    user_id: UUID,
    admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
):
    if user_id == admin.id:
        raise HTTPException(status_code=409, detail="Нельзя удалить собственную учётную запись")

    user = db.scalar(select(User).where(User.id == user_id))
    if user is None:
        raise HTTPException(status_code=404, detail="Пользователь не найден")

    if user.role == "ADMIN" and user.is_active:
        remaining = (
            db.scalar(
                select(func.count())
                .select_from(User)
                .where(User.role == "ADMIN", User.is_active.is_(True), User.id != user.id)
            )
            or 0
        )
        if remaining == 0:
            raise HTTPException(
                status_code=409,
                detail="Нельзя удалить единственного активного администратора",
            )

    try:
        # Очищаем профиль, сессии и членство в очередях перед удалением
        db.execute(select(StudentProfile).where(StudentProfile.user_id == user.id))
        profile = db.get(StudentProfile, user.id)
        if profile is not None:
            db.delete(profile)
        for sess in db.scalars(select(UserSession).where(UserSession.user_id == user.id)).all():
            db.delete(sess)
        for qm in db.scalars(select(QueueMember).where(QueueMember.employee_id == user.id)).all():
            db.delete(qm)
        db.delete(user)
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Нельзя удалить пользователя, у которого есть заявки или история действий. Вы можете заблокировать учётную запись.",
        ) from exc

    db.add(
        AuditLog(
            actor_id=admin.id,
            action="USER_DELETED",
            details={"target_user_id": str(user_id), "login": user.login},
        )
    )
    db.commit()
    return None
