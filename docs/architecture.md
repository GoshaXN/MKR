# Архитектура системы — C4 Model

Диаграммы отражают фактическую архитектуру текущего MVP. Интеграция с YSTU намеренно не входит в эту версию.

## C4 — уровень 1: System Context

```mermaid
flowchart LR
    Student[Студент] -->|Создаёт и отслеживает заявления| System[Электронная приёмная студентов]
    Employee[Сотрудник дирекции / преподаватель] -->|Рассматривает заявки, меняет статусы, отвечает| System
    Admin[Администратор] -->|Управляет пользователями, шаблонами и настройками| System
    Guest[Гость] -->|Просматривает публичную информацию| System
    System -->|Изменения заявок| Telegram[Telegram Bot API]
    System -->|Письма подтверждения и уведомления| SMTP[SMTP-сервер]
```

## C4 — уровень 2: Container

```mermaid
flowchart TB
    Browser[Браузер пользователя]
    FE[Frontend: React + TypeScript + Vite + Tailwind]
    BE[Backend API: Python + FastAPI]
    DB[(PostgreSQL)]
    Files[(Файловое хранилище)]
    SMTP[SMTP-сервер]
    Browser -->|HTTP / HTTPS| FE
    FE -->|REST API + Bearer token| BE
    BE -->|SQLAlchemy / psycopg| DB
    Bot[Бот на Go] <-->|Привязки и очередь событий| DB
    Bot <-->|HTTPS| Telegram[Telegram Bot API]
    BE -->|Вложения заявлений| Files
    BE -->|Email подтверждение и уведомления| SMTP
```

## C4 — уровень 3: основные backend-компоненты

```mermaid
flowchart TB
    API[FastAPI routers]
    AUTH[auth.py: регистрация, вход, подтверждение email]
    USERS[users.py: профиль пользователя]
    APPS[applications.py: заявки, статусы, PDF]
    DEPS[deps.py: авторизация и RBAC]
    NOTIFY[notifications.py: Email, MAX, in-app, тест Telegram]
    MODELS[SQLAlchemy models]
    DB[(PostgreSQL)]
    API --> TG[telegram.py]
    TG --> DB
    API --> AUTH
    API --> USERS
    API --> APPS
    AUTH --> DEPS
    USERS --> DEPS
    APPS --> DEPS
    AUTH --> NOTIFY
    APPS --> NOTIFY
    AUTH --> MODELS
    USERS --> MODELS
    APPS --> MODELS
    MODELS --> DB
```

## Принятые решения и ограничения

- Пользовательские роли: студент, сотрудник, администратор; публичные страницы доступны гостям.
- Email подтверждается одноразовой ссылкой, токен хранится в БД только в виде SHA-256-хеша, срок действия — 24 часа.
- Для реальной отправки писем обязательны SMTP-настройки в `.env`.
- Отправка заявления блокируется, пока адрес электронной почты не подтверждён.
- Отметка электронной подписи заявления сохраняется в `applications.pep_confirmed`; время подтверждения — в `applications.pep_confirmed_at`.
- PDF по несоответствию оценок является проектом бланка и требует согласования официальной формы с ЯГТУ.
- Интеграция с YSTU в текущем MVP не реализуется.

[Как работают привязка Telegram и очередь событий](telegram.md)
