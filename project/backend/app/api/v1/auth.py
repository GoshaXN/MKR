from datetime import datetime, timedelta, timezone
import hashlib
import secrets

from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.responses import HTMLResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import AuthContext, get_auth_context
from app.core.config import settings
from app.core.security import (
    generate_session_token,
    hash_password,
    password_needs_rehash,
    session_expires_at,
    validate_login,
    validate_password_strength,
    verify_password,
)
from app.db.session import get_db
from app.models.models import EmailVerificationToken, StudentProfile, User, UserSession
from app.services.notifications import _send_email
from app.schemas.schemas import (
    LoginRequest,
    LoginResponse,
    LoginUserSummary,
    RegisterRequest,
    RegisterResponse,
)

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
)
def register_student(
    payload: RegisterRequest,
    db: Session = Depends(get_db),
) -> RegisterResponse:
    """
    UC 01 Регистрация студента.
    Роль STUDENT всегда назначается сервером (переданные извне роли игнорируются).
    """
    try:
        login = validate_login(payload.login)
        validate_password_strength(payload.password)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    existing = db.scalar(select(User.id).where(User.login == login))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Логин уже занят. Выберите другой логин.",
        )

    user = User(
        login=login,
        password_hash=hash_password(payload.password),
        role="STUDENT",
        is_teacher=False,
        is_active=True,
    )
    db.add(user)
    db.flush()

    profile = StudentProfile(user_id=user.id)
    db.add(profile)
    db.commit()
    db.refresh(user)

    return RegisterResponse(id=user.id, login=user.login, role=user.role)


@router.post("/login", response_model=LoginResponse)
def login(
    payload: LoginRequest,
    db: Session = Depends(get_db),
) -> LoginResponse:
    """
    UC 02 Вход в систему.
    При неверном логине/пароле или заблокированной учётной записи возвращает единое
    сообщение «Не удалось войти».
    """
    login_clean = payload.login.strip()
    user = db.scalar(select(User).where(User.login == login_clean))

    if (
        user is None
        or not user.is_active
        or not verify_password(payload.password, user.password_hash)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Не удалось войти",
        )

    if password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(payload.password)

    raw_token, token_hash = generate_session_token()
    expires = session_expires_at(settings.SESSION_TTL_HOURS)

    db.add(
        UserSession(
            user_id=user.id,
            credential_hash=token_hash,
            expires_at=expires,
        )
    )
    db.commit()

    return LoginResponse(
        access_token=raw_token,
        token_type="bearer",
        expires_at=expires,
        user=LoginUserSummary(
            id=user.id,
            role=user.role,
            is_teacher=user.is_teacher,
            full_name=user.full_name,
        ),
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> Response:
    """UC 03 Выход и завершение текущей сессии."""
    auth.session.revoked_at = datetime.now(timezone.utc)
    db.add(auth.session)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/email/verification/request")
def request_email_verification(
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
):
    """Отправляет одноразовую ссылку подтверждения на email текущего пользователя."""
    user = auth.user
    if not user.email:
        raise HTTPException(status_code=400, detail="Сначала укажите электронную почту в профиле")
    if user.email_verified:
        return {"message": "Электронная почта уже подтверждена"}
    if not settings.SMTP_HOST or not settings.SMTP_FROM:
        raise HTTPException(status_code=503, detail="Отправка писем не настроена: администратору нужно заполнить SMTP_HOST и SMTP_FROM в .env")

    now = datetime.now(timezone.utc)
    # Ограничиваем повторную отправку: не чаще одного письма в минуту.
    recent = db.scalar(
        select(EmailVerificationToken).where(
            EmailVerificationToken.user_id == user.id,
            EmailVerificationToken.created_at >= now - timedelta(minutes=1),
        ).limit(1)
    )
    if recent is not None:
        raise HTTPException(status_code=429, detail="Повторно запросить письмо можно через минуту")

    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    db.add(EmailVerificationToken(
        user_id=user.id,
        token_hash=token_hash,
        expires_at=now + timedelta(hours=24),
    ))
    db.flush()
    verify_url = f"{settings.PUBLIC_API_URL.rstrip('/')}{settings.API_V1_PREFIX}/auth/email/verify?token={raw_token}"
    result = _send_email(
        user.email,
        "Подтверждение электронной почты — Электронная приёмная",
        "Для подтверждения адреса электронной почты откройте ссылку (действует 24 часа):\n\n"
        + verify_url
        + "\n\nЕсли вы не запрашивали подтверждение, просто проигнорируйте это письмо.",
    )
    if result.get("status") != "sent":
        db.rollback()
        raise HTTPException(status_code=503, detail="Не удалось отправить письмо. Проверьте настройки SMTP.")
    db.commit()
    return {"message": "Письмо с подтверждением отправлено. Проверьте входящие и папку «Спам»."}


@router.get("/email/verify", response_class=HTMLResponse)
def verify_email(token: str, db: Session = Depends(get_db)):
    """Проверяет одноразовый токен, сохраняя только его SHA-256-хеш."""
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    record = db.scalar(
        select(EmailVerificationToken).where(EmailVerificationToken.token_hash == token_hash)
    )
    now = datetime.now(timezone.utc)
    if record is None or record.used_at is not None or record.expires_at <= now:
        return HTMLResponse(
            "<!doctype html><html lang='ru'><meta charset='utf-8'><title>Ссылка недействительна</title>"
            "<h2>Ссылка недействительна или срок её действия истёк.</h2><p>Запросите новое письмо в профиле.</p></html>",
            status_code=400,
        )
    user = db.get(User, record.user_id)
    if user is None or not user.email:
        return HTMLResponse("<h2>Не удалось подтвердить адрес электронной почты.</h2>", status_code=400)
    user.email_verified = True
    user.email_verified_at = now
    record.used_at = now
    # Все остальные незавершённые ссылки этого пользователя становятся недействительными.
    db.query(EmailVerificationToken).filter(
        EmailVerificationToken.user_id == user.id,
        EmailVerificationToken.id != record.id,
        EmailVerificationToken.used_at.is_(None),
    ).update({"used_at": now}, synchronize_session=False)
    db.commit()
    return HTMLResponse(
        "<!doctype html><html lang='ru'><meta charset='utf-8'><title>Почта подтверждена</title>"
        "<h2>Электронная почта успешно подтверждена!</h2>"
        "<p>Теперь вернитесь в электронную приёмную и обновите страницу профиля.</p></html>"
    )
