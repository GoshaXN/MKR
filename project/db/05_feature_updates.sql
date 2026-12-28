-- ============================================================================
-- Идемпотентная миграция для существующей БД:
-- 1. Настройки сроков рассмотрения (templates.deadline_days, applications.due_at)
-- 2. Расширенные статусы (IN_PROGRESS, AT_RESPONSIBLE, AT_TEACHER, IN_SYSTEM_UPDATE)
-- 3. Обновлённые схемы форм (преподаватель, семестр, удаление дубля expected_grade)
-- 4. Обновление decisions.updated_at для редактирования ответа сотрудника
-- 5. Журнал связи с преподавателем (teacher_contacts)
-- 6. Система уведомлений (user_notification_settings, notifications)
-- ============================================================================

-- 1. Сроки рассмотрения
ALTER TABLE templates
    ADD COLUMN IF NOT EXISTS deadline_days INTEGER NOT NULL DEFAULT 5;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_templates_deadline_days'
    ) THEN
        ALTER TABLE templates
            ADD CONSTRAINT chk_templates_deadline_days CHECK (deadline_days >= 1 AND deadline_days <= 365);
    END IF;
END
$$;

ALTER TABLE applications
    ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_applications_due_at ON applications(due_at);

-- 2. Расширенные статусы
ALTER TABLE statuses DROP CONSTRAINT IF EXISTS chk_statuses_code_valid;
ALTER TABLE statuses
    ADD CONSTRAINT chk_statuses_code_valid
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
    ));

INSERT INTO statuses (code, name) VALUES
    ('DRAFT',            'Черновик'),
    ('SUBMITTED',        'Подано'),
    ('IN_PROGRESS',      'В работе'),
    ('UNDER_REVIEW',     'На рассмотрении'),
    ('AT_RESPONSIBLE',   'У ответственного'),
    ('AT_TEACHER',       'У преподавателя'),
    ('IN_SYSTEM_UPDATE', 'В системе изменения'),
    ('ACCEPTED',         'Принято'),
    ('REJECTED',         'Отклонено')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name;

-- 3. Редактирование ответа сотрудника
ALTER TABLE decisions
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 4. Обновление схем форм (ABSENCE и GRADE_MISMATCH)
UPDATE template_versions tv
SET form_schema = '{
        "modes": ["FACTUAL", "ADVANCE_NOTICE"],
        "fields": [
            {"name": "mode", "label": "Режим подачи", "type": "enum", "values": ["FACTUAL", "ADVANCE_NOTICE"], "required": true},
            {"name": "reason", "label": "Причина пропуска", "type": "enum", "values": ["Болезнь", "Участие в олимпиаде/мероприятии", "Иная причина"], "required": true},
            {"name": "teacher_name", "label": "Преподаватель (ФИО)", "type": "string", "max_length": 255, "required": true},
            {"name": "explanation", "label": "Пояснение обстоятельств", "type": "text", "max_length": 2000, "required": true},
            {"name": "date_from", "label": "Дата начала отсутствия", "type": "date", "required": true},
            {"name": "date_to", "label": "Дата окончания отсутствия", "type": "date", "required": true},
            {"name": "missed_classes", "label": "Пропущенные занятия", "type": "array", "min_items": 1, "required": true}
        ]
    }'::jsonb,
    document_layout = 'Объяснительная записка о пропуске занятий от студента {{full_name}} (группа {{group_name}}). Преподаватель: {{teacher_name}}. Период: {{date_from}} — {{date_to}}. Причина: {{reason}}. Пояснение: {{explanation}}.'
FROM templates t
WHERE tv.template_id = t.id AND t.code = 'ABSENCE';

UPDATE template_versions tv
SET form_schema = '{
        "fields": [
            {"name": "discipline", "label": "Дисциплина", "type": "string", "required": true},
            {"name": "teacher_name", "label": "Преподаватель (ФИО)", "type": "string", "max_length": 255, "required": true},
            {"name": "semester", "label": "Семестр", "type": "enum", "values": ["1 семестр", "2 семестр", "3 семестр", "4 семестр", "5 семестр", "6 семестр", "7 семестр", "8 семестр", "9 семестр", "10 семестр", "11 семестр", "12 семестр"], "required": true},
            {"name": "control_type", "label": "Вид контроля", "type": "enum", "values": ["Экзамен", "Зачёт", "Дифференцированный зачёт", "Курсовая работа/проект", "Иной вид аттестации"], "required": true},
            {"name": "portal_grade", "label": "Оценка в личном кабинете", "type": "string", "required": true},
            {"name": "record_book_grade", "label": "Оценка в зачётной книжке", "type": "string", "required": true},
            {"name": "attestation_date", "label": "Дата проведения аттестации", "type": "date", "required": false},
            {"name": "problem_description", "label": "Описание проблемы", "type": "text", "max_length": 2000, "required": true}
        ]
    }'::jsonb,
    document_layout = 'Заявление о несоответствии оценок от студента {{full_name}} (группа {{group_name}}). Дисциплина: {{discipline}}, преподаватель: {{teacher_name}} ({{semester}}, {{control_type}}). В ЛК: {{portal_grade}}, в зачётной книжке: {{record_book_grade}}. Описание: {{problem_description}}.'
FROM templates t
WHERE tv.template_id = t.id AND t.code = 'GRADE_MISMATCH';

-- 5. Журнал связи с преподавателем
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

-- 6. Система уведомлений
CREATE TABLE IF NOT EXISTS user_notification_settings (
    user_id          UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
    telegram_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    telegram_chat_id TEXT NULL,
    max_enabled      BOOLEAN NOT NULL DEFAULT FALSE,
    max_contact      TEXT NULL,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

-- Привилегии для прикладных ролей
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
