-- ============================================================================
-- Идемпотентная миграция:
-- 1. Официальный бланк «Объяснительная записка» (заполняет преподаватель)
-- 2. Подтверждение сканом (файл скана и факт подтверждения)
-- 3. Журнал напоминаний о сроке рассмотрения заявки
-- 4. Почтовые уведомления включены по умолчанию при наличии email
-- ============================================================================

BEGIN;

-- 1. Бланк изменения оценки
CREATE TABLE IF NOT EXISTS grade_change_forms (
    application_id          uuid PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
    filled_by               uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    record_number           text NULL,
    group_name              text NULL,
    discipline              text NULL,
    control_type            text NULL,
    change_summary          text NULL,
    grade                   text NULL,
    grade_received_details  text NULL,
    no_grade_reason         text NULL,
    teacher_signature_date  text NULL,
    record_change_number    text NULL,
    record_change_date      text NULL,
    created_at              timestamptz NOT NULL DEFAULT NOW(),
    updated_at              timestamptz NOT NULL DEFAULT NOW()
);

-- 2. Подтверждение сканом
-- На томах прошлых версий PostgreSQL разрешал только три вида файлов.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid='files'::regclass
          AND conname='chk_files_purpose_valid'
          AND position('SIGNED_SCAN' in pg_get_constraintdef(oid)) > 0
    ) THEN
        ALTER TABLE files DROP CONSTRAINT IF EXISTS chk_files_purpose_valid;
        ALTER TABLE files ADD CONSTRAINT chk_files_purpose_valid
            CHECK (purpose IN ('ATTACHMENT','GENERATED','RESPONSE','SIGNED_SCAN'));
    END IF;
END $$;

ALTER TABLE applications
    ADD COLUMN IF NOT EXISTS signed_scan_file_id uuid NULL REFERENCES files(id) ON DELETE SET NULL;
ALTER TABLE applications
    ADD COLUMN IF NOT EXISTS scan_confirmed_at timestamptz NULL;
ALTER TABLE applications
    ADD COLUMN IF NOT EXISTS scan_confirmed_by uuid NULL REFERENCES users(id) ON DELETE SET NULL;

-- 3. Напоминания о сроке рассмотрения
CREATE TABLE IF NOT EXISTS application_deadline_reminders (
    application_id  uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    threshold_days  integer NOT NULL,
    sent_at         timestamptz NOT NULL DEFAULT NOW(),
    PRIMARY KEY (application_id, threshold_days)
);

-- 4. Почтовые уведомления
ALTER TABLE user_notification_settings
    ALTER COLUMN email_enabled SET DEFAULT TRUE;

INSERT INTO user_notification_settings (user_id, email_enabled)
SELECT id, TRUE FROM users WHERE email IS NOT NULL AND btrim(email) <> ''
ON CONFLICT (user_id) DO NOTHING;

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

COMMIT;
