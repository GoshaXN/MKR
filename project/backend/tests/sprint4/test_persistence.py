"""Check stored data through a fresh session after each API operation."""
from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.models.models import Application, ApplicationStatusHistory as History, Queue, Status, User
from tests.test_auth_and_rbac import APPLICATIONS, create_draft, submit_draft


@pytest.fixture
def draft(client, actors, template_version_id):
    url = create_draft(client, actors["owner"], template_version_id)
    return url, UUID(url.rsplit("/", 1)[1])


def transitions(db, key):
    rows = db.scalars(select(History).where(History.application_id == key))
    return [(db.get(Status, h.previous_status_id).code if h.previous_status_id else None,
             db.get(Status, h.new_status_id).code, h.changed_by) for h in rows]


def test_draft_snapshot(draft, db_sessions, template_version_id):
    _, key = draft
    with db_sessions() as db:
        item = db.get(Application, key)
        owner = db.scalar(select(User).where(User.login == "owner"))
        assert item.student_id == owner.id
        assert item.template_version_id == UUID(template_version_id)
        assert item.form_data == {"reason": "Справка"}
        assert item.profile_snapshot["full_name"] == owner.full_name
        assert item.profile_snapshot["group_name"] == owner.student_profile.group_name
        assert item.status.code == "DRAFT"
        assert item.number is item.submitted_at is item.due_at is None
        assert transitions(db, key) == [(None, "DRAFT", owner.id)]


def test_edit_then_submit(client, actors, draft, db_sessions):
    url, key = draft
    data = {"reason": "Характеристика № 2 — для практики"}
    headers = actors["owner"]
    assert client.patch(url, headers=headers, json={"form_data": data}).status_code == 200
    with db_sessions() as db:
        item = db.get(Application, key)
        assert item.form_data == data
        assert transitions(db, key) == [(None, "DRAFT", item.student_id)]
    body = submit_draft(client, url, headers)
    with db_sessions() as db:
        item = db.get(Application, key)
        assert item.form_data == data
        assert item.pep_confirmed and item.status.code == "SUBMITTED"
        assert item.number and item.number == body["number"]
        assert item.due_at - item.submitted_at == timedelta(days=5)
        assert item.queue_id == db.scalar(select(Queue.id).where(Queue.is_default.is_(True)))
        changes = transitions(db, key)
        assert len(changes) == 2
        assert set(changes) == {(None, "DRAFT", item.student_id),
                                ("DRAFT", "SUBMITTED", item.student_id)}


@pytest.mark.parametrize("reason,signed", [("Новое значение", False), ("  ", True)])
def test_failed_submission_is_atomic(client, actors, draft, db_sessions, reason, signed):
    url, key = draft
    response = client.patch(url, headers=actors["owner"], json={
        "submit": True, "pep_confirmed": signed, "form_data": {"reason": reason},
    })
    assert response.status_code == 422
    with db_sessions() as db:
        item = db.get(Application, key)
        assert item.form_data == {"reason": "Справка"}
        assert item.status.code == "DRAFT" and not item.pep_confirmed
        assert item.submitted_at is item.number is item.due_at is None
        assert transitions(db, key) == [(None, "DRAFT", item.student_id)]


def test_missing_template_leaves_no_rows(client, actors, db_sessions):
    response = client.post(APPLICATIONS, headers=actors["owner"],
                           json={"template_version_id": str(uuid4()), "form_data": {}})
    assert response.status_code == 404
    with db_sessions() as db:
        assert db.scalar(select(Application.id)) is None
        assert db.scalar(select(History.id)) is None


def test_delete_cascades_only_for_selected_draft(client, actors, draft, db_sessions, template_version_id):
    url, key = draft
    other = create_draft(client, actors["other_student"], template_version_id)
    other_key = UUID(other.rsplit("/", 1)[1])
    assert client.delete(url, headers=actors["owner"]).status_code == 204
    with db_sessions() as db:
        assert db.get(Application, key) is None
        assert transitions(db, key) == []
        assert db.get(Application, other_key) is not None
        assert len(transitions(db, other_key)) == 1
