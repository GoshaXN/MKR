from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.security import hash_session_token
from app.db.session import get_db
from app.models.models import User, UserSession

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthContext:
    user: User
    session: UserSession


def get_auth_context(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> AuthContext:
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Требуется авторизация",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token_hash = hash_session_token(credentials.credentials)
    now = datetime.now(timezone.utc)

    stmt = (
        select(UserSession)
        .options(
            selectinload(UserSession.user).selectinload(User.student_profile),
            selectinload(UserSession.user).selectinload(User.notification_settings),
        )
        .where(
            UserSession.credential_hash == token_hash,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
    )
    user_session = db.scalar(stmt)
    if user_session is None or user_session.user is None or not user_session.user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Сессия недействительна или истекла",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return AuthContext(user=user_session.user, session=user_session)


def get_current_user(auth: AuthContext = Depends(get_auth_context)) -> User:
    return auth.user


def require_roles(*allowed_roles: str) -> Callable[[User], User]:
    def _dependency(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Доступ запрещён",
            )
        return current_user

    return _dependency


def require_teacher(current_user: User = Depends(require_roles("EMPLOYEE"))) -> User:
    if not current_user.is_teacher:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Доступ запрещён",
        )
    return current_user


def is_student_profile_complete(user: User) -> bool:
    """Профиль студента считается заполненным, если указаны ФИО и учебная группа."""
    if user.role != "STUDENT":
        return True
    has_name = bool(user.full_name and user.full_name.strip())
    has_group = bool(
        user.student_profile is not None
        and user.student_profile.group_name
        and user.student_profile.group_name.strip()
    )
    return has_name and has_group


def ensure_complete_student_profile(user: User) -> None:
    if not is_student_profile_complete(user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Для доступа к заявлениям необходимо заполнить профиль (ФИО и учебную группу)",
        )
