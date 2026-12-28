"""Сроки и внутрисистемные уведомления. Работает с SQLite и PostgreSQL."""
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.models.models import TeacherReview, User
from app.services.teacher_reviews import process_overdue
from tests.test_auth_and_rbac import API, create_draft, submit_draft

SETTING = f"{API}/admin/teacher-deadline"


@pytest.fixture
def case(client, actors, db_sessions, template_version_id):
    with db_sessions.begin() as db:
        teacher = db.scalar(select(User).where(User.login == "other_employee"))
        teacher.is_teacher = True
        teacher.full_name = "Тестовый Преподаватель"
        teacher_id = str(teacher.id)
    url = create_draft(client, actors["owner"], template_version_id)
    submit_draft(client, url, actors["owner"])
    return url, teacher_id


def notices(client, headers):
    response = client.get(f"{API}/notifications", headers=headers)
    assert response.status_code == 200
    return response.json()["items"]


def send(client, actors, case):
    url, teacher_id = case
    response = client.patch(url, headers=actors["reviewer"],
                            json={"status": "AT_TEACHER", "teacher_id": teacher_id})
    assert response.status_code == 200, response.text
    return response.json()["teacher_reviews"][0]


def age(db_sessions, review):
    with db_sessions.begin() as db:
        row = db.get(TeacherReview, UUID(review["id"]))
        row.sent_at = datetime.now(timezone.utc) - timedelta(days=4)
        row.due_at = row.sent_at + timedelta(days=3)


def reply_url(case, r):
    return f"{case[0]}/teacher-reviews/{r['id']}/reply"


def test_setting_only_admin_and_only_future(client, actors, case):
    admin = actors["admin"]
    assert client.get(SETTING, headers=admin).json() == {"deadline_days": 3}
    for role in ["reviewer", "owner", "other_employee"]:
        assert client.get(SETTING, headers=actors[role]).status_code == 403
        assert client.put(SETTING, headers=actors[role], json={"deadline_days": 2}).status_code == 403
    for invalid in [0, -1, 366, 1.2, True, "4"]:
        assert client.put(SETTING, headers=admin, json={"deadline_days": invalid}).status_code == 422
    r = send(client, actors, case)
    assert datetime.fromisoformat(r["due_at"]) - datetime.fromisoformat(r["sent_at"]) == timedelta(days=3)
    assert client.put(SETTING, headers=admin, json={"deadline_days": 6}).status_code == 200
    assert client.get(SETTING, headers=admin).json()["deadline_days"] == 6
    assert datetime.fromisoformat(send(client, actors, case)["due_at"]) == datetime.fromisoformat(r["due_at"])
    moved = client.patch(case[0], headers=actors["reviewer"], json={"status": "IN_PROGRESS"})
    assert moved.json()["teacher_reviews"][0]["cancelled_at"]
    again = send(client, actors, case)
    assert again["id"] != r["id"]
    assert datetime.fromisoformat(again["due_at"]) - datetime.fromisoformat(again["sent_at"]) == timedelta(days=6)


def test_assignment_teacher_and_reply(client, actors, case):
    url, teacher_id = case
    staff, teacher = actors["reviewer"], actors["other_employee"]
    assert client.get(url, headers=teacher).status_code == 404
    for _ in range(2):
        initial = client.get(url, headers=staff).json()
    assert len(notices(client, staff)) == 1
    assert "назначены" in notices(client, staff)[0]["title"]
    r = send(client, actors, case)
    assert send(client, actors, case)["id"] == r["id"]
    assert r["teacher_id"] == teacher_id
    inbox = notices(client, teacher)
    assert len(inbox) == 1
    assert inbox[0]["application_id"] == initial["id"]
    assert inbox[0]["channels"] == [{"channel": "IN_APP", "status": "delivered"}]
    assert not inbox[0]["is_read"]
    assert "зафиксируйте" in inbox[0]["message"]
    assert client.get(url, headers=teacher).json()["can_manage"] is False
    assert client.patch(url, headers=teacher, json={"status": "IN_PROGRESS"}).status_code == 403
    reply = reply_url(case, r)
    for headers in [actors["owner"], staff]:
        assert client.post(reply, headers=headers, json={"result": "Да"}).status_code == 403
    assert client.post(reply, headers=teacher, json={"result": "   "}).status_code == 422
    response = client.post(reply, headers=teacher, json={"result": "  Оценка подтверждена  "})
    assert response.status_code == 200
    assert response.json()["status"] == "AT_RESPONSIBLE"
    assert client.post(reply, headers=teacher, json={"result": "Ещё раз"}).status_code == 409
    final = client.get(url, headers=staff).json()
    assert final["teacher_reviews"][0]["result"] == "Оценка подтверждена"
    assert final["due_at"] == initial["due_at"] and final["teacher_due_at"] is None
    assert final["decision_text"] is None
    assert client.get(url, headers=actors["owner"]).json()["teacher_reviews"] == []
    assert len(notices(client, staff)) == 2
    assert any("Получен ответ" in n["title"] for n in notices(client, staff))


def test_deadline_boundary_and_single_alert(client, actors, case, db_sessions):
    r = send(client, actors, case)
    with db_sessions.begin() as db:
        deadline = datetime.fromisoformat(r["due_at"])
        assert process_overdue(db, deadline) == 0
    age(db_sessions, r)
    with db_sessions.begin() as db:
        assert process_overdue(db) == 1
        assert process_overdue(db) == 0
    employee = actors["reviewer"]
    assert client.get(case[0], headers=employee).json()["teacher_overdue"]
    assert client.get(f"{API}/applications", headers=employee).json()["items"][0]["teacher_overdue"]
    assert len([n for n in notices(client, employee) if "просрочен" in n["title"]]) == 1
    assert len(notices(client, actors["other_employee"])) == 1


def test_reply_before_next_background_check(client, actors, case, db_sessions):
    r = send(client, actors, case)
    age(db_sessions, r)
    response = client.post(reply_url(case, r), headers=actors["other_employee"], json={"result": "Ответ"})
    assert response.json()["teacher_reviews"][0]["overdue_at"]
    assert response.json()["teacher_overdue"] is False
    with db_sessions.begin() as db:
        assert process_overdue(db) == 0
    titles = [n["title"] for n in notices(client, actors["reviewer"])]
    assert len(titles) == 3 and any("просрочен" in title for title in titles)


def test_invalid_recipient_and_manual_external_reply(client, actors, case):
    url, _ = case
    staff = actors["reviewer"]
    assert client.patch(url, headers=staff, json={
        "teacher_id": str(uuid4()), "status": "AT_TEACHER"
    }).status_code == 422
    assert notices(client, staff) == []
    r = client.patch(url, headers=staff, json={
        "teacher_name": "Внешний педагог", "status": "AT_TEACHER"
    }).json()["teacher_reviews"][0]
    assert r["teacher_id"] is None and notices(client, actors["other_employee"]) == []
    assert client.post(reply_url(case, r), headers=staff, json={"result": "По телефону"}).status_code == 200


def test_name_matching_and_cancelled_review(client, actors, case, db_sessions):
    url, teacher_id = case
    staff = actors["reviewer"]
    response = client.patch(url, headers=staff, json={
        "teacher_name": "  тестовый   преподаватель ", "status": "AT_TEACHER"
    })
    r = response.json()["teacher_reviews"][0]
    assert r["teacher_id"] == teacher_id
    client.patch(url, headers=staff, json={"status": "AT_RESPONSIBLE"})
    age(db_sessions, r)
    with db_sessions.begin() as db:
        assert process_overdue(db) == 0
    assert client.get(url, headers=actors["other_employee"]).status_code == 404
    assert len(notices(client, staff)) == 1
