from pathlib import Path
from typing import List

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    PROJECT_NAME: str = "Электронная приёмная студентов"
    API_V1_PREFIX: str = "/api/v1"

    DATABASE_URL: str = (
        "postgresql+psycopg://postgres@localhost:5432/electronic_reception"
    )
    SESSION_TTL_HOURS: int = 24 * 7  # 7 дней по умолчанию
    FILE_STORAGE_DIR: Path = Path("./storage")

    CORS_ORIGINS: List[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    # Начальные учётные записи создаются только при заданных паролях.
    FIRST_ADMIN_LOGIN: str = "admin"
    FIRST_ADMIN_PASSWORD: str = ""
    FIRST_ADMIN_FULL_NAME: str = "Администратор системы"
    FIRST_EMPLOYEE_LOGIN: str = "employee1"
    FIRST_EMPLOYEE_PASSWORD: str = ""

    # Внешние каналы уведомлений (необязательные; при отсутствии сохраняются внутри системы)
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""
    SMTP_USE_TLS: bool = True
    PUBLIC_API_URL: str = "http://localhost:8000"
    TELEGRAM_BOT_TOKEN: str = ""
    MAX_BOT_TOKEN: str = ""
    MAX_API_URL: str = "https://botapi.max.ru/messages"

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: object) -> List[str]:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        if isinstance(value, list):
            return [str(item) for item in value]
        return ["http://localhost:5173"]


settings = Settings()
