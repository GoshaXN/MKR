-- ============================================================================
-- Спринт 2 | Полная схема базы данных PostgreSQL (18 таблиц)
-- Источник истины: REST API и БД.docx (разделы 2.1–2.20)
-- Все идентификаторы имеют тип UUID.
-- Хранение паролей в открытом виде запрещено на уровне CHECK-ограничений.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 2.2 users — Учётные записи всех зарегистрированных пользователей
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    login         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL,
    is_teacher    BOOLEAN NOT NULL DEFAULT FALSE,
    full_name     TEXT NULL,
    email         TEXT NULL,
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_users_login_nonempty
        CHECK (btrim(login) <> '' AND char_length(login) BETWEEN 3 AND 100),
    CONSTRAINT chk_users_role_valid
        CHECK (role IN ('STUDENT', 'EMPLOYEE', 'ADMIN')),
    CONSTRAINT chk_users_teacher_only_employee
        CHECK (NOT is_teacher OR role = 'EMPLOYEE'),
    -- Запрет хранения паролей в открытом виде: разрешены только хэши Argon2id/Argon2 или bcrypt
    CONSTRAINT chk_users_password_hash_format
        CHECK (
            password_hash ~ '^\$argon2(id|i|d)\$'
            OR password_hash ~ '^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$'
        )
);

-- ----------------------------------------------------------------------------
-- 2.3 student_profiles — Дополнительные сведения студента (1 : 0..1)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS student_profiles (
    user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
    group_name TEXT NULL,
    course     INTEGER NULL,
    programme  TEXT NULL,
    department TEXT NULL,

    CONSTRAINT chk_student_profiles_course
        CHECK (course IS NULL OR (course >= 1 AND course <= 6))
);

-- ----------------------------------------------------------------------------
-- 2.4 sessions — Действующие авторизации пользователей
-- В credential_hash хранится SHA-256 (64 hex-символа) токена Bearer
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sessions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    credential_hash TEXT NOT NULL UNIQUE,
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ NULL,

    -- Запрет хранения сырого токена: строго SHA-256 в hex (64 символа)
    CONSTRAINT chk_sessions_credential_hash_sha256
        CHECK (credential_hash ~ '^[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- ----------------------------------------------------------------------------
-- 2.5 templates — Справочник доступных форм обращений
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS templates (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code          TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    deadline_days INTEGER NOT NULL DEFAULT 5,

    CONSTRAINT chk_templates_deadline_days
        CHECK (deadline_days >= 1 AND deadline_days <= 365)
);

-- ----------------------------------------------------------------------------
-- 2.6 template_versions — Неизменяемые версии полей и оформления шаблонов
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS template_versions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    template_id     UUID NOT NULL REFERENCES templates(id) ON DELETE RESTRICT,
    version         INTEGER NOT NULL,
    form_schema     JSONB NOT NULL,
    document_layout TEXT NOT NULL,
    file_policy     JSONB NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_template_versions_template_version UNIQUE (template_id, version),
    CONSTRAINT chk_template_versions_positive CHECK (version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_template_versions_template_id ON template_versions(template_id);

-- ----------------------------------------------------------------------------
-- 2.7 statuses — Справочник состояний заявки
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS statuses (
    id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,

    CONSTRAINT chk_statuses_code_valid
        CHECK (code IN (
            'DRAFT',
            'SUBMITTED',
            'IN_PROGRESS',
            'UNDER_REVIEW',
            'AT_RESPONSIBLE',
            'AT_TEACHER',
            'IN_SYSTEM_UPDATE',
            'ACCEPTED',
            'REJECTED'
        ))
);

-- ----------------------------------------------------------------------------
-- 2.13 queues — Очереди рассмотрения обращений
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS queues (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name       TEXT NOT NULL,
    is_active  BOOLEAN NOT NULL DEFAULT TRUE,
    is_default BOOLEAN NOT NULL DEFAULT FALSE
);

-- В системе должна существовать не более одной активной общей очереди дирекции
CREATE UNIQUE INDEX IF NOT EXISTS uq_queues_single_active_default
    ON queues(is_default)
    WHERE is_default = TRUE AND is_active = TRUE;

-- ----------------------------------------------------------------------------
-- 2.14 queue_members — Доступ сотрудников к очередям (M:N)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS queue_members (
    queue_id    UUID NOT NULL REFERENCES queues(id) ON DELETE RESTRICT,
    employee_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

    PRIMARY KEY (queue_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_queue_members_employee_id ON queue_members(employee_id);

-- ----------------------------------------------------------------------------
-- 2.15 routing_rules — Маршруты жалоб на инфраструктуру
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS routing_rules (
    id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    building  TEXT NOT NULL,
    category  TEXT NOT NULL,
    queue_id  UUID NOT NULL REFERENCES queues(id) ON DELETE RESTRICT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- Для одной пары building + category допускается не более одного активного правила
CREATE UNIQUE INDEX IF NOT EXISTS uq_routing_rules_active_pair
    ON routing_rules(building, category)
    WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_routing_rules_queue_id ON routing_rules(queue_id);

-- ----------------------------------------------------------------------------
-- 2.8 applications — Общие сведения и заполненная форма заявки
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS applications (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    number               TEXT NULL UNIQUE,
    student_id           UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    template_version_id  UUID NOT NULL REFERENCES template_versions(id) ON DELETE RESTRICT,
    status_id            UUID NOT NULL REFERENCES statuses(id) ON DELETE RESTRICT,
    queue_id             UUID NULL REFERENCES queues(id) ON DELETE RESTRICT,
    assigned_employee_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
    form_data            JSONB NOT NULL DEFAULT '{}'::jsonb,
    profile_snapshot     JSONB NULL,
    pep_confirmed        BOOLEAN NOT NULL DEFAULT FALSE,
    is_scholarship_holder BOOLEAN NOT NULL DEFAULT FALSE,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    submitted_at         TIMESTAMPTZ NULL,
    due_at               TIMESTAMPTZ NULL
);

-- Индексы из раздела 2.20
CREATE INDEX IF NOT EXISTS idx_applications_student_submitted
    ON applications(student_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_queue_status_submitted
    ON applications(queue_id, status_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_assigned_employee
    ON applications(assigned_employee_id);
CREATE INDEX IF NOT EXISTS idx_applications_template_version
    ON applications(template_version_id);
CREATE INDEX IF NOT EXISTS idx_applications_status_id
    ON applications(status_id);

-- Приоритет заявлений стипендиатов о несоответствии оценок в очереди рассмотрения
CREATE INDEX IF NOT EXISTS idx_applications_priority
    ON applications(is_scholarship_holder, submitted_at DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_due_at
    ON applications(due_at);

-- ----------------------------------------------------------------------------
-- 2.9 application_status_history — Последовательность изменений статуса
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS application_status_history (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id     UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    previous_status_id UUID NULL REFERENCES statuses(id) ON DELETE RESTRICT,
    new_status_id      UUID NOT NULL REFERENCES statuses(id) ON DELETE RESTRICT,
    changed_by         UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    changed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_status_history_app_changed
    ON application_status_history(application_id, changed_at);
CREATE INDEX IF NOT EXISTS idx_app_status_history_changed_by
    ON application_status_history(changed_by);

-- ----------------------------------------------------------------------------
-- 2.10 files — Сведения о файлах (сами файлы в файловом хранилище)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS files (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    uploaded_by    UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    purpose        TEXT NOT NULL,
    original_name  TEXT NOT NULL,
    storage_key    TEXT NOT NULL UNIQUE,
    media_type     TEXT NOT NULL,
    size_bytes     INTEGER NOT NULL,
    checksum       TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_files_purpose_valid
        CHECK (purpose IN ('ATTACHMENT', 'GENERATED', 'RESPONSE', 'SIGNED_SCAN')),
    CONSTRAINT chk_files_size_positive
        CHECK (size_bytes >= 0)
);

-- Для поданной заявки существует не более одного файла GENERATED
CREATE UNIQUE INDEX IF NOT EXISTS uq_files_single_generated_per_app
    ON files(application_id)
    WHERE purpose = 'GENERATED';

CREATE INDEX IF NOT EXISTS idx_files_application_id ON files(application_id);
CREATE INDEX IF NOT EXISTS idx_files_uploaded_by ON files(uploaded_by);

-- ----------------------------------------------------------------------------
-- 2.11 comments — Комментарии сотрудника в карточке заявки
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS comments (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    author_id      UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    text           TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_comments_text_nonempty CHECK (btrim(text) <> '')
);

CREATE INDEX IF NOT EXISTS idx_comments_application_id ON comments(application_id);
CREATE INDEX IF NOT EXISTS idx_comments_author_id ON comments(author_id);

-- ----------------------------------------------------------------------------
-- 2.12 decisions — Итоговый ответ по заявке (1 : 0..1)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS decisions (
    application_id UUID PRIMARY KEY REFERENCES applications(id) ON DELETE RESTRICT,
    employee_id    UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    text           TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_decisions_employee_id ON decisions(employee_id);

-- ----------------------------------------------------------------------------
-- 2.16 grade_checks — Подтверждение несоответствия оценок преподавателем
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS grade_checks (
    application_id UUID PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
    teacher_id     UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    confirmed      BOOLEAN NULL,
    comment        TEXT NULL,
    checked_at     TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_grade_checks_teacher_id ON grade_checks(teacher_id);

-- ----------------------------------------------------------------------------
-- 2.17 supervisor_choices — Желаемые руководители ВКР и ответы преподавателей
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS supervisor_choices (
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    teacher_id     UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    priority       INTEGER NOT NULL,
    decision       TEXT NOT NULL DEFAULT 'PENDING',
    decided_at     TIMESTAMPTZ NULL,

    PRIMARY KEY (application_id, teacher_id),
    CONSTRAINT uq_supervisor_choices_app_priority UNIQUE (application_id, priority),
    CONSTRAINT chk_supervisor_choices_priority CHECK (priority BETWEEN 1 AND 3),
    CONSTRAINT chk_supervisor_choices_decision CHECK (decision IN ('PENDING', 'ACCEPTED', 'DECLINED'))
);

CREATE INDEX IF NOT EXISTS idx_supervisor_choices_teacher_id ON supervisor_choices(teacher_id);

-- ----------------------------------------------------------------------------
-- 2.18 supervisor_assignments — Итоговое закрепление студента за руководителем ВКР
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS supervisor_assignments (
    application_id UUID PRIMARY KEY REFERENCES applications(id) ON DELETE RESTRICT,
    student_id     UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
    teacher_id     UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    assigned_by    UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    assigned_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supervisor_assignments_teacher_id ON supervisor_assignments(teacher_id);
CREATE INDEX IF NOT EXISTS idx_supervisor_assignments_assigned_by ON supervisor_assignments(assigned_by);

-- Проверка соответствия student_id автору связанной заявки (раздел 2.20)
CREATE OR REPLACE FUNCTION trg_check_supervisor_assignment_student()
RETURNS TRIGGER AS $$
DECLARE
    v_app_student_id UUID;
BEGIN
    SELECT student_id INTO v_app_student_id
    FROM applications
    WHERE id = NEW.application_id;

    IF v_app_student_id IS NULL OR v_app_student_id <> NEW.student_id THEN
        RAISE EXCEPTION 'supervisor_assignments.student_id must match applications.student_id';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS check_supervisor_assignment_student ON supervisor_assignments;
CREATE TRIGGER check_supervisor_assignment_student
    BEFORE INSERT OR UPDATE ON supervisor_assignments
    FOR EACH ROW EXECUTE FUNCTION trg_check_supervisor_assignment_student();

-- ----------------------------------------------------------------------------
-- 2.19 audit_log — Журнал административных действий и назначений
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id   UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    action     TEXT NOT NULL,
    details    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Запрет записи паролей и секретов сессий в журнал аудита (раздел 2.19)
    CONSTRAINT chk_audit_log_no_secrets
        CHECK (
            NOT (details ? 'password')
            AND NOT (details ? 'password_hash')
            AND NOT (details ? 'token')
            AND NOT (details ? 'credential_hash')
        )
);

CREATE INDEX IF NOT EXISTS idx_audit_log_actor_id ON audit_log(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at DESC);

-- ----------------------------------------------------------------------------
-- teacher_contacts — Журнал фиксации способов связи сотрудника с преподавателем
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS teacher_contacts (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    employee_id     UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    teacher_name    TEXT NOT NULL,
    contact_method  TEXT NOT NULL,
    contact_details TEXT NULL,
    summary         TEXT NOT NULL,
    contacted_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_teacher_contacts_method
        CHECK (contact_method IN ('EMAIL', 'PHONE', 'TELEGRAM', 'MAX', 'IN_PERSON', 'CORPORATE_CHAT', 'OTHER')),
    CONSTRAINT chk_teacher_contacts_summary_nonempty
        CHECK (btrim(summary) <> '')
);

CREATE INDEX IF NOT EXISTS idx_teacher_contacts_application_id ON teacher_contacts(application_id, contacted_at DESC);
CREATE INDEX IF NOT EXISTS idx_teacher_contacts_employee_id ON teacher_contacts(employee_id);

-- ----------------------------------------------------------------------------
-- user_notification_settings — Настройки каналов уведомлений пользователя (Email, Telegram, Max)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_notification_settings (
    user_id          UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
    telegram_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    telegram_chat_id TEXT NULL,
    max_enabled      BOOLEAN NOT NULL DEFAULT FALSE,
    max_contact      TEXT NULL,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- notifications — Журнал уведомлений пользователя
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    application_id UUID NULL REFERENCES applications(id) ON DELETE CASCADE,
    title          TEXT NOT NULL,
    message        TEXT NOT NULL,
    channels       JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_read        BOOLEAN NOT NULL DEFAULT FALSE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, is_read);

-- ----------------------------------------------------------------------------
-- Защита последнего активного администратора от отключения/смены роли (UC 07)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_prevent_last_admin_loss()
RETURNS TRIGGER AS $$
DECLARE
    v_remaining_admins INTEGER;
BEGIN
    IF OLD.role = 'ADMIN' AND OLD.is_active = TRUE
       AND (NEW.role <> 'ADMIN' OR NEW.is_active = FALSE) THEN
        SELECT COUNT(*) INTO v_remaining_admins
        FROM users
        WHERE role = 'ADMIN' AND is_active = TRUE AND id <> OLD.id;

        IF v_remaining_admins = 0 THEN
            RAISE EXCEPTION 'Cannot deactivate or demote the last active ADMIN account';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS prevent_last_admin_loss ON users;
CREATE TRIGGER prevent_last_admin_loss
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION trg_prevent_last_admin_loss();

-- Назначение привилегий прикладным ролям (если роли созданы в 01_security_roles.sql)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'reception_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO reception_app;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'reception_readonly') THEN
        GRANT SELECT ON ALL TABLES IN SCHEMA public TO reception_readonly;
    END IF;
END
$$;
