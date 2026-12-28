from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, is_student_profile_complete
from app.api.v1.notifications import (
    apply_notification_settings_update,
    serialize_notification_settings,
)
from app.db.session import get_db
from app.models.models import EmailVerificationToken, StudentProfile, User
from app.schemas.schemas import StudentProfileOut, UserMeResponse, UserMeUpdateRequest

router = APIRouter(prefix="/users", tags=["users"])


def _serialize_user_me(user: User) -> UserMeResponse:
    profile = None
    if user.role == "STUDENT":
        if user.student_profile is not None:
            profile = StudentProfileOut.model_validate(user.student_profile)
        else:
            profile = StudentProfileOut()
    return UserMeResponse(
        id=user.id,
        login=user.login,
        role=user.role,
        is_teacher=user.is_teacher,
        is_active=user.is_active,
        full_name=user.full_name,
        email=user.email,
        email_verified=user.email_verified,
        student_profile=profile,
        profile_complete=is_student_profile_complete(user),
        notification_settings=serialize_notification_settings(user.notification_settings),
    )


@router.get("/me", response_model=UserMeResponse)
def get_me(current_user: User = Depends(get_current_user)) -> UserMeResponse:
    return _serialize_user_me(current_user)


@router.patch("/me", response_model=UserMeResponse)
def update_me(
    payload: UserMeUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserMeResponse:
    """Обновление профиля текущего пользователя (роль и состояние не изменяются)."""
    fields_set = payload.model_fields_set

    if "full_name" in fields_set:
        current_user.full_name = payload.full_name.strip() if payload.full_name else None
    if "email" in fields_set:
        new_email = str(payload.email).strip().lower() if payload.email else None
        if new_email != (current_user.email or None):
            current_user.email = new_email
            current_user.email_verified = False
            current_user.email_verified_at = None
            # Ссылки, отправленные на прежний адрес, не должны подтверждать новый адрес.
            db.query(EmailVerificationToken).filter(
                EmailVerificationToken.user_id == current_user.id,
                EmailVerificationToken.used_at.is_(None),
            ).update({"used_at": datetime.now(timezone.utc)}, synchronize_session=False)

    if current_user.role == "STUDENT":
        profile = current_user.student_profile
        if profile is None:
            profile = StudentProfile(user_id=current_user.id)
            db.add(profile)
            current_user.student_profile = profile

        if "group_name" in fields_set:
            profile.group_name = payload.group_name.strip() if payload.group_name else None
        if "course" in fields_set:
            profile.course = payload.course
        if "programme" in fields_set:
            profile.programme = payload.programme.strip() if payload.programme else None
        if "department" in fields_set:
            profile.department = payload.department.strip() if payload.department else None

    notif_fields = {
        "email_enabled",
        "telegram_enabled",
        "telegram_chat_id",
        "max_enabled",
        "max_contact",
    }
    if fields_set & notif_fields or "email" in fields_set:
        apply_notification_settings_update(
            db,
            current_user,
            fields_set=set(fields_set),
            email_enabled=payload.email_enabled,
            telegram_enabled=payload.telegram_enabled,
            telegram_chat_id=payload.telegram_chat_id,
            max_enabled=payload.max_enabled,
            max_contact=payload.max_contact,
        )

    db.add(current_user)
    db.commit()
    db.refresh(current_user)
    return _serialize_user_me(current_user)
