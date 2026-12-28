"""Бланк «Объяснительная записка», скан и напоминания о сроках."""
from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import select

from app.models.models import (
    Application,
    ApplicationDeadlineReminder,
    Notification,
    Template,
    TemplateVersion,
    User,
)
from app.services.deadline_reminders import process_deadline_reminders
from tests.test_auth_and_rbac import API, APPLICATIONS


def _grade_mismatch_submit(client, actors, db_sessions):
    with db_sessions.begin() as db:
        template = Template(code="GRADE_MISMATCH", name="Несоответствие оценок", deadline_days=5)
        db.add(template)
        db.flush()
        version = TemplateVersion(
            template_id=template.id,
            version=1,
            document_layout="",
            file_policy={},
            form_schema={"fields": [{"name": "discipline", "label": "Дисциплина", "required": True}]},
        )
        db.add(version)
        db.flush()
        version_id = str(version.id)
    response = client.post(
        APPLICATIONS,
        headers=actors["owner"],
        json={
            "template_version_id": version_id,
            "form_data": {
                "discipline": "Математика",
                "control_type": "Экзамен",
                "record_book_grade": "4",
                "teacher_name": "Петров Пётр Петрович",
            },
            "submit": True,
            "pep_confirmed": True,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_grade_change_form_scan_and_pdf(client, actors, db_sessions, template_version_id):
    owner = actors["owner"]
    reviewer = actors["reviewer"]
    created = _grade_mismatch_submit(client, actors, db_sessions)
    url = f"{APPLICATIONS}/{created['id']}"

    opened = client.get(url, headers=reviewer).json()
    assert opened["status"] == "IN_PROGRESS"
    assert opened["can_fill_grade_form"] is True
    assert opened["can_upload_scan"] is True
    assert opened["can_confirm_scan"] is False

    saved = client.put(
        f"{url}/grade-change-form",
        headers=reviewer,
        json={
            "record_number": "В-15",
            "discipline": "Математика",
            "change_summary": "Оценка не проставлена в ведомость",
            "grade": "отлично",
            "grade_received_details": "12.01.2026 на экзамене",
            "no_grade_reason": "Техническая ошибка",
            "teacher_signature_date": "13.01.2026",
            "record_change_number": "В-15",
            "record_change_date": "14.01.2026",
        },
    )
    assert saved.status_code == 200, saved.text
    form = saved.json()["grade_change_form"]
    assert form["discipline"] == "Математика"
    assert form["grade"] == "отлично"
    assert form["filled_by_name"] == "reviewer"

    pdf = client.get(f"{url}/grade-mismatch/pdf", headers=owner)
    assert pdf.status_code == 200
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content.startswith(b"%PDF")
    assert len(pdf.content) > 1000

    uploaded = client.post(
        f"{url}/signed-scan",
        headers=reviewer,
        files={"upload": ("scan.pdf", b"%PDF-1.4 signed scan", "application/pdf")},
    )
    assert uploaded.status_code == 201, uploaded.text
    body = uploaded.json()
    assert body["signed_scan"]["original_name"] == "scan.pdf"
    assert body["can_confirm_scan"] is True
    assert body["scan_confirmed_at"] is None

    confirmed = client.post(f"{url}/signed-scan/confirm", headers=reviewer)
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["scan_confirmed_at"] is not None
    assert confirmed.json()["scan_confirmed_by_name"] == "reviewer"
    assert confirmed.json()["can_confirm_scan"] is False

    student_view = client.get(url, headers=owner).json()
    assert student_view["signed_scan"]["original_name"] == "scan.pdf"
    assert student_view["scan_confirmed_at"] is not None
    scan_id = student_view["signed_scan"]["id"]
    content = client.get(f"{url}/files/{scan_id}/content", headers=owner)
    assert content.status_code == 200
    assert content.content == b"%PDF-1.4 signed scan"


def test_student_cannot_fill_form_or_upload_scan(client, actors, db_sessions, template_version_id):
    created = _grade_mismatch_submit(client, actors, db_sessions)
    url = f"{APPLICATIONS}/{created['id']}"
    assert client.put(f"{url}/grade-change-form", headers=actors["owner"], json={}).status_code == 403
    uploaded = client.post(
        f"{url}/signed-scan",
        headers=actors["owner"],
        files={"upload": ("scan.pdf", b"%PDF-1.4", "application/pdf")},
    )
    assert uploaded.status_code == 403
    assert client.post(f"{url}/signed-scan/confirm", headers=actors["owner"]).status_code == 403


def test_deadline_reminders_two_days_one_day_and_overdue(
    client, actors, db_sessions, template_version_id
):
    created = _grade_mismatch_submit(client, actors, db_sessions)
    url = f"{APPLICATIONS}/{created['id']}"
    opened = client.get(url, headers=actors["reviewer"]).json()
    application_id = UUID(opened["id"])
    due_at = datetime.fromisoformat(opened["due_at"])
    if due_at.tzinfo is None:
        due_at = due_at.replace(tzinfo=timezone.utc)

    with db_sessions.begin() as db:
        assert process_deadline_reminders(db, now=due_at - timedelta(days=3)) == 0
        assert process_deadline_reminders(db, now=due_at - timedelta(days=1, hours=23)) == 1
        assert process_deadline_reminders(db, now=due_at - timedelta(days=1, hours=23)) == 0
        assert process_deadline_reminders(db, now=due_at - timedelta(hours=23)) == 1
        assert process_deadline_reminders(db, now=due_at + timedelta(seconds=1)) == 1
        thresholds = set(
            db.scalars(
                select(ApplicationDeadlineReminder.threshold_days).where(
                    ApplicationDeadlineReminder.application_id == application_id
                )
            ).all()
        )
        assert thresholds == {2, 1, 0}
        reviewer_id = db.scalar(select(User.id).where(User.login == "reviewer"))
        titles = db.scalars(
            select(Notification.title).where(
                Notification.user_id == reviewer_id,
                Notification.application_id == application_id,
            )
        ).all()
        assert any("Осталось 2 дня" in title for title in titles)
        assert any("Остался 1 день" in title for title in titles)
        assert any("истёк" in title for title in titles)
        app = db.get(Application, application_id)
        assert app is not None
