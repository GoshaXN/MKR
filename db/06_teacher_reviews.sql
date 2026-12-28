-- Дополнения 5–7. Повторный запуск сохраняет настройку и историю передач.
BEGIN;
CREATE TABLE IF NOT EXISTS teacher_review_settings (
    id integer PRIMARY KEY CHECK (id = 1),
    deadline_days integer NOT NULL DEFAULT 3 CHECK (deadline_days BETWEEN 1 AND 365)
);
INSERT INTO teacher_review_settings (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS teacher_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    teacher_id uuid REFERENCES users(id) ON DELETE RESTRICT,
    teacher_name text NOT NULL,
    sent_at timestamptz NOT NULL,
    due_at timestamptz NOT NULL,
    overdue_at timestamptz,
    answered_at timestamptz,
    result text,
    cancelled_at timestamptz,
    CHECK (due_at > sent_at),
    CHECK ((answered_at IS NULL) = (result IS NULL)),
    CHECK (answered_at IS NULL OR cancelled_at IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_open_review ON teacher_reviews(application_id)
    WHERE answered_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_review_due ON teacher_reviews(due_at)
    WHERE answered_at IS NULL AND cancelled_at IS NULL AND overdue_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_review_teacher ON teacher_reviews(teacher_id);
CREATE INDEX IF NOT EXISTS idx_review_history ON teacher_reviews(application_id, sent_at);
COMMIT;
