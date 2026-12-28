"""
Автотесты Спринта 2: регистрация, вход, выход, SHA-256 сессии, Argon2id пароли и проверка ролей.
Запуск: pytest -v (для интеграционных тестов задайте TEST_DATABASE_URL).
"""
import hashlib
from uuid import UUID

import pytest
from sqlalchemy import select

from app import cli
from app.core.config import settings
from app.core.security import generate_session_token, hash_password, session_expires_at, verify_password
from app.models.models import (
    ApplicationStatusHistory, Decision, Queue, QueueMember, Status,
    StoredFile, StudentProfile, Template, TemplateVersion, User, UserSession,
)

API = "/api/v1"
APPLICATIONS = f"{API}/applications"
PASSWORD = "TestPassword123"


def test_password_hashing_and_session_sha256() -> None:
    hashed = hash_password("SecurePass123")
    assert hashed.startswith("$argon2")
    assert "SecurePass123" not in hashed
    assert verify_password("SecurePass123", hashed) is True
    assert verify_password("WrongPass123", hashed) is False


def test_register_ignores_admin_role_and_login_flow(client, db_sessions) -> None:
    # UC 01: попытка передать роль ADMIN при саморегистрации игнорируется
    reg_resp = client.post(
        "/api/v1/auth/register",
        json={"login": "test_student_s2", "password": "Password123", "role": "ADMIN"},
    )
    assert reg_resp.status_code == 201
    body = reg_resp.json()
    assert body["role"] == "STUDENT"

    # UC 02: неверный пароль возвращает единое сообщение
    bad_login = client.post(
        "/api/v1/auth/login",
        json={"login": "test_student_s2", "password": "WrongPassword1"},
    )
    assert bad_login.status_code == 401
    assert bad_login.json()["detail"] == "Не удалось войти"

    # UC 02: успешный вход и проверка хранения SHA-256 в sessions.credential_hash
    ok_login = client.post(
        "/api/v1/auth/login",
        json={"login": "test_student_s2", "password": "Password123"},
    )
    assert ok_login.status_code == 200
    token = ok_login.json()["access_token"]
    expected_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()

    with db_sessions() as db:
        session_row = db.scalar(
            select(UserSession).where(UserSession.credential_hash == expected_hash)
        )
        assert session_row is not None
        user_row = db.scalar(select(User).where(User.login == "test_student_s2"))
        assert user_row is not None
        assert user_row.role == "STUDENT"

    # GET /users/me с Bearer-токеном
    me_resp = client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"})
    assert me_resp.status_code == 200
    assert me_resp.json()["login"] == "test_student_s2"
    edited = client.patch(
        f"{API}/users/me",
        headers={"Authorization": f"Bearer {token}"},
        json={"full_name": "Студент", "role": "ADMIN", "is_teacher": True},
    )
    assert edited.status_code == 200
    assert edited.json()["role"] == "STUDENT"
    assert edited.json()["is_teacher"] is False

    # UC 04: студент не имеет доступа к админ-эндпоинту
    admin_resp = client.get("/api/v1/admin/health", headers={"Authorization": f"Bearer {token}"})
    assert admin_resp.status_code == 403

    # UC 03: выход отзывает сессию
    logout_resp = client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {token}"})
    assert logout_resp.status_code == 204

    me_after = client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"})
    assert me_after.status_code == 401


@pytest.fixture(scope="session")
def password_hash():
    return hash_password(PASSWORD)


@pytest.fixture
def actors(db_sessions, password_hash):
    accounts = {
        "owner": "STUDENT",
        "other_student": "STUDENT",
        "reviewer": "EMPLOYEE",
        "other_employee": "EMPLOYEE",
        "admin": "ADMIN",
    }
    actors = {"guest": {}}
    with db_sessions.begin() as db:
        queue = Queue(name="Тестовая очередь", is_default=True)
        db.add(queue)
        db.flush()
        for login, role in accounts.items():
            user = User(
                login=login,
                role=role,
                email_verified=role == "STUDENT",
                email=f"{login}@example.org" if role == "STUDENT" else None,
                password_hash=password_hash,
                full_name=f"Пользователь {login}" if role == "STUDENT" else None,
            )
            db.add(user)
            db.flush()
            if role == "STUDENT":
                db.add(StudentProfile(user_id=user.id, group_name="ИВТ-21-1"))
            token, token_hash = generate_session_token()
            db.add(UserSession(
                user_id=user.id, credential_hash=token_hash, expires_at=session_expires_at(1),
            ))
            actors[login] = {"Authorization": f"Bearer {token}"}
            if login == "reviewer":
                db.add(QueueMember(queue_id=queue.id, employee_id=user.id))
        # Студент с незаполненным профилем для проверки ограничения доступа
        inc = User(login="incomplete_student", role="STUDENT", password_hash=password_hash)
        db.add(inc)
        db.flush()
        db.add(StudentProfile(user_id=inc.id))
        inc_token, inc_hash = generate_session_token()
        db.add(UserSession(
            user_id=inc.id, credential_hash=inc_hash, expires_at=session_expires_at(1),
        ))
        actors["incomplete_student"] = {"Authorization": f"Bearer {inc_token}"}
    return actors


@pytest.fixture
def template_version_id(db_sessions):
    with db_sessions.begin() as db:
        for status_code, status_name in (
            ("DRAFT", "Черновик"),
            ("SUBMITTED", "Подано"),
            ("IN_PROGRESS", "В работе"),
            ("UNDER_REVIEW", "На рассмотрении"),
            ("AT_RESPONSIBLE", "У ответственного"),
            ("AT_TEACHER", "У преподавателя"),
            ("IN_SYSTEM_UPDATE", "В системе изменения"),
            ("ACCEPTED", "Принято"),
            ("REJECTED", "Отклонено"),
        ):
            db.add(Status(code=status_code, name=status_name))
        template = Template(code="DOCUMENT_REQUEST", name="Запрос документа")
        db.add(template)
        db.flush()
        version = TemplateVersion(
            template_id=template.id, version=1, document_layout="", file_policy={},
            form_schema={"fields": [{"name": "reason", "required": True}]},
        )
        db.add(version)
        db.flush()
        return str(version.id)


def create_draft(client, headers, template_version_id):
    response = client.post(
        APPLICATIONS,
        headers=headers,
        json={"template_version_id": template_version_id, "form_data": {"reason": "Справка"}},
    )
    assert response.status_code == 201
    assert response.json()["status"] == "DRAFT"
    return f"{APPLICATIONS}/{response.json()['id']}"


def submit_draft(client, url, headers):
    response = client.patch(url, headers=headers, json={"submit": True, "pep_confirmed": True})
    assert response.status_code == 200
    assert response.json()["status"] == "SUBMITTED"
    return response.json()


def history(db, application_id):
    return db.execute(
        select(Status.code, ApplicationStatusHistory.changed_by)
        .join(ApplicationStatusHistory, Status.id == ApplicationStatusHistory.new_status_id)
        .where(ApplicationStatusHistory.application_id == UUID(application_id))
        .order_by(ApplicationStatusHistory.changed_at, ApplicationStatusHistory.id)
    ).all()


@pytest.mark.parametrize(("actor", "expected"), [
    ("owner", 403), ("reviewer", 403), ("admin", 200), ("guest", 401),
])
def test_admin_health_requires_admin(client, actors, actor, expected):
    assert client.get(f"{API}/health").status_code == 200
    response = client.get(f"{API}/admin/health", headers=actors[actor])
    assert response.status_code == expected
    if actor == "admin":
        assert response.json() == {"status": "ok", "database": "ok", "storage": "ok"}


@pytest.mark.parametrize("forbidden_fields", [
    {"status": "DRAFT"},
    {"status": "SUBMITTED"},
    {"status": "UNDER_REVIEW"},
    {"status": "ACCEPTED", "decision_text": "Решение"},
    {"status": "REJECTED", "decision_text": "Решение"},
    {"status": None},
    {"decision_text": "Решение"},
    {"decision_text": None},
    {"status": "ACCEPTED", "submit": True, "pep_confirmed": True},
])
def test_student_cannot_set_status_or_decision(
    client, db_sessions, actors, template_version_id, forbidden_fields
):
    owner = actors["owner"]
    url = create_draft(client, owner, template_version_id)
    for existing in ("DRAFT", "SUBMITTED"):
        before = client.get(url, headers=owner).json()
        assert before["status"] == existing
        with db_sessions() as db:
            original_history = history(db, before["id"])
        response = client.patch(url, headers=owner, json=forbidden_fields)
        assert response.status_code == 403
        assert client.get(url, headers=owner).json() == before
        with db_sessions() as db:
            assert history(db, before["id"]) == original_history
            assert db.get(Decision, UUID(before["id"])) is None
        if existing == "DRAFT":
            submit_draft(client, url, owner)


@pytest.mark.parametrize("field", ["status_id", "student_id", "queue_id", "assigned_employee_id"])
def test_application_rejects_internal_fields(client, actors, template_version_id, field):
    owner = actors["owner"]
    response = client.post(
        APPLICATIONS, headers=owner, json={"template_version_id": template_version_id, field: None},
    )
    assert response.status_code == 422
    assert client.get(APPLICATIONS, headers=owner).json()["items"] == []
    url = create_draft(client, owner, template_version_id)
    assert client.patch(url, headers=owner, json={field: None}).status_code == 422


def test_student_can_submit_new_application_with_server_selected_status(
    client, actors, template_version_id
):
    owner = actors["owner"]
    payload = {
        "template_version_id": template_version_id, "form_data": {"reason": "Справка"},
        "submit": True, "pep_confirmed": True,
    }
    for fields in ({"status": "ACCEPTED"}, {"decision_text": "Решение"}):
        response = client.post(APPLICATIONS, headers=owner, json={**payload, **fields})
        assert response.status_code == 422
    assert client.get(APPLICATIONS, headers=owner).json()["items"] == []
    response = client.post(APPLICATIONS, headers=owner, json=payload)
    assert response.status_code == 201
    assert response.json()["status"] == "SUBMITTED"


def test_student_can_edit_and_submit_only_own_draft(client, actors, template_version_id):
    owner = actors["owner"]
    other_student = actors["other_student"]
    url = create_draft(client, owner, template_version_id)
    assert client.get(APPLICATIONS, headers=other_student).json()["items"] == []
    assert client.get(url, headers=other_student).status_code == 404
    assert client.patch(url, headers=other_student, json={"submit": True}).status_code == 404
    assert client.delete(url, headers=other_student).status_code == 404
    edited = client.patch(url, headers=owner, json={"form_data": {"reason": "Выписка"}})
    assert edited.status_code == 200
    assert edited.json()["form_data"] == {"reason": "Выписка"}
    assert edited.json()["status"] == "DRAFT"
    assert client.patch(url, headers=owner, json={"submit": True}).status_code == 422
    submitted = submit_draft(client, url, owner)
    assert submitted["number"]
    assert submitted["queue_id"]
    assert client.patch(url, headers=owner, json={"submit": True}).status_code == 409
    assert client.delete(url, headers=owner).status_code == 409
    another_draft = create_draft(client, owner, template_version_id)
    assert client.delete(another_draft, headers=owner).status_code == 204


@pytest.mark.parametrize("final_status", ["ACCEPTED", "REJECTED"])
def test_only_employee_with_access_can_process_application(
    client, db_sessions, actors, template_version_id, final_status
):
    owner = actors["owner"]
    reviewer = actors["reviewer"]
    url = create_draft(client, owner, template_version_id)
    review = {"status": "UNDER_REVIEW"}
    assert client.patch(url, headers=reviewer, json=review).status_code == 404
    submitted = submit_draft(client, url, owner)
    assert client.patch(url, headers=actors["guest"], json=review).status_code == 401
    assert client.patch(url, headers=actors["admin"], json=review).status_code == 403
    assert client.patch(url, headers=actors["other_employee"], json=review).status_code == 404
    assert client.patch(url, headers=reviewer, json={"status": "DRAFT"}).status_code == 422
    assert client.patch(url, headers=reviewer, json={**review, "form_data": None}).status_code == 403

    response = client.patch(url, headers=reviewer, json=review)
    assert response.status_code == 200
    assert response.json()["status"] == "UNDER_REVIEW"
    assert client.patch(url, headers=reviewer, json={"status": final_status}).status_code == 422
    response = client.patch(
        url, headers=reviewer, json={"status": final_status, "decision_text": "Решение"},
    )
    assert response.status_code == 200
    assert response.json()["status"] == final_status
    assert client.get(url, headers=owner).json()["decision_text"] == "Решение"
    with db_sessions() as db:
        owner_id = db.scalar(select(User.id).where(User.login == "owner"))
        reviewer_id = db.scalar(select(User.id).where(User.login == "reviewer"))
        changes = history(db, submitted["id"])
        assert set(changes) == {
            ("DRAFT", owner_id),
            ("SUBMITTED", owner_id),
            ("UNDER_REVIEW", reviewer_id),
            (final_status, reviewer_id),
        }
        assert len(changes) == 4
        assert db.get(Decision, UUID(submitted["id"])).employee_id == reviewer_id


def test_scholarship_grade_mismatch_is_prioritized(client, db_sessions, actors, template_version_id):
    owner = actors["owner"]
    other_student = actors["other_student"]
    reviewer = actors["reviewer"]

    with db_sessions.begin() as db:
        template = Template(code="GRADE_MISMATCH", name="Несоответствие оценок")
        db.add(template)
        db.flush()
        version = TemplateVersion(
            template_id=template.id, version=1, document_layout="", file_policy={},
            form_schema={"fields": [{"name": "discipline", "required": True}]},
        )
        db.add(version)
        db.flush()
        grade_version_id = str(version.id)

    # Стипендиат подаёт заявление раньше — оно всё равно должно быть первым в очереди.
    scholarship = client.post(
        APPLICATIONS,
        headers=owner,
        json={
            "template_version_id": grade_version_id,
            "form_data": {"discipline": "Математика"},
            "is_scholarship_holder": True,
        },
    )
    assert scholarship.status_code == 201
    assert scholarship.json()["is_scholarship_holder"] is True
    scholarship_url = f"{APPLICATIONS}/{scholarship.json()['id']}"
    submitted = submit_draft(client, scholarship_url, owner)
    assert submitted["is_scholarship_holder"] is True

    ordinary = client.post(
        APPLICATIONS,
        headers=other_student,
        json={
            "template_version_id": template_version_id,
            "form_data": {"reason": "Справка"},
            "submit": True,
            "pep_confirmed": True,
        },
    )
    assert ordinary.status_code == 201
    assert ordinary.json()["is_scholarship_holder"] is False

    queue = client.get(f"{APPLICATIONS}?page=1&page_size=50", headers=reviewer)
    assert queue.status_code == 200
    items = queue.json()["items"]
    assert [item["id"] for item in items][:2] == [
        submitted["id"],
        ordinary.json()["id"],
    ]

    # Признак игнорируется для заявлений других типов.
    ignored = client.post(
        APPLICATIONS,
        headers=owner,
        json={
            "template_version_id": template_version_id,
            "form_data": {"reason": "Справка"},
            "is_scholarship_holder": True,
        },
    )
    assert ignored.status_code == 201
    assert ignored.json()["is_scholarship_holder"] is False


def test_authorization_uses_current_database_role(client, db_sessions, actors):
    admin = actors["admin"]
    assert client.get(f"{API}/admin/health", headers=admin).status_code == 200
    with db_sessions.begin() as db:
        user = db.scalar(select(User).where(User.login == "admin"))
        user.role = "STUDENT"
    assert client.get(f"{API}/admin/health", headers=admin).status_code == 403


def test_seed_requires_explicit_privileged_credentials(db_sessions, monkeypatch):
    monkeypatch.setattr(cli, "SessionLocal", db_sessions)
    monkeypatch.setattr(settings, "FIRST_ADMIN_PASSWORD", "")
    monkeypatch.setattr(settings, "FIRST_EMPLOYEE_PASSWORD", "")
    cli.seed()
    with db_sessions() as db:
        assert db.scalars(select(User)).all() == []
    monkeypatch.setattr(settings, "FIRST_ADMIN_PASSWORD", "SetupAdmin123")
    monkeypatch.setattr(settings, "FIRST_EMPLOYEE_PASSWORD", "SetupEmployee123")
    cli.seed()
    cli.seed()
    with db_sessions() as db:
        users = {user.role: user for user in db.scalars(select(User))}
        assert set(users) == {"ADMIN", "EMPLOYEE"}
        assert verify_password("SetupAdmin123", users["ADMIN"].password_hash)
        assert verify_password("SetupEmployee123", users["EMPLOYEE"].password_hash)
        assert db.scalar(select(QueueMember.employee_id)) == users["EMPLOYEE"].id


def test_reset_password_revokes_admin_session(client, db_sessions, actors, monkeypatch):
    monkeypatch.setattr(cli, "SessionLocal", db_sessions)
    cli.reset_password("admin", "NewPassword123")
    assert client.get(f"{API}/admin/health", headers=actors["admin"]).status_code == 401
    response = client.post(f"{API}/auth/login", json={"login": "admin", "password": PASSWORD})
    assert response.status_code == 401
    response = client.post(f"{API}/auth/login", json={"login": "admin", "password": "NewPassword123"})
    assert response.status_code == 200
    assert response.json()["user"]["role"] == "ADMIN"


def test_incomplete_profile_restricts_access_to_applications(client, actors, template_version_id):
    inc = actors["incomplete_student"]
    assert client.get(f"{API}/templates", headers=inc).status_code == 403
    assert client.get(APPLICATIONS, headers=inc).status_code == 403
    assert (
        client.post(
            APPLICATIONS,
            headers=inc,
            json={"template_version_id": template_version_id, "form_data": {"reason": "Справка"}},
        ).status_code
        == 403
    )

    # После заполнения ФИО и учебной группы доступ открывается
    updated = client.patch(
        f"{API}/users/me",
        headers=inc,
        json={"full_name": "Иванов Иван", "group_name": "ИВТ-22-1"},
    )
    assert updated.status_code == 200
    assert updated.json()["profile_complete"] is True
    assert client.get(f"{API}/templates", headers=inc).status_code == 200
    assert client.get(APPLICATIONS, headers=inc).status_code == 200


def test_employee_open_sets_in_progress_extended_statuses_contacts_and_edit_response(
    client, actors, template_version_id
):
    owner = actors["owner"]
    reviewer = actors["reviewer"]
    url = create_draft(client, owner, template_version_id)
    submitted = submit_draft(client, url, owner)
    assert submitted["due_at"] is not None

    # Сотрудник открывает заявку -> статус автоматически становится «В работе» (IN_PROGRESS)
    opened = client.get(url, headers=reviewer)
    assert opened.status_code == 200
    assert opened.json()["status"] == "IN_PROGRESS"

    # Студент получает уведомление о переводе в работу
    notifs = client.get(f"{API}/notifications", headers=owner)
    assert notifs.status_code == 200
    assert notifs.json()["unread_count"] >= 1

    # Расширенные статусы
    for next_status in ("AT_RESPONSIBLE", "AT_TEACHER", "IN_SYSTEM_UPDATE"):
        resp = client.patch(url, headers=reviewer, json={"status": next_status})
        assert resp.status_code == 200
        assert resp.json()["status"] == next_status

    # Фиксация связи с преподавателем
    contact_resp = client.post(
        f"{url}/teacher-contacts",
        headers=reviewer,
        json={
            "teacher_name": "Петров Пётр Петрович",
            "contact_method": "TELEGRAM",
            "contact_details": "@petrov",
            "summary": "Преподаватель подтвердил оценку",
        },
    )
    assert contact_resp.status_code == 201
    assert len(client.get(url, headers=reviewer).json()["teacher_contacts"]) == 1

    # Отклонение -> редактирование ответа -> отзыв замечания
    rejected = client.patch(
        url, headers=reviewer, json={"status": "REJECTED", "decision_text": "Не хватает подписи"}
    )
    assert rejected.status_code == 200
    edited = client.patch(url, headers=reviewer, json={"decision_text": "Уточните дату"})
    assert edited.status_code == 200
    assert edited.json()["decision_text"] == "Уточните дату"

    revoked = client.patch(
        url, headers=reviewer, json={"clear_decision": True, "status": "IN_PROGRESS"}
    )
    assert revoked.status_code == 200
    assert revoked.json()["status"] == "IN_PROGRESS"
    assert revoked.json()["decision_text"] is None


def test_deadlines_notifications_and_admin_users(client, actors, template_version_id):
    reviewer = actors["reviewer"]
    admin = actors["admin"]
    owner = actors["owner"]

    # Сотрудник регулирует сроки заявок
    deadlines = client.get(f"{API}/deadlines", headers=reviewer)
    assert deadlines.status_code == 200
    tpl_id = deadlines.json()[0]["id"]
    upd_dl = client.patch(f"{API}/deadlines/{tpl_id}", headers=reviewer, json={"deadline_days": 14})
    assert upd_dl.status_code == 200
    assert upd_dl.json()["deadline_days"] == 14

    # Настройка уведомлений (Email, Telegram, Max)
    client.patch(f"{API}/users/me", headers=owner, json={"email": "student@example.edu"})
    ns = client.patch(
        f"{API}/notifications/settings",
        headers=owner,
        json={
            "email_enabled": True,
            "max_enabled": True,
            "max_contact": "max_student_id",
        },
    )
    assert ns.status_code == 200
    assert ns.json()["telegram_enabled"] is False
    manual = {"telegram_enabled": True, "telegram_chat_id": "@student_tg"}
    assert client.patch(f"{API}/notifications/settings", headers=owner, json=manual).status_code == 422
    assert client.patch(f"{API}/users/me", headers=owner, json=manual).json()["notification_settings"]["telegram_chat_id"] is None
    assert ns.json()["max_enabled"] is True
    assert client.post(f"{API}/notifications/test", headers=owner).status_code == 201

    # Администратор добавляет, редактирует и изменяет пользователя
    created = client.post(
        f"{API}/admin/users",
        headers=admin,
        json={
            "login": "new_emp_admin",
            "password": "StrongPassword123",
            "role": "EMPLOYEE",
            "is_teacher": True,
            "full_name": "Сидоров Сидор",
            "email": "sidorov@example.edu",
        },
    )
    assert created.status_code == 201
    new_user_id = created.json()["id"]

    modified = client.patch(
        f"{API}/admin/users/{new_user_id}",
        headers=admin,
        json={"full_name": "Сидоров С.С.", "is_active": False},
    )
    assert modified.status_code == 200
    assert modified.json()["full_name"] == "Сидоров С.С."
    assert modified.json()["is_active"] is False


def test_search_uses_literal_substrings(client, actors, db_sessions):
    with db_sessions.begin() as db:
        for login, name in (("reviewer", "O'Neil 25%_A/B"), ("other_employee", "O'Neil 250XA/B")):
            teacher = db.scalar(select(User).where(User.login == login))
            teacher.is_teacher = True
            teacher.full_name = name
    for path, role in (("/teachers", "owner"), ("/admin/users", "admin")):
        for term in ("25%", "_A/", "o'neil 25%_a/b"):
            result = client.get(f"{API}{path}", headers=actors[role], params={"q": term})
            assert result.status_code == 200
            names = [row["full_name"] for row in result.json()["items"]]
            assert "O'Neil 25%_A/B" in names
            assert "O'Neil 250XA/B" not in names


def test_attachment_preview_is_private(client, actors, template_version_id, db_sessions):
    url = create_draft(client, actors["owner"], template_version_id)
    content = b"Example: a < b & b > c"
    response = client.post(
        f"{url}/files", headers=actors["owner"],
        files={"upload": ("справка.txt", content, "text/plain")},
    )
    assert response.status_code == 201
    path = f"{url}/files/{response.json()['id']}/content"
    preview = client.get(path, headers=actors["owner"])
    assert preview.status_code == 200
    assert preview.content == content
    assert preview.headers["content-type"].startswith("text/plain")
    assert preview.headers["content-disposition"].startswith("inline")
    assert preview.headers["x-content-type-options"] == "nosniff"
    assert preview.headers["cache-control"] == "no-store"
    assert "default-src 'none'" in preview.headers["content-security-policy"]
    assert client.get(path, headers=actors["other_student"]).status_code == 404
    assert client.get(path, headers=actors["admin"]).status_code == 403

    # Устаревшие метаданные не должны включать предпросмотр неизвестного типа.
    with db_sessions.begin() as db:
        db.get(StoredFile, UUID(response.json()["id"])).media_type = "application/octet-stream"
    download = client.get(path, headers=actors["owner"])
    assert download.content == content
    assert download.headers["content-type"] == "application/octet-stream"
    assert download.headers["content-disposition"].startswith("attachment")


@pytest.mark.parametrize("reason", ["", "  \t "])
def test_required_text_can_be_drafted_but_not_submitted(client, actors, template_version_id, reason):
    headers = actors["owner"]
    payload = {"template_version_id": template_version_id, "form_data": {"reason": reason}}
    draft = client.post(APPLICATIONS, headers=headers, json=payload)
    assert draft.status_code == 201
    url = f"{APPLICATIONS}/{draft.json()['id']}"
    submit = {"submit": True, "pep_confirmed": True}
    assert client.patch(url, headers=headers, json=submit).status_code == 422
    assert client.get(url, headers=headers).json()["status"] == "DRAFT"
    assert client.post(APPLICATIONS, headers=headers, json={**payload, **submit}).status_code == 422


@pytest.mark.parametrize(("filename", "size", "expected"), [
    ("example.bin", 1, 415),
    ("large.pdf", 3 * 1024 * 1024 + 1, 413),
    ("note.txt", 0, 422),
])
def test_rejected_attachment_is_not_saved(
    client, actors, template_version_id, filename, size, expected,
):
    headers = actors["owner"]
    url = create_draft(client, headers, template_version_id)
    result = client.post(f"{url}/files", headers=headers, files={"upload": (filename, b"x" * size)})
    assert result.status_code == expected
    assert client.get(url, headers=headers).json()["files"] == []
