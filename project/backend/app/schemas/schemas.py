from datetime import datetime, timezone
from typing import Any, Generic, TypeVar
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

T = TypeVar("T")


class PaginatedResponse(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int


# ---------------------------------------------------------------------------
# 1.2 Авторизация и профиль
# ---------------------------------------------------------------------------
class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    login: str = Field(..., min_length=3, max_length=100)
    password: str = Field(..., min_length=8, max_length=128)


class RegisterResponse(BaseModel):
    id: UUID
    login: str
    role: str = "STUDENT"


class LoginRequest(BaseModel):
    login: str = Field(..., min_length=1, max_length=100)
    password: str = Field(..., min_length=1, max_length=128)


class LoginUserSummary(BaseModel):
    id: UUID
    role: str
    is_teacher: bool
    full_name: str | None


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime
    user: LoginUserSummary


class StudentProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    group_name: str | None = None
    course: int | None = None
    programme: str | None = None
    department: str | None = None


class NotificationSettingsOut(BaseModel):
    email_enabled: bool = False
    telegram_enabled: bool = False
    telegram_chat_id: str | None = None
    max_enabled: bool = False
    max_contact: str | None = None


class NotificationSettingsUpdateRequest(BaseModel):
    email_enabled: bool | None = None
    telegram_enabled: bool | None = None
    telegram_chat_id: str | None = Field(default=None, max_length=255)
    max_enabled: bool | None = None
    max_contact: str | None = Field(default=None, max_length=255)


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    application_id: UUID | None = None
    title: str
    message: str
    channels: list[dict[str, Any]] = Field(default_factory=list)
    is_read: bool
    created_at: datetime


class NotificationListResponse(BaseModel):
    items: list[NotificationOut]
    unread_count: int
    total: int


class UserMeResponse(BaseModel):
    id: UUID
    login: str
    role: str
    is_teacher: bool
    is_active: bool
    full_name: str | None
    email: str | None
    email_verified: bool = False
    student_profile: StudentProfileOut | None = None
    profile_complete: bool = True
    notification_settings: NotificationSettingsOut = Field(default_factory=NotificationSettingsOut)


class UserMeUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, max_length=255)
    email: EmailStr | None = None
    group_name: str | None = Field(default=None, max_length=100)
    course: int | None = Field(default=None, ge=1, le=6)
    programme: str | None = Field(default=None, max_length=255)
    department: str | None = Field(default=None, max_length=255)
    email_enabled: bool | None = None
    telegram_enabled: bool | None = None
    telegram_chat_id: str | None = Field(default=None, max_length=255)
    max_enabled: bool | None = None
    max_contact: str | None = Field(default=None, max_length=255)


# ---------------------------------------------------------------------------
# 1.3 Шаблоны, статусы, преподаватели
# ---------------------------------------------------------------------------
class StatusOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    code: str
    name: str


class TemplateListItem(BaseModel):
    id: UUID
    code: str
    name: str
    current_version_id: UUID | None
    deadline_days: int = 5


class TemplateDeadlineItem(BaseModel):
    id: UUID
    code: str
    name: str
    deadline_days: int


class TemplateDeadlineUpdateRequest(BaseModel):
    deadline_days: int = Field(..., ge=1, le=365)


class TemplateDetailResponse(BaseModel):
    id: UUID
    code: str
    name: str
    version_id: UUID
    version: int
    deadline_days: int = 5
    form_schema: dict[str, Any]
    document_layout: str
    file_policy: dict[str, Any]


class TeacherListItem(BaseModel):
    id: UUID
    full_name: str | None


# ---------------------------------------------------------------------------
# 1.4 Передача преподавателю и список заявок
# ---------------------------------------------------------------------------
class TeacherDeadline(BaseModel):
    model_config = ConfigDict(extra="forbid")
    deadline_days: int = Field(strict=True, ge=1, le=365, description="Суток после передачи преподавателю")


class TeacherReply(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    result: str = Field(min_length=1, max_length=4000, description="Результат проверки для дирекции")


class TeacherReviewOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    teacher_id: UUID | None
    teacher_name: str
    sent_at: datetime
    due_at: datetime
    overdue_at: datetime | None
    answered_at: datetime | None
    cancelled_at: datetime | None
    result: str | None

    @field_validator("sent_at", "due_at", "overdue_at", "answered_at", "cancelled_at")
    @classmethod
    def normalize_time(cls, value: datetime | None):
        return value.replace(tzinfo=timezone.utc) if value and not value.tzinfo else value


class ApplicationListItem(BaseModel):
    id: UUID
    number: str | None
    type: str
    type_name: str
    status: str
    status_name: str
    submitted_at: datetime | None
    created_at: datetime
    due_at: datetime | None = None
    teacher_due_at: datetime | None = None
    teacher_overdue: bool = False
    assigned_employee_id: UUID | None
    assigned_employee_name: str | None = None
    student_full_name: str | None = None
    queue_id: UUID | None
    is_scholarship_holder: bool = False


# ---------------------------------------------------------------------------
# 1.7 Состояние сервиса (Admin health)
# ---------------------------------------------------------------------------
class HealthResponse(BaseModel):
    status: str
    database: str
    storage: str


class ApplicationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    template_version_id: UUID
    form_data: dict[str, Any] = Field(default_factory=dict)
    submit: bool = False
    pep_confirmed: bool = False
    is_scholarship_holder: bool = False


class ApplicationUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pep_confirmed: bool | None = None
    form_data: dict[str, Any] | None = None
    submit: bool | None = None
    is_scholarship_holder: bool | None = None
    status: str | None = None
    decision_text: str | None = Field(default=None, max_length=10000)
    clear_decision: bool | None = None
    teacher_id: UUID | None = Field(None, description="UUID активного преподавателя для AT_TEACHER")
    teacher_name: str | None = Field(None, min_length=1, max_length=255, description="ФИО при передаче без UUID")
    due_at: datetime | None = None


class ApplicationFileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    original_name: str
    media_type: str
    size_bytes: int
    created_at: datetime


class TeacherContactCreateRequest(BaseModel):
    teacher_name: str = Field(..., min_length=1, max_length=255)
    contact_method: str = Field(..., min_length=1, max_length=50)
    contact_details: str | None = Field(default=None, max_length=255)
    summary: str = Field(..., min_length=1, max_length=4000)
    contacted_at: datetime | None = None


class TeacherContactOut(BaseModel):
    id: UUID
    application_id: UUID
    employee_id: UUID
    employee_name: str | None = None
    teacher_name: str
    contact_method: str
    contact_details: str | None = None
    summary: str
    contacted_at: datetime
    created_at: datetime


class StatusHistoryItem(BaseModel):
    id: UUID
    previous_status: str | None = None
    previous_status_name: str | None = None
    new_status: str
    new_status_name: str
    changed_by: UUID
    changed_by_name: str | None = None
    changed_at: datetime


class GradeChangeFormUpdate(BaseModel):
    """Поля официального бланка «Объяснительная записка» (заполняет преподаватель)."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    record_number: str | None = Field(default=None, max_length=100)
    group_name: str | None = Field(default=None, max_length=100)
    discipline: str | None = Field(default=None, max_length=255)
    control_type: str | None = Field(default=None, max_length=255)
    change_summary: str | None = Field(default=None, max_length=4000)
    grade: str | None = Field(default=None, max_length=100)
    grade_received_details: str | None = Field(default=None, max_length=4000)
    no_grade_reason: str | None = Field(default=None, max_length=4000)
    teacher_signature_date: str | None = Field(default=None, max_length=100)
    record_change_number: str | None = Field(default=None, max_length=100)
    record_change_date: str | None = Field(default=None, max_length=100)


class GradeChangeFormOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    application_id: UUID
    filled_by: UUID
    filled_by_name: str | None = None
    record_number: str | None = None
    group_name: str | None = None
    discipline: str | None = None
    control_type: str | None = None
    change_summary: str | None = None
    grade: str | None = None
    grade_received_details: str | None = None
    no_grade_reason: str | None = None
    teacher_signature_date: str | None = None
    record_change_number: str | None = None
    record_change_date: str | None = None
    updated_at: datetime


class ApplicationDetailResponse(BaseModel):
    id: UUID
    number: str | None
    student_id: UUID
    template_version_id: UUID
    template_id: UUID
    type: str
    type_name: str
    status: str
    status_name: str
    form_data: dict[str, Any]
    form_schema: dict[str, Any] = Field(default_factory=dict)
    profile_snapshot: dict[str, Any] | None
    pep_confirmed: bool
    pep_confirmed_at: datetime | None = None
    assigned_employee_id: UUID | None
    assigned_employee_name: str | None = None
    queue_id: UUID | None
    is_scholarship_holder: bool = False
    created_at: datetime
    submitted_at: datetime | None
    due_at: datetime | None = None
    decision_text: str | None = None
    teacher_due_at: datetime | None = None
    teacher_overdue: bool = False
    decision_updated_at: datetime | None = None
    files: list["ApplicationFileOut"] = Field(default_factory=list)
    signed_scan: "ApplicationFileOut | None" = None
    scan_confirmed_at: datetime | None = None
    scan_confirmed_by_name: str | None = None
    grade_change_form: GradeChangeFormOut | None = None
    can_fill_grade_form: bool = False
    can_upload_scan: bool = False
    can_confirm_scan: bool = False
    teacher_reviews: list[TeacherReviewOut] = Field(default_factory=list)
    can_manage: bool = False
    teacher_contacts: list["TeacherContactOut"] = Field(default_factory=list)
    status_history: list["StatusHistoryItem"] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# 1.8 Администрирование пользователей
# ---------------------------------------------------------------------------
class AdminUserItem(BaseModel):
    id: UUID
    login: str
    role: str
    is_teacher: bool
    is_active: bool
    full_name: str | None
    email: str | None
    created_at: datetime
    student_profile: StudentProfileOut | None = None


class AdminUserCreateRequest(BaseModel):
    login: str = Field(..., min_length=3, max_length=100)
    password: str = Field(..., min_length=8, max_length=128)
    role: str = Field(..., pattern="^(STUDENT|EMPLOYEE|ADMIN)$")
    is_teacher: bool = False
    is_active: bool = True
    full_name: str | None = Field(default=None, max_length=255)
    email: EmailStr | None = None
    group_name: str | None = Field(default=None, max_length=100)
    course: int | None = Field(default=None, ge=1, le=6)
    programme: str | None = Field(default=None, max_length=255)
    department: str | None = Field(default=None, max_length=255)


class AdminUserUpdateRequest(BaseModel):
    login: str | None = Field(default=None, min_length=3, max_length=100)
    password: str | None = Field(default=None, min_length=8, max_length=128)
    role: str | None = Field(default=None, pattern="^(STUDENT|EMPLOYEE|ADMIN)$")
    is_teacher: bool | None = None
    is_active: bool | None = None
    full_name: str | None = Field(default=None, max_length=255)
    email: EmailStr | None = None
    group_name: str | None = Field(default=None, max_length=100)
    course: int | None = Field(default=None, ge=1, le=6)
    programme: str | None = Field(default=None, max_length=255)
    department: str | None = Field(default=None, max_length=255)
