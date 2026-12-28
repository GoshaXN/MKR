"""Проверка API и настоящих триггеров в изолированной тестовой схеме PostgreSQL."""
import hashlib
from pathlib import Path

import pytest
from sqlalchemy import text

from tests.test_auth_and_rbac import API, actors, create_draft, password_hash, submit_draft, template_version_id  # noqa: F401

BASE = API + "/notifications/telegram"


@pytest.fixture
def telegram(db_sessions):
    with db_sessions.begin() as session:
        conn = session.connection()
        schema = conn.get_execution_options()["schema_translate_map"][None]
        assert schema.startswith("rbac_test_") and schema.isidentifier()
        conn.exec_driver_sql(f'SET LOCAL search_path TO "{schema}"')
        file = Path(__file__).resolve().parents[2] / "db/09_telegram.sql"
        # Внешняя транзакция принадлежит фикстуре. Миграция откатится с ней.
        sql = file.read_text(encoding="utf-8").split("BEGIN;", 1)[1].rsplit("COMMIT;", 1)[0]
        conn.connection.driver_connection.execute(sql)
        session.execute(text("INSERT INTO telegram_runtime(bot_id,username) VALUES(42,'TestBot')"))


def test_token_rotation_and_owner(client, actors, db_sessions, telegram):
    owner = actors["owner"]
    assert client.post(BASE + "/link").status_code == 401
    assert client.post(BASE + "/link", headers=actors["reviewer"]).status_code == 403
    first = client.post(BASE + "/link", headers=owner).json()["url"]
    url = client.post(BASE + "/link", headers=owner).json()["url"]
    assert url.startswith("https://t.me/TestBot?start=") and first != url
    token = url.split("=")[1]
    assert len(token) == 43
    with db_sessions() as session:
        digest, login, valid = session.execute(text("""
            SELECT token_hash,login,expires_at BETWEEN now() AND now()+interval '15 minutes'
            FROM telegram_links l JOIN users u ON u.id=l.user_id
        """)).one()
        assert login == "owner" and valid and digest == hashlib.sha256(token.encode()).hexdigest()
    assert client.delete(BASE, headers=owner).status_code == 204
    with db_sessions() as session:
        assert not session.scalar(text("SELECT count(*) FROM telegram_links"))


def test_outbox_for_submitted_only(client, actors, db_sessions, telegram, template_version_id):
    owner = actors["owner"]
    assert client.post(BASE + "/link", headers=owner).status_code == 200
    with db_sessions.begin() as session:
        session.execute(text("""
            UPDATE user_notification_settings SET telegram_enabled=true,
              telegram_chat_id='9000000000',telegram_bot_id=42
        """))
    path = create_draft(client, owner, template_version_id)
    with db_sessions() as session:
        assert not session.scalar(text("SELECT count(*) FROM telegram_outbox"))
    submitted = submit_draft(client, path, owner)
    client.get(path, headers=actors["reviewer"]).raise_for_status()
    with db_sessions() as session:
        # В этом тесте все HTTP-запросы выполняются в одной внешней транзакции.
        number, chat, labels = session.execute(text("SELECT number,chat_id,changes FROM telegram_outbox")).one()
        assert number == submitted["number"] and chat == "9000000000"
        assert "В работе" in " ".join(labels)
    assert client.delete(BASE, headers=owner).status_code == 204
    with db_sessions() as session:
        assert not session.scalar(text("SELECT count(*) FROM telegram_outbox"))


def test_grade_form_and_scan_notifications(client, actors, db_sessions, telegram, template_version_id):
    """Один факт в очереди на изменение, без данных бланка и имени скана."""
    from tests.sprint4.test_grade_change_flow import _grade_mismatch_submit

    student, staff = actors["owner"], actors["reviewer"]
    created = _grade_mismatch_submit(client, actors, db_sessions)
    url = f"{API}/applications/{created['id']}"
    client.get(url, headers=staff).raise_for_status()
    client.post(BASE + "/link", headers=student).raise_for_status()
    with db_sessions.begin() as session:
        session.execute(text("""
            UPDATE user_notification_settings SET telegram_enabled=true,
              telegram_chat_id='9000000000',telegram_bot_id=42
            WHERE user_id=(SELECT id FROM users WHERE login='owner')
        """))

    def events():
        with db_sessions.begin() as session:
            return session.execute(text("DELETE FROM telegram_outbox RETURNING changes")).scalars().all()

    form = {"grade": "секрет", "discipline": "Математика"}
    client.put(url + "/grade-change-form", headers=staff, json=form).raise_for_status()
    assert events() == [["Заполнен бланк изменения оценки."]]
    client.put(url + "/grade-change-form", headers=staff, json=form).raise_for_status()
    assert events() == []
    client.put(url + "/grade-change-form", headers=staff, json={"grade": "новая оценка"}).raise_for_status()
    assert events() == [["Обновлён бланк изменения оценки."]]
    for index, expected in enumerate(["Загружен подписанный скан", "Подписанный скан заменён"]):
        response = client.post(url + "/signed-scan", headers=staff, files={
            "upload": ("личное.pdf", f"%PDF-1.4 test {index}".encode(), "application/pdf"),
        })
        assert response.status_code == 201 and response.json()["scan_confirmed_at"] is None
        [labels] = events()
        assert len(labels) == 1 and labels[0].startswith(expected) and "личное" not in labels[0]
        client.post(url + "/signed-scan/confirm", headers=staff).raise_for_status()
        assert events() == [["Подписанный скан подтверждён."]]
        client.post(url + "/signed-scan/confirm", headers=staff).raise_for_status()
        assert events() == []
