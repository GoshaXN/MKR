import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone

import bcrypt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

_argon2_hasher = PasswordHasher(
    time_cost=3,
    memory_cost=65536,
    parallelism=4,
    hash_len=32,
    salt_len=16,
)

LOGIN_REGEX = re.compile(r"^[A-Za-z0-9._@-]{3,100}$")


def validate_login(login: str) -> str:
    cleaned = login.strip()
    if not LOGIN_REGEX.match(cleaned):
        raise ValueError(
            "Логин должен содержать от 3 до 100 символов (латинские буквы, цифры и . _ @ -)."
        )
    return cleaned


def validate_password_strength(password: str) -> None:
    if len(password) < 8:
        raise ValueError("Пароль должен содержать не менее 8 символов.")
    if len(password) > 128:
        raise ValueError("Пароль не должен превышать 128 символов.")
    has_letter = any(ch.isalpha() for ch in password)
    has_digit = any(ch.isdigit() for ch in password)
    if not (has_letter and has_digit):
        raise ValueError("Пароль должен содержать хотя бы одну букву и одну цифру.")


def hash_password(password: str) -> str:
    """Хэширование пароля с помощью Argon2id (запрещено хранение в открытом виде)."""
    return _argon2_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Проверка пароля против Argon2id или bcrypt хэша."""
    if not password_hash:
        return False
    if password_hash.startswith("$argon2"):
        try:
            return _argon2_hasher.verify(password_hash, password)
        except (VerifyMismatchError, VerificationError, InvalidHashError):
            return False
    if password_hash.startswith(("$2a$", "$2b$", "$2y$")):
        try:
            return bcrypt.checkpw(
                password.encode("utf-8"),
                password_hash.encode("utf-8"),
            )
        except ValueError:
            return False
    return False


def password_needs_rehash(password_hash: str) -> bool:
    if password_hash.startswith("$argon2"):
        return _argon2_hasher.check_needs_rehash(password_hash)
    return True


def generate_session_token() -> tuple[str, str]:
    """
    Генерирует криптостойкий Bearer-токен и его SHA-256 хэш (hex, 64 символа).
    Клиенту возвращается только raw_token; в sessions.credential_hash хранится только token_hash.
    """
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_session_token(raw_token)
    return raw_token, token_hash


def hash_session_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def session_expires_at(ttl_hours: int) -> datetime:
    return datetime.now(timezone.utc) + timedelta(hours=ttl_hours)
