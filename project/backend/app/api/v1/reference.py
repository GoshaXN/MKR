from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import ensure_complete_student_profile, get_current_user, require_roles
from app.db.session import get_db
from app.services.teacher_reviews import deadline_days
from app.models.models import Status, Template, TemplateVersion, User, TeacherReviewSettings
from app.schemas.schemas import (
    PaginatedResponse,
    StatusOut,
    TeacherListItem,
    TeacherDeadline,
    TemplateDeadlineItem,
    TemplateDeadlineUpdateRequest,
    TemplateDetailResponse,
    TemplateListItem,
)

router = APIRouter(tags=["reference"])


@router.get("/statuses", response_model=list[StatusOut])
def list_statuses(
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[StatusOut]:
    rows = db.scalars(select(Status).order_by(Status.code)).all()
    return [StatusOut.model_validate(row) for row in rows]


@router.get("/templates", response_model=PaginatedResponse[TemplateListItem])
def list_templates(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(require_roles("STUDENT")),
    db: Session = Depends(get_db),
) -> PaginatedResponse[TemplateListItem]:
    ensure_complete_student_profile(current_user)
    base_query = select(Template).where(Template.is_active.is_(True))
    total = db.scalar(select(func.count()).select_from(base_query.subquery())) or 0

    templates = db.scalars(
        base_query.options(selectinload(Template.versions))
        .order_by(Template.name)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    items = [
        TemplateListItem(
            id=tpl.id,
            code=tpl.code,
            name=tpl.name,
            current_version_id=tpl.versions[0].id if tpl.versions else None,
            deadline_days=tpl.deadline_days,
        )
        for tpl in templates
    ]
    return PaginatedResponse(items=items, total=total, page=page, page_size=page_size)


@router.get("/templates/{template_id}", response_model=TemplateDetailResponse)
def get_template_detail(
    template_id: UUID,
    version_id: UUID | None = Query(default=None),
    current_user: User = Depends(require_roles("STUDENT")),
    db: Session = Depends(get_db),
) -> TemplateDetailResponse:
    ensure_complete_student_profile(current_user)
    template = db.scalar(
        select(Template)
        .options(selectinload(Template.versions))
        .where(Template.id == template_id, Template.is_active.is_(True))
    )
    if template is None or not template.versions:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Шаблон не найден")

    selected: TemplateVersion | None
    if version_id is not None:
        selected = next((v for v in template.versions if v.id == version_id), None)
        if selected is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Версия шаблона не найдена",
            )
    else:
        selected = template.versions[0]

    return TemplateDetailResponse(
        id=template.id,
        code=template.code,
        name=template.name,
        version_id=selected.id,
        version=selected.version,
        deadline_days=template.deadline_days,
        form_schema=selected.form_schema,
        document_layout=selected.document_layout,
        file_policy=selected.file_policy,
    )


@router.get("/deadlines", response_model=list[TemplateDeadlineItem])
def list_template_deadlines(
    _: User = Depends(require_roles("EMPLOYEE", "ADMIN")),
    db: Session = Depends(get_db),
) -> list[TemplateDeadlineItem]:
    rows = db.scalars(
        select(Template).where(Template.is_active.is_(True)).order_by(Template.name)
    ).all()
    return [
        TemplateDeadlineItem(
            id=row.id, code=row.code, name=row.name, deadline_days=row.deadline_days
        )
        for row in rows
    ]


@router.patch("/deadlines/{template_id}", response_model=TemplateDeadlineItem)
def update_template_deadline(
    template_id: UUID,
    payload: TemplateDeadlineUpdateRequest,
    _: User = Depends(require_roles("EMPLOYEE", "ADMIN")),
    db: Session = Depends(get_db),
) -> TemplateDeadlineItem:
    template = db.scalar(
        select(Template).where(Template.id == template_id, Template.is_active.is_(True))
    )
    if template is None:
        raise HTTPException(status_code=404, detail="Шаблон не найден")
    template.deadline_days = payload.deadline_days
    db.commit()
    db.refresh(template)
    return TemplateDeadlineItem(
        id=template.id,
        code=template.code,
        name=template.name,
        deadline_days=template.deadline_days,
    )


@router.get("/teachers", response_model=PaginatedResponse[TeacherListItem])
def list_teachers(
    q: str | None = Query(default=None, max_length=100),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(require_roles("STUDENT", "EMPLOYEE")),
    db: Session = Depends(get_db),
) -> PaginatedResponse[TeacherListItem]:
    base_query = select(User).where(
        User.role == "EMPLOYEE",
        User.is_teacher.is_(True),
        User.is_active.is_(True),
    )
    if q and q.strip():
        base_query = base_query.where(User.full_name.icontains(q.strip(), autoescape=True))

    total = db.scalar(select(func.count()).select_from(base_query.subquery())) or 0
    rows = db.scalars(
        base_query.order_by(User.full_name.asc().nullslast(), User.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    return PaginatedResponse(
        items=[
            TeacherListItem(
                id=row.id,
                full_name=row.full_name or (row.login if current_user.role == "EMPLOYEE" else None),
            )
            for row in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/admin/teacher-deadline", response_model=TeacherDeadline, tags=["admin"])
def get_teacher_deadline(
    _: User = Depends(require_roles("ADMIN")), db: Session = Depends(get_db),
):
    """Общий срок ответа преподавателя в сутках. Начальное значение — 3."""
    return TeacherDeadline(deadline_days=deadline_days(db))


@router.put("/admin/teacher-deadline", response_model=TeacherDeadline, tags=["admin"])
def set_teacher_deadline(
    payload: TeacherDeadline, _: User = Depends(require_roles("ADMIN")), db: Session = Depends(get_db),
):
    """Изменяет срок будущих передач. Сроки уже отправленных обращений сохраняются."""
    db.merge(TeacherReviewSettings(id=1, deadline_days=payload.deadline_days))
    db.commit()
    return payload
