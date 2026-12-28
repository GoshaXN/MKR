import hashlib
import io
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import desc, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import ensure_complete_student_profile, require_roles
from app.core.config import settings
from app.db.session import get_db
from app.models.models import (
    Application,
    ApplicationStatusHistory,
    Decision,
    GradeChangeForm,
    GradeCheck,
    Queue,
    QueueMember,
    Status,
    StoredFile,
    SupervisorChoice,
    TeacherContact,
    TeacherReview,
    Template,
    TemplateVersion,
    User,
)
from app.schemas.schemas import (
    ApplicationCreateRequest,
    ApplicationDetailResponse,
    ApplicationFileOut,
    ApplicationListItem,
    ApplicationUpdateRequest,
    GradeChangeFormOut,
    GradeChangeFormUpdate,
    PaginatedResponse,
    StatusHistoryItem,
    TeacherContactCreateRequest,
    TeacherContactOut,
    TeacherReply,
)
from app.services.notifications import notify_user
from app.services import teacher_reviews as reviews
from app.services import deadline_reminders as reminders

router = APIRouter(prefix="/applications", tags=["applications"])

STUDENT_DRAFT_FIELDS = frozenset({"form_data", "pep_confirmed", "submit", "is_scholarship_holder"})
EMPLOYEE_STATUS_FIELDS = frozenset({"status", "decision_text", "clear_decision", "due_at", "teacher_id", "teacher_name"})
FINAL_STATUSES = frozenset({"ACCEPTED", "REJECTED"})
PROCESSING_STATUSES = frozenset(
    {"IN_PROGRESS", "UNDER_REVIEW", "AT_RESPONSIBLE", "AT_TEACHER", "IN_SYSTEM_UPDATE"}
)
EMPLOYEE_STATUSES = FINAL_STATUSES | PROCESSING_STATUSES
ALLOWED_CONTACT_METHODS = frozenset(
    {"EMAIL", "PHONE", "TELEGRAM", "MAX", "IN_PERSON", "CORPORATE_CHAT", "OTHER"}
)

MAX_FILE_SIZE = 3 * 1024 * 1024  # 3 МБ на один файл
MAX_FILES_PER_APPLICATION = 10
UPLOAD_TYPES = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain",
}


def _visible_query(user: User):
    stmt = (
        select(Application)
        .join(Status, Application.status_id == Status.id)
        .join(TemplateVersion, Application.template_version_id == TemplateVersion.id)
        .join(Template, TemplateVersion.template_id == Template.id)
    )
    if user.role == "STUDENT":
        stmt = stmt.where(Application.student_id == user.id)
    elif user.role == "EMPLOYEE":
        queues = select(QueueMember.queue_id).where(QueueMember.employee_id == user.id)
        conditions = [
            Application.queue_id.in_(queues),
            Application.assigned_employee_id == user.id,
        ]
        if user.is_teacher:
            conditions += [
                Application.id.in_(
                    select(TeacherReview.application_id).where(
                        TeacherReview.teacher_id == user.id,
                        TeacherReview.cancelled_at.is_(None),
                    )
                ),
                Application.id.in_(
                    select(GradeCheck.application_id).where(GradeCheck.teacher_id == user.id)
                ),
                Application.id.in_(
                    select(SupervisorChoice.application_id).where(
                        SupervisorChoice.teacher_id == user.id
                    )
                ),
            ]
        stmt = stmt.where(Status.code != "DRAFT", or_(*conditions))
    else:
        raise HTTPException(403, "Доступ запрещён")
    return stmt


def _user_display_name(user: User | None) -> str | None:
    if user is None:
        return None
    return user.full_name or user.login


def _can_manage(db: Session, app: Application, user: User) -> bool:
    # Само получение запроса преподавателем не даёт прав дирекции.
    if user.role != "EMPLOYEE":
        return False
    if app.assigned_employee_id == user.id:
        return True
    if any(r.teacher_id == user.id and r.cancelled_at is None for r in app.teacher_reviews):
        return False
    return db.scalar(select(QueueMember.employee_id).where(
        QueueMember.queue_id == app.queue_id, QueueMember.employee_id == user.id
    )) is not None


def _review_flags(app: Application) -> dict:
    current = reviews.open_review(app)
    return {
        "teacher_due_at": reviews.utc(current.due_at) if current else None,
        "teacher_overdue": bool(current and reviews.expired(current, datetime.now(timezone.utc))),
    }


def _build_detail(db: Session, app: Application, user: User) -> ApplicationDetailResponse:
    can_manage = _can_manage(db, app, user)
    template_code = app.template_version.template.code
    active_review = reviews.open_review(app)
    is_assigned_teacher = bool(
        user.role == "EMPLOYEE"
        and user.is_teacher
        and active_review is not None
        and active_review.teacher_id == user.id
    )
    visible_reviews = app.teacher_reviews if can_manage else [
        r for r in app.teacher_reviews if user.role == "EMPLOYEE" and r.teacher_id == user.id
    ]
    decision = db.get(Decision, app.id)
    assigned_name = None
    if app.assigned_employee_id is not None:
        assigned_name = _user_display_name(db.get(User, app.assigned_employee_id))

    grade_form = db.get(GradeChangeForm, app.id)
    grade_form_out = None
    if grade_form is not None:
        grade_form_out = GradeChangeFormOut(
            application_id=grade_form.application_id,
            filled_by=grade_form.filled_by,
            filled_by_name=_user_display_name(db.get(User, grade_form.filled_by)),
            record_number=grade_form.record_number,
            group_name=grade_form.group_name,
            discipline=grade_form.discipline,
            control_type=grade_form.control_type,
            change_summary=grade_form.change_summary,
            grade=grade_form.grade,
            grade_received_details=grade_form.grade_received_details,
            no_grade_reason=grade_form.no_grade_reason,
            teacher_signature_date=grade_form.teacher_signature_date,
            record_change_number=grade_form.record_change_number,
            record_change_date=grade_form.record_change_date,
            updated_at=grade_form.updated_at,
        )
    signed_scan_file = (
        db.get(StoredFile, app.signed_scan_file_id) if app.signed_scan_file_id else None
    )
    scan_confirmer = db.get(User, app.scan_confirmed_by) if app.scan_confirmed_by else None
    is_grade_mismatch = template_code == "GRADE_MISMATCH"
    can_fill_grade_form = bool(
        is_grade_mismatch and user.role == "EMPLOYEE" and (can_manage or is_assigned_teacher)
    )
    can_confirm_scan = bool(
        is_grade_mismatch
        and can_manage
        and signed_scan_file is not None
        and app.scan_confirmed_at is None
    )
    attachments = [f for f in app.files if f.purpose != "SIGNED_SCAN"]

    # Загружаем историю статусов
    history_rows = db.scalars(
        select(ApplicationStatusHistory)
        .where(ApplicationStatusHistory.application_id == app.id)
        .order_by(ApplicationStatusHistory.changed_at.asc(), ApplicationStatusHistory.id.asc())
    ).all()

    status_ids = {h.new_status_id for h in history_rows} | {
        h.previous_status_id for h in history_rows if h.previous_status_id is not None
    }
    status_map: dict[UUID, Status] = {}
    if status_ids:
        for st in db.scalars(select(Status).where(Status.id.in_(status_ids))).all():
            status_map[st.id] = st

    actor_ids = {h.changed_by for h in history_rows} | {c.employee_id for c in app.teacher_contacts}
    user_map: dict[UUID, User] = {}
    if actor_ids:
        for u in db.scalars(select(User).where(User.id.in_(actor_ids))).all():
            user_map[u.id] = u

    status_history = [
        StatusHistoryItem(
            id=h.id,
            previous_status=status_map[h.previous_status_id].code
            if h.previous_status_id in status_map
            else None,
            previous_status_name=status_map[h.previous_status_id].name
            if h.previous_status_id in status_map
            else None,
            new_status=status_map[h.new_status_id].code
            if h.new_status_id in status_map
            else "",
            new_status_name=status_map[h.new_status_id].name
            if h.new_status_id in status_map
            else "",
            changed_by=h.changed_by,
            changed_by_name=_user_display_name(user_map.get(h.changed_by)),
            changed_at=h.changed_at,
        )
        for h in history_rows
    ]

    contacts = [
        TeacherContactOut(
            id=c.id,
            application_id=c.application_id,
            employee_id=c.employee_id,
            employee_name=_user_display_name(user_map.get(c.employee_id)),
            teacher_name=c.teacher_name,
            contact_method=c.contact_method,
            contact_details=c.contact_details,
            summary=c.summary,
            contacted_at=c.contacted_at,
            created_at=c.created_at,
        )
        for c in app.teacher_contacts
    ]

    return ApplicationDetailResponse(
        id=app.id,
        number=app.number,
        student_id=app.student_id,
        template_version_id=app.template_version_id,
        template_id=app.template_version.template_id,
        type=app.template_version.template.code,
        type_name=app.template_version.template.name,
        status=app.status.code,
        status_name=app.status.name,
        form_data=app.form_data or {},
        form_schema=app.template_version.form_schema or {},
        profile_snapshot=app.profile_snapshot,
        pep_confirmed=app.pep_confirmed,
        assigned_employee_id=app.assigned_employee_id,
        assigned_employee_name=assigned_name,
        queue_id=app.queue_id,
        is_scholarship_holder=app.is_scholarship_holder,
        created_at=app.created_at,
        submitted_at=app.submitted_at,
        due_at=app.due_at,
        decision_text=decision.text if decision else None,
        decision_updated_at=decision.updated_at if decision else None,
        files=[ApplicationFileOut.model_validate(f) for f in attachments],
        signed_scan=(
            ApplicationFileOut.model_validate(signed_scan_file) if signed_scan_file else None
        ),
        scan_confirmed_at=app.scan_confirmed_at,
        scan_confirmed_by_name=_user_display_name(scan_confirmer),
        grade_change_form=grade_form_out,
        can_fill_grade_form=can_fill_grade_form,
        can_upload_scan=can_fill_grade_form,
        can_confirm_scan=can_confirm_scan,
        teacher_contacts=contacts,
        teacher_reviews=visible_reviews,
        can_manage=can_manage,
        **_review_flags(app),
        status_history=status_history,
    )


def _load(
    db: Session, app_id: UUID, user: User, *, for_update: bool = False
) -> Application:
    stmt = (
        _visible_query(user)
        .where(Application.id == app_id)
        .options(
            selectinload(Application.status),
            selectinload(Application.teacher_reviews),
            selectinload(Application.files),
            selectinload(Application.teacher_contacts),
            selectinload(Application.template_version).selectinload(TemplateVersion.template),
        )
    )
    if for_update:
        stmt = stmt.with_for_update(of=Application)
    app = db.scalar(stmt)
    if app is None:
        raise HTTPException(404, "Заявка не найдена")
    return app


def _change_status(db: Session, app: Application, code: str, user: User) -> Status:
    target = db.scalar(select(Status).where(Status.code == code))
    if target is None:
        raise HTTPException(500, "Справочник статусов не заполнен")
    db.add(
        ApplicationStatusHistory(
            application_id=app.id,
            previous_status_id=app.status_id,
            new_status_id=target.id,
            changed_by=user.id,
        )
    )
    app.status_id = target.id
    app.status = target
    return target


def _validate_form(schema: dict, data: dict, require_all: bool = True):
    for field in schema.get("fields", []):
        name, value = field.get("name"), data.get(field.get("name"))
        empty = value is None or value == [] or (isinstance(value, str) and not value.strip())
        if require_all and field.get("required") and empty:
            raise HTTPException(422, f"Обязательное поле: {field.get('label', name)}")
        if (
            value is not None
            and field.get("max_length")
            and isinstance(value, str)
            and len(value) > field["max_length"]
        ):
            raise HTTPException(422, f"Поле {field.get('label', name)} превышает допустимую длину")
        if value is not None and value != "" and field.get("type") == "enum" and value not in field.get("values", []):
            raise HTTPException(422, f"Недопустимое значение поля {field.get('label', name)}")
        if (
            field.get("type") == "array"
            and value is not None
            and (not isinstance(value, list) or len(value) < field.get("min_items", 0))
        ):
            raise HTTPException(422, f"Некорректный список: {field.get('label', name)}")


@router.get("", response_model=PaginatedResponse[ApplicationListItem])
def list_applications(
    status_code: str | None = Query(default=None, alias="status"),
    app_type: str | None = Query(default=None, alias="type"),
    queue_id: UUID | None = None,
    assigned_to_me: bool = False,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(require_roles("STUDENT", "EMPLOYEE")),
    db: Session = Depends(get_db),
):
    if current_user.role == "STUDENT":
        ensure_complete_student_profile(current_user)
    stmt = _visible_query(current_user)
    if current_user.role == "EMPLOYEE":
        if queue_id:
            stmt = stmt.where(Application.queue_id == queue_id)
        if assigned_to_me:
            stmt = stmt.where(Application.assigned_employee_id == current_user.id)
    if status_code:
        stmt = stmt.where(Status.code == status_code.upper())
    if app_type:
        stmt = stmt.where(Template.code == app_type.upper())
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.options(
            selectinload(Application.status),
            selectinload(Application.teacher_reviews),
            selectinload(Application.template_version).selectinload(TemplateVersion.template),
        )
        .order_by(
            desc(Application.is_scholarship_holder),
            desc(Application.submitted_at).nullslast(),
            desc(Application.created_at),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    user_ids = {a.assigned_employee_id for a in rows if a.assigned_employee_id} | {
        a.student_id for a in rows
    }
    users_by_id: dict[UUID, User] = {}
    if user_ids:
        for u in db.scalars(select(User).where(User.id.in_(user_ids))).all():
            users_by_id[u.id] = u

    return PaginatedResponse(
        items=[
            ApplicationListItem(
                id=a.id,
                number=a.number,
                type=a.template_version.template.code,
                type_name=a.template_version.template.name,
                status=a.status.code,
                status_name=a.status.name,
                submitted_at=a.submitted_at,
                created_at=a.created_at,
                due_at=a.due_at,
                **_review_flags(a),
                assigned_employee_id=a.assigned_employee_id,
                assigned_employee_name=_user_display_name(users_by_id.get(a.assigned_employee_id))
                if a.assigned_employee_id
                else None,
                student_full_name=(a.profile_snapshot or {}).get("full_name")
                or _user_display_name(users_by_id.get(a.student_id)),
                queue_id=a.queue_id,
                is_scholarship_holder=a.is_scholarship_holder,
            )
            for a in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=ApplicationDetailResponse, status_code=201)
def create_application(
    payload: ApplicationCreateRequest,
    user: User = Depends(require_roles("STUDENT")),
    db: Session = Depends(get_db),
):
    ensure_complete_student_profile(user)
    version = db.scalar(
        select(TemplateVersion)
        .options(selectinload(TemplateVersion.template))
        .join(Template)
        .where(TemplateVersion.id == payload.template_version_id, Template.is_active.is_(True))
    )
    if version is None:
        raise HTTPException(404, "Версия шаблона не найдена")
    if payload.submit and not user.email_verified:
        raise HTTPException(403, "Подтвердите адрес электронной почты в профиле перед отправкой заявления")
    if payload.submit and not payload.pep_confirmed:
        raise HTTPException(422, "Необходимо подтвердить достоверность сведений и подписание заявления")
    _validate_form(version.form_schema or {}, payload.form_data, require_all=payload.submit)
    draft = db.scalar(select(Status).where(Status.code == "DRAFT"))
    submitted = db.scalar(select(Status).where(Status.code == "SUBMITTED"))
    if not draft or not submitted:
        raise HTTPException(500, "Справочник статусов не заполнен")
    profile = user.student_profile
    snapshot = {
        "full_name": user.full_name,
        "email": user.email,
        "group_name": profile.group_name if profile else None,
        "course": profile.course if profile else None,
        "programme": profile.programme if profile else None,
        "department": profile.department if profile else None,
    }
    now = datetime.now(timezone.utc)
    deadline_days = version.template.deadline_days or 5
    app = Application(
        student_id=user.id,
        template_version_id=version.id,
        status_id=(submitted.id if payload.submit else draft.id),
        form_data=payload.form_data,
        profile_snapshot=snapshot,
        pep_confirmed=payload.pep_confirmed,
        pep_confirmed_at=now if payload.submit and payload.pep_confirmed else None,
        is_scholarship_holder=payload.is_scholarship_holder
        and version.template.code == "GRADE_MISMATCH",
        submitted_at=now if payload.submit else None,
        due_at=(now + timedelta(days=deadline_days)) if payload.submit else None,
    )
    if payload.submit:
        queue = db.scalar(select(Queue).where(Queue.is_default.is_(True), Queue.is_active.is_(True)))
        if queue:
            app.queue_id = queue.id
    db.add(app)
    db.flush()
    app.number = f"З-{datetime.now().year}-{str(app.id)[:8].upper()}" if payload.submit else None
    db.add(
        ApplicationStatusHistory(
            application_id=app.id,
            previous_status_id=None,
            new_status_id=app.status_id,
            changed_by=user.id,
        )
    )
    db.commit()
    return _build_detail(db, _load(db, app.id, user), user)


@router.get("/{application_id}", response_model=ApplicationDetailResponse)
def get_application(
    application_id: UUID,
    user: User = Depends(require_roles("STUDENT", "EMPLOYEE")),
    db: Session = Depends(get_db),
):
    if user.role == "STUDENT":
        ensure_complete_student_profile(user)
    app = _load(db, application_id, user, for_update=(user.role == "EMPLOYEE"))

    # Требование 2: сотрудник открыл поданную заявку -> статус автоматически «В работе»
    if user.role == "EMPLOYEE" and app.status.code == "SUBMITTED":
        in_progress = db.scalar(select(Status).where(Status.code == "IN_PROGRESS"))
        if in_progress is not None:
            _change_status(db, app, "IN_PROGRESS", user)
            reviews.assign_once(db, app, user)
            employee_label = _user_display_name(user) or "сотрудник"
            notify_user(
                db,
                app.student_id,
                f"Заявка {app.number or ''} принята в работу".strip(),
                f"Сотрудник ({employee_label}) открыл ваше обращение «{app.template_version.template.name}». Текущий статус: В работе.",
                application_id=app.id,
            )
            db.commit()
            app = _load(db, application_id, user)

    return _build_detail(db, app, user)


def _update_student_draft(
    db: Session, app: Application, user: User, payload: ApplicationUpdateRequest
) -> None:
    if app.status.code != "DRAFT":
        raise HTTPException(409, "Изменять можно только черновик")
    if payload.pep_confirmed is not None:
        app.pep_confirmed = payload.pep_confirmed
    if payload.is_scholarship_holder is not None:
        app.is_scholarship_holder = (
            payload.is_scholarship_holder
            and app.template_version.template.code == "GRADE_MISMATCH"
        )
    schema = app.template_version.form_schema or {}
    if payload.form_data is not None:
        _validate_form(schema, payload.form_data, require_all=bool(payload.submit))
        app.form_data = payload.form_data
    if not payload.submit:
        return
    if not user.email_verified:
        raise HTTPException(403, "Подтвердите адрес электронной почты в профиле перед отправкой заявления")
    if not app.pep_confirmed:
        raise HTTPException(422, "Необходимо подтвердить достоверность сведений и подписание заявления")
    _validate_form(schema, app.form_data or {}, require_all=True)
    _change_status(db, app, "SUBMITTED", user)
    now = datetime.now(timezone.utc)
    app.submitted_at = now
    app.pep_confirmed_at = now
    deadline_days = app.template_version.template.deadline_days or 5
    app.due_at = now + timedelta(days=deadline_days)
    app.number = f"З-{datetime.now().year}-{str(app.id)[:8].upper()}"
    queue = db.scalar(select(Queue).where(Queue.is_default.is_(True), Queue.is_active.is_(True)))
    if queue:
        app.queue_id = queue.id


def _update_employee_status(
    db: Session, app: Application, user: User, payload: ApplicationUpdateRequest
) -> None:
    fields_set = set(payload.model_fields_set)
    now = datetime.now(timezone.utc)
    notifications_to_send: list[tuple[str, str]] = []

    # 1. Настройка срока рассмотрения конкретной заявки
    if "due_at" in fields_set:
        app.due_at = payload.due_at
        # При смене срока напоминания о приближении срока отправляются заново.
        reminders.reset_reminders(db, app.id)
        if payload.due_at is not None:
            due_str = payload.due_at.astimezone(timezone.utc).strftime("%d.%m.%Y")
            notifications_to_send.append(
                (
                    f"Изменён срок рассмотрения заявки {app.number or ''}".strip(),
                    f"Сотрудник установил новый срок рассмотрения обращения «{app.template_version.template.name}»: до {due_str}.",
                )
            )

    # 2. Отзыв замечания / решения сотрудником
    if payload.clear_decision:
        existing_decision = db.get(Decision, app.id)
        if existing_decision is not None:
            db.delete(existing_decision)
        target_code = payload.status
        if target_code is None and app.status.code in FINAL_STATUSES:
            has_in_progress = db.scalar(select(Status.id).where(Status.code == "IN_PROGRESS"))
            target_code = "IN_PROGRESS" if has_in_progress is not None else "UNDER_REVIEW"
        if target_code is not None:
            if target_code not in EMPLOYEE_STATUSES or target_code in FINAL_STATUSES:
                raise HTTPException(422, "При отзыве замечания укажите рабочий статус")
            new_st = _change_status(db, app, target_code, user)
            reviews.assign_once(db, app, user)
            notifications_to_send.append(
                (
                    f"Замечание по заявке {app.number or ''} отозвано".strip(),
                    f"Сотрудник отозвал решение по обращению «{app.template_version.template.name}». Текущий статус: {new_st.name}.",
                )
            )
        for title, msg in notifications_to_send:
            notify_user(db, app.student_id, title, msg, application_id=app.id)
        return

    # 3. Редактирование существующего ответа без смены статуса
    if payload.status is None:
        if payload.decision_text is not None:
            existing_decision = db.get(Decision, app.id)
            if existing_decision is None:
                raise HTTPException(422, "Для решения укажите итоговый статус")
            cleaned = payload.decision_text.strip()
            if not cleaned:
                raise HTTPException(422, "Текст ответа не может быть пустым")
            existing_decision.text = cleaned
            existing_decision.employee_id = user.id
            existing_decision.updated_at = now
            notifications_to_send.append(
                (
                    f"Обновлён ответ по заявке {app.number or ''}".strip(),
                    f"Сотрудник обновил текст ответа по обращению «{app.template_version.template.name}»: {cleaned}",
                )
            )
        for title, msg in notifications_to_send:
            notify_user(db, app.student_id, title, msg, application_id=app.id)
        return

    # 4. Смена статуса и/или сохранение ответа
    if payload.status not in EMPLOYEE_STATUSES:
        raise HTTPException(422, "Недопустимый статус")

    decision_text = (payload.decision_text or "").strip()
    if payload.status in FINAL_STATUSES and not decision_text:
        raise HTTPException(422, "Для итогового решения укажите текст ответа")

    status_changed = app.status.code != payload.status
    new_status_obj = app.status
    if status_changed:
        new_status_obj = _change_status(db, app, payload.status, user)

    reviews.assign_once(db, app, user)

    if payload.status in FINAL_STATUSES:
        decision = db.get(Decision, app.id)
        if decision is None:
            db.add(
                Decision(
                    application_id=app.id,
                    employee_id=user.id,
                    text=decision_text,
                    updated_at=now,
                )
            )
        else:
            decision.employee_id = user.id
            decision.text = decision_text
            decision.updated_at = now
        notifications_to_send.append(
            (
                f"Статус заявки {app.number or ''}: {new_status_obj.name}".strip(),
                f"По обращению «{app.template_version.template.name}» принято решение ({new_status_obj.name}). Ответ: {decision_text}",
            )
        )
    elif status_changed:
        notifications_to_send.append(
            (
                f"Статус заявки {app.number or ''}: {new_status_obj.name}".strip(),
                f"Статус вашего обращения «{app.template_version.template.name}» изменён на «{new_status_obj.name}».",
            )
        )

    for title, msg in notifications_to_send:
        notify_user(db, app.student_id, title, msg, application_id=app.id)


@router.patch("/{application_id}", response_model=ApplicationDetailResponse)
def update_application(
    application_id: UUID,
    payload: ApplicationUpdateRequest,
    user: User = Depends(require_roles("STUDENT", "EMPLOYEE")),
    db: Session = Depends(get_db),
):
    if user.role == "STUDENT":
        ensure_complete_student_profile(user)
    app = _load(db, application_id, user, for_update=True)
    allowed_fields = STUDENT_DRAFT_FIELDS if user.role == "STUDENT" else EMPLOYEE_STATUS_FIELDS
    if not payload.model_fields_set <= allowed_fields:
        raise HTTPException(403, "Недостаточно прав")
    if user.role == "STUDENT":
        _update_student_draft(db, app, user, payload)
    else:
        if not _can_manage(db, app, user):
            raise HTTPException(403, "Заявка доступна только для ответа преподавателя")
        reviews.transition(db, app, payload, datetime.now(timezone.utc))
        _update_employee_status(db, app, user, payload)
    db.commit()
    return _build_detail(db, _load(db, app.id, user), user)


@router.post("/{application_id}/teacher-reviews/{review_id}/reply",
             response_model=ApplicationDetailResponse)
def reply_to_review(
    application_id: UUID,
    review_id: UUID,
    payload: TeacherReply,
    user: User = Depends(require_roles("EMPLOYEE")),
    db: Session = Depends(get_db),
):
    """Ответ адресата или запись ответственным результата внешней связи. Возврат в дирекцию."""
    app = _load(db, application_id, user, for_update=True)
    review = reviews.open_review(app)
    if not review or review.id != review_id or app.status.code != "AT_TEACHER":
        raise HTTPException(409, "Запрос уже закрыт или заменён")
    if review.teacher_id is not None:
        if not user.is_teacher or user.id != review.teacher_id:
            raise HTTPException(403, "Ответить может только выбранный преподаватель")
    elif user.id != app.assigned_employee_id:
        raise HTTPException(403, "Внешний ответ фиксирует ответственный сотрудник")

    now = datetime.now(timezone.utc)
    reviews.mark_late(db, app, review, now)
    review.answered_at = now
    review.result = payload.result
    _change_status(db, app, "AT_RESPONSIBLE", user)
    reviews.tell(db, app, app.assigned_employee_id, "Получен ответ преподавателя",
                 f"{review.teacher_name}. Откройте карточку, проверьте результат и ответьте студенту.")
    notify_user(db, app.student_id, f"Статус заявки {app.number}: У ответственного",
                "Ответ преподавателя получен. Заявка возвращена в дирекцию.", application_id=app.id)
    db.commit()
    return _build_detail(db, app, user)


@router.delete("/{application_id}", status_code=204)
def delete_application(
    application_id: UUID,
    user: User = Depends(require_roles("STUDENT")),
    db: Session = Depends(get_db),
):
    ensure_complete_student_profile(user)
    app = _load(db, application_id, user, for_update=True)
    if app.status.code != "DRAFT":
        raise HTTPException(409, "Удалить можно только черновик")
    for stored in app.files:
        _file_path(app.id, stored.storage_key).unlink(missing_ok=True)
    db.delete(app)
    db.commit()
    return None


@router.post("/{application_id}/teacher-contacts", response_model=TeacherContactOut, status_code=201)
def add_teacher_contact(
    application_id: UUID,
    payload: TeacherContactCreateRequest,
    user: User = Depends(require_roles("EMPLOYEE")),
    db: Session = Depends(get_db),
):
    """Фиксация способа и результата связи сотрудника с преподавателем."""
    app = _load(db, application_id, user)
    if not _can_manage(db, app, user):
        raise HTTPException(403, "Изменять журнал может только сотрудник дирекции")
    method = payload.contact_method.strip().upper()
    if method not in ALLOWED_CONTACT_METHODS:
        raise HTTPException(422, "Недопустимый способ связи с преподавателем")
    teacher_name = payload.teacher_name.strip()
    summary = payload.summary.strip()
    if not teacher_name or not summary:
        raise HTTPException(422, "Укажите преподавателя и содержание связи")

    contact = TeacherContact(
        application_id=app.id,
        employee_id=user.id,
        teacher_name=teacher_name,
        contact_method=method,
        contact_details=payload.contact_details.strip() if payload.contact_details else None,
        summary=summary,
        contacted_at=payload.contacted_at or datetime.now(timezone.utc),
    )
    db.add(contact)
    db.commit()
    db.refresh(contact)
    return TeacherContactOut(
        id=contact.id,
        application_id=contact.application_id,
        employee_id=contact.employee_id,
        employee_name=_user_display_name(user),
        teacher_name=contact.teacher_name,
        contact_method=contact.contact_method,
        contact_details=contact.contact_details,
        summary=contact.summary,
        contacted_at=contact.contacted_at,
        created_at=contact.created_at,
    )


@router.delete("/{application_id}/teacher-contacts/{contact_id}", status_code=204)
def delete_teacher_contact(
    application_id: UUID,
    contact_id: UUID,
    user: User = Depends(require_roles("EMPLOYEE")),
    db: Session = Depends(get_db),
):
    app = _load(db, application_id, user)
    if not _can_manage(db, app, user):
        raise HTTPException(403, "Изменять журнал может только сотрудник дирекции")
    contact = db.get(TeacherContact, contact_id)
    if contact is None or contact.application_id != app.id:
        raise HTTPException(404, "Запись о связи с преподавателем не найдена")
    db.delete(contact)
    db.commit()
    return None


def _file_path(application_id: UUID, storage_key: str) -> Path:
    directory = settings.FILE_STORAGE_DIR.resolve() / "applications" / str(application_id)
    if not storage_key or any(ch in storage_key for ch in "/\\:") or storage_key in {".", ".."}:
        raise HTTPException(404, "Файл не найден")
    path = directory / storage_key
    if path.is_symlink() or path.resolve().parent != directory:
        raise HTTPException(404, "Файл не найден")
    return path


def _get_file(db: Session, app: Application, file_id: UUID) -> StoredFile:
    stored = db.get(StoredFile, file_id)
    if stored is None or stored.application_id != app.id:
        raise HTTPException(404, "Файл не найден")
    return stored


@router.post("/{application_id}/files", response_model=ApplicationFileOut, status_code=201)
def upload_application_file(
    application_id: UUID,
    upload: UploadFile = File(...),
    user: User = Depends(require_roles("STUDENT")),
    db: Session = Depends(get_db),
):
    """Загрузка вложения к собственному черновику (не более 3 МБ)."""
    ensure_complete_student_profile(user)
    app = _load(db, application_id, user, for_update=True)
    if app.status.code != "DRAFT":
        raise HTTPException(409, "Прикреплять файлы можно только к черновику")
    if len(app.files) >= MAX_FILES_PER_APPLICATION:
        raise HTTPException(422, f"Можно приложить не более {MAX_FILES_PER_APPLICATION} файлов")

    original = Path((upload.filename or "file").replace("\\", "/")).name.strip() or "file"
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in original) or len(original) > 255:
        raise HTTPException(422, "Недопустимое имя файла")
    suffix = Path(original).suffix.lower()
    media_type = UPLOAD_TYPES.get(suffix)
    if media_type is None:
        raise HTTPException(
            415,
            "Недопустимый формат файла. Разрешены: PDF, JPG, JPEG, PNG, DOCX, TXT",
        )

    chunks: list[bytes] = []
    size = 0
    digest = hashlib.sha256()
    while True:
        chunk = upload.file.read(1024 * 1024)
        if not chunk:
            break
        size += len(chunk)
        if size > MAX_FILE_SIZE:
            raise HTTPException(413, "Размер файла превышает 3 МБ")
        digest.update(chunk)
        chunks.append(chunk)
    if size == 0:
        raise HTTPException(422, "Файл пустой")

    storage_key = f"{uuid4().hex}{suffix}"
    target = _file_path(app.id, storage_key)
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        with target.open("wb") as fh:
            for chunk in chunks:
                fh.write(chunk)
    except OSError:
        target.unlink(missing_ok=True)
        raise HTTPException(500, "Не удалось сохранить файл")

    stored = StoredFile(
        application_id=app.id,
        uploaded_by=user.id,
        purpose="ATTACHMENT",
        original_name=original,
        storage_key=storage_key,
        media_type=media_type,
        size_bytes=size,
        checksum=digest.hexdigest(),
    )
    db.add(stored)
    db.commit()
    db.refresh(stored)
    return ApplicationFileOut.model_validate(stored)


@router.get("/{application_id}/files/{file_id}/content")
def download_application_file(
    application_id: UUID,
    file_id: UUID,
    user: User = Depends(require_roles("STUDENT", "EMPLOYEE")),
    db: Session = Depends(get_db),
):
    """Отдаёт файл inline, чтобы браузер открыл предпросмотр вместо скачивания."""
    if user.role == "STUDENT":
        ensure_complete_student_profile(user)
    app = _load(db, application_id, user)
    stored = _get_file(db, app, file_id)
    path = _file_path(app.id, stored.storage_key)
    if not path.is_file():
        raise HTTPException(404, "Файл не найден в хранилище")
    # Для старых записей также разрешаем предпросмотр только известных форматов.
    media_type = UPLOAD_TYPES.get(path.suffix.lower())
    preview = media_type is not None and media_type == stored.media_type
    return FileResponse(
        path,
        media_type=media_type if preview else "application/octet-stream",
        filename=stored.original_name,
        content_disposition_type="inline" if preview else "attachment",
    )


@router.delete("/{application_id}/files/{file_id}", status_code=204)
def delete_application_file(
    application_id: UUID,
    file_id: UUID,
    user: User = Depends(require_roles("STUDENT")),
    db: Session = Depends(get_db),
):
    ensure_complete_student_profile(user)
    app = _load(db, application_id, user, for_update=True)
    if app.status.code != "DRAFT":
        raise HTTPException(409, "Удалять файлы можно только из черновика")
    stored = _get_file(db, app, file_id)
    _file_path(app.id, stored.storage_key).unlink(missing_ok=True)
    db.delete(stored)
    db.commit()
    return None


def _grade_form_can_fill(db: Session, app: Application, user: User) -> bool:
    if app.template_version.template.code != "GRADE_MISMATCH":
        return False
    if user.role != "EMPLOYEE":
        return False
    if _can_manage(db, app, user):
        return True
    active = reviews.open_review(app)
    return bool(user.is_teacher and active is not None and active.teacher_id == user.id)


def _grade_mismatch_scan(
    db: Session, app: Application, upload: UploadFile, user: User
) -> StoredFile:
    original = Path((upload.filename or "scan").replace("\\", "/")).name.strip() or "scan"
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in original) or len(original) > 255:
        raise HTTPException(422, "Недопустимое имя файла")
    suffix = Path(original).suffix.lower()
    allowed = {".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}
    media_type = allowed.get(suffix)
    if media_type is None:
        raise HTTPException(415, "Скан допускается в форматах PDF, JPG или PNG")

    chunks: list[bytes] = []
    size = 0
    digest = hashlib.sha256()
    while True:
        chunk = upload.file.read(1024 * 1024)
        if not chunk:
            break
        size += len(chunk)
        if size > MAX_FILE_SIZE:
            raise HTTPException(413, "Размер файла превышает 3 МБ")
        digest.update(chunk)
        chunks.append(chunk)
    if size == 0:
        raise HTTPException(422, "Файл пустой")

    storage_key = f"{uuid4().hex}{suffix}"
    target = _file_path(app.id, storage_key)
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        with target.open("wb") as fh:
            for chunk in chunks:
                fh.write(chunk)
    except OSError:
        target.unlink(missing_ok=True)
        raise HTTPException(500, "Не удалось сохранить файл")

    old_id = app.signed_scan_file_id
    stored = StoredFile(
        application_id=app.id,
        uploaded_by=user.id,
        purpose="SIGNED_SCAN",
        original_name=original,
        storage_key=storage_key,
        media_type=media_type,
        size_bytes=size,
        checksum=digest.hexdigest(),
    )
    db.add(stored)
    db.flush()
    app.signed_scan_file_id = stored.id
    app.scan_confirmed_at = None
    app.scan_confirmed_by = None
    if old_id and old_id != stored.id:
        old = db.get(StoredFile, old_id)
        if old is not None:
            _file_path(app.id, old.storage_key).unlink(missing_ok=True)
            db.delete(old)
    return stored


@router.put("/{application_id}/grade-change-form", response_model=ApplicationDetailResponse)
def save_grade_change_form(
    application_id: UUID,
    payload: GradeChangeFormUpdate,
    user: User = Depends(require_roles("EMPLOYEE")),
    db: Session = Depends(get_db),
):
    """Сохранить официальный бланк «Объяснительная записка» (заполняет преподаватель)."""
    app = _load(db, application_id, user, for_update=True)
    if app.template_version.template.code != "GRADE_MISMATCH":
        raise HTTPException(409, "Бланк доступен только для заявления о несоответствии оценок")
    if not _grade_form_can_fill(db, app, user):
        raise HTTPException(403, "Заполнять бланк может преподаватель или сотрудник дирекции")
    now = datetime.now(timezone.utc)
    form = db.get(GradeChangeForm, app.id)
    if form is None:
        form = GradeChangeForm(application_id=app.id, filled_by=user.id, created_at=now, updated_at=now)
        db.add(form)
    for field in payload.model_fields_set:
        value = getattr(payload, field)
        setattr(form, field, value.strip() if isinstance(value, str) and value.strip() else None)
    form.filled_by = user.id
    form.updated_at = now
    db.commit()
    return _build_detail(db, _load(db, app.id, user), user)


@router.post("/{application_id}/signed-scan", response_model=ApplicationDetailResponse, status_code=201)
def upload_signed_scan(
    application_id: UUID,
    upload: UploadFile = File(...),
    user: User = Depends(require_roles("EMPLOYEE")),
    db: Session = Depends(get_db),
):
    """Загрузить скан подписанного бланка (PDF, JPG или PNG)."""
    app = _load(db, application_id, user, for_update=True)
    if app.template_version.template.code != "GRADE_MISMATCH":
        raise HTTPException(409, "Скан бланка доступен только для заявления о несоответствии оценок")
    if not _grade_form_can_fill(db, app, user):
        raise HTTPException(403, "Загружать скан может преподаватель или сотрудник дирекции")
    _grade_mismatch_scan(db, app, upload, user)
    db.commit()
    return _build_detail(db, _load(db, app.id, user), user)


@router.post("/{application_id}/signed-scan/confirm", response_model=ApplicationDetailResponse)
def confirm_signed_scan(
    application_id: UUID,
    user: User = Depends(require_roles("EMPLOYEE")),
    db: Session = Depends(get_db),
):
    """Подтвердить получение и проверку скана подписанного заявления."""
    app = _load(db, application_id, user, for_update=True)
    if app.template_version.template.code != "GRADE_MISMATCH":
        raise HTTPException(409, "Подтверждение скана доступно только для заявления о несоответствии оценок")
    if not _can_manage(db, app, user):
        raise HTTPException(403, "Подтвердить скан может сотрудник дирекции")
    if not app.signed_scan_file_id:
        raise HTTPException(422, "Сначала загрузите скан подписанного заявления")
    if app.scan_confirmed_at is None:
        now = datetime.now(timezone.utc)
        app.scan_confirmed_at = now
        app.scan_confirmed_by = user.id
        notify_user(
            db,
            app.student_id,
            f"Скан заявления {app.number or ''} подтверждён".strip(),
            f"Сотрудник подтвердил получение скана подписанного заявления «{app.template_version.template.name}».",
            application_id=app.id,
        )
    db.commit()
    return _build_detail(db, _load(db, app.id, user), user)


@router.get("/{application_id}/grade-mismatch/pdf")
def download_grade_mismatch_pdf(
    application_id: UUID,
    user: User = Depends(require_roles("STUDENT", "EMPLOYEE")),
    db: Session = Depends(get_db),
):
    """Формирует официальный PDF-бланк «Объяснительная записка» по заявлению о несоответствии оценок."""
    from xml.sax.saxutils import escape
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER, TA_RIGHT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    app = _load(db, application_id, user)
    if app.template_version.template.code != "GRADE_MISMATCH":
        raise HTTPException(status_code=409, detail="PDF-бланк доступен только для заявления о несоответствии оценок")

    regular_path = Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
    bold_path = Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf")
    if not regular_path.exists() or not bold_path.exists():
        raise HTTPException(status_code=500, detail="На сервере отсутствует шрифт с поддержкой кириллицы")
    if "ReceptionDejaVu" not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont("ReceptionDejaVu", str(regular_path)))
    if "ReceptionDejaVuBold" not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont("ReceptionDejaVuBold", str(bold_path)))

    data = app.form_data or {}
    profile = app.profile_snapshot or {}
    form = db.get(GradeChangeForm, app.id)

    def pick(form_value, data_key=None, snapshot_key=None):
        for value in (
            form_value,
            data.get(data_key) if data_key else None,
            profile.get(snapshot_key) if snapshot_key else None,
        ):
            if value is not None and str(value).strip():
                return str(value).strip()
        return ""

    def line(value: str, width: int = 0) -> str:
        if value:
            return escape(value)
        return "_" * (width or 40)

    record_number = pick(form.record_number if form else None)
    group_name = pick(form.group_name if form else None, snapshot_key="group_name")
    discipline = pick(form.discipline if form else None, "discipline")
    control_type = pick(form.control_type if form else None, "control_type")
    change_summary = pick(form.change_summary if form else None)
    grade = pick(form.grade if form else None, "record_book_grade")
    grade_received = pick(form.grade_received_details if form else None, "attestation_date")
    no_grade_reason = pick(form.no_grade_reason if form else None, "problem_description")
    signature_date = pick(form.teacher_signature_date if form else None)
    record_change_number = pick(form.record_change_number if form else None)
    record_change_date = pick(form.record_change_date if form else None)

    header_style = ParagraphStyle(
        "ReceptionHeader", fontName="ReceptionDejaVu", fontSize=10.5, leading=14, alignment=TA_RIGHT
    )
    title_style = ParagraphStyle(
        "ReceptionTitle", fontName="ReceptionDejaVuBold", fontSize=14, leading=18, alignment=TA_CENTER
    )
    body_style = ParagraphStyle(
        "ReceptionBody", fontName="ReceptionDejaVu", fontSize=10.5, leading=16
    )
    small_style = ParagraphStyle(
        "ReceptionSmall", fontName="ReceptionDejaVu", fontSize=8.5, leading=12,
        textColor=colors.HexColor("#444444"),
    )

    story = [
        Paragraph("Проректору по ОД и ВР ЯГТУ", header_style),
        Paragraph("Голкиной В.А.", header_style),
        Spacer(1, 8 * mm),
        Paragraph("ОБЪЯСНИТЕЛЬНАЯ ЗАПИСКА", title_style),
        Spacer(1, 2 * mm),
        Paragraph(
            f"по заявлению № {escape(str(app.number or 'б/н'))} о несоответствии оценок",
            ParagraphStyle("ReceptionSub", parent=header_style, alignment=TA_CENTER, fontSize=9, leading=12),
        ),
        Spacer(1, 8 * mm),
        Paragraph(f"Ведомость № {line(record_number, 28)}", body_style),
        Paragraph(f"Группа {line(group_name, 28)}", body_style),
        Paragraph(f"Дисциплина {line(discipline, 40)}", body_style),
        Paragraph(f"Форма контроля {line(control_type, 30)}", body_style),
        Spacer(1, 3 * mm),
        Paragraph(f"Суть изменений: {line(change_summary, 60)}", body_style),
        Spacer(1, 4 * mm),
        Paragraph(f"Оценка {line(grade, 10)} была получена {line(grade_received, 40)}", body_style),
        Paragraph(f"Причина непроставления оценки: {line(no_grade_reason, 50)}", body_style),
        Spacer(1, 10 * mm),
    ]

    block = Table(
        [[Paragraph(
            f"Внесены изменения в ведомость № {line(record_change_number, 20)} от {line(record_change_date, 20)}",
            body_style,
        )]],
        colWidths=[174 * mm],
    )
    block.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#333333")),
        ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, -1), 8),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    story.extend([
        block,
        Spacer(1, 12 * mm),
        Paragraph("Преподаватель: ______________________________ / ______________________________", body_style),
        Spacer(1, 3 * mm),
        Paragraph(f"Дата: {line(signature_date, 24)}", body_style),
        Spacer(1, 8 * mm),
    ])
    if app.scan_confirmed_at is not None:
        confirmer = db.get(User, app.scan_confirmed_by) if app.scan_confirmed_by else None
        confirmed_at = app.scan_confirmed_at
        if confirmed_at.tzinfo is None:
            confirmed_at = confirmed_at.replace(tzinfo=timezone.utc)
        story.append(Paragraph(
            f"Скан подписанного заявления подтверждён сотрудником: "
            f"{escape(_user_display_name(confirmer) or 'сотрудник дирекции')}, "
            f"{confirmed_at.astimezone(timezone.utc).strftime('%d.%m.%Y %H:%M')} UTC.",
            small_style,
        ))
        story.append(Spacer(1, 3 * mm))
    story.append(Paragraph(
        "Бланк заполняется преподавателем. Сведения о студенте и обращении приведены в карточке заявления.",
        small_style,
    ))

    output = io.BytesIO()
    document = SimpleDocTemplate(
        output,
        pagesize=A4,
        rightMargin=18 * mm,
        leftMargin=18 * mm,
        topMargin=15 * mm,
        bottomMargin=15 * mm,
        title="Объяснительная записка",
    )
    document.build(story)
    output.seek(0)
    filename = f"grade-mismatch-{str(app.id)[:8]}.pdf"
    return StreamingResponse(
        output,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
