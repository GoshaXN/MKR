-- ============================================================================
-- Обновление существующей базы: приоритет заявлений стипендиатов
-- Добавляет в applications признак «студент является стипендиатом».
-- Признак используется для заявлений о несоответствии оценок (GRADE_MISMATCH):
-- такие заявки отображаются выше остальных в очередях сотрудников.
-- Скрипт идемпотентен и безопасен для повторного запуска.
-- ============================================================================

ALTER TABLE applications
    ADD COLUMN IF NOT EXISTS is_scholarship_holder BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_applications_priority
    ON applications(is_scholarship_holder, submitted_at DESC, created_at DESC);
