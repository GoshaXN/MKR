-- Выполняется при каждом запуске Compose, включая ранее созданный том.
BEGIN;
ALTER TABLE user_notification_settings ADD COLUMN IF NOT EXISTS telegram_bot_id bigint;
-- Старые значения вводились вручную, принадлежность чата не подтверждена.
UPDATE user_notification_settings SET telegram_enabled=false, telegram_chat_id=NULL
WHERE telegram_bot_id IS NULL AND (telegram_enabled OR telegram_chat_id IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS telegram_personal_chat ON user_notification_settings(telegram_chat_id)
    WHERE telegram_chat_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS telegram_runtime (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    bot_id bigint NOT NULL, username text NOT NULL,
    last_seen timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS telegram_links (
    user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    token_hash varchar(64) UNIQUE NOT NULL, bot_id bigint NOT NULL,
    expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS telegram_outbox (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    bot_id bigint NOT NULL, chat_id text NOT NULL,
    application_id uuid, number text, changes text[] NOT NULL,
    transaction_id xid8 NOT NULL DEFAULT pg_current_xact_id(),
    attempts integer NOT NULL DEFAULT 0,
    available_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (transaction_id, application_id, user_id)
);
CREATE INDEX IF NOT EXISTS telegram_ready ON telegram_outbox(available_at,id);
CREATE INDEX IF NOT EXISTS telegram_order ON telegram_outbox(user_id,id);

-- Очередь принадлежит конкретной привязке. При отключении её не переносим.
CREATE OR REPLACE FUNCTION tg_forget_queue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.telegram_enabled AND (NOT NEW.telegram_enabled OR
       NEW.telegram_chat_id IS DISTINCT FROM OLD.telegram_chat_id OR
       NEW.telegram_bot_id IS DISTINCT FROM OLD.telegram_bot_id) THEN
        DELETE FROM telegram_outbox WHERE user_id=OLD.user_id;
    END IF;
    RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS tg_unlinked ON user_notification_settings;
CREATE TRIGGER tg_unlinked AFTER UPDATE ON user_notification_settings
    FOR EACH ROW EXECUTE FUNCTION tg_forget_queue();

-- Несколько изменений одной заявки за транзакцию дают одно сообщение.
-- В очередь не попадают ФИО, содержимое полей, вложений, комментариев и решений.
CREATE OR REPLACE FUNCTION tg_application_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    a applications%ROWTYPE;
    labels text[] := '{}';
    state text;
    detail text;
BEGIN
    IF TG_OP='UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NULL; END IF;
    IF TG_TABLE_NAME='applications' THEN
        IF TG_OP='DELETE' THEN a := OLD; ELSE a := NEW; END IF;
    ELSE
        SELECT * INTO a FROM applications
        WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.application_id ELSE NEW.application_id END;
    END IF;
    IF a.submitted_at IS NULL THEN RETURN NULL; END IF;
    IF TG_TABLE_NAME='applications' THEN
        SELECT name INTO state FROM statuses WHERE id=a.status_id;
        IF TG_OP='DELETE' THEN
            labels := ARRAY['Заявка удалена.'];
        ELSIF TG_OP='INSERT' OR OLD.submitted_at IS NULL THEN
            labels := ARRAY['Заявка подана. Статус: ' || state || '.'];
        ELSE
            IF OLD.status_id IS DISTINCT FROM NEW.status_id THEN
                labels := array_append(labels, 'Статус: ' || state || '.');
            END IF;
            IF OLD.assigned_employee_id IS DISTINCT FROM NEW.assigned_employee_id THEN
                labels := array_append(labels, 'Изменился ответственный сотрудник.');
            END IF;
            IF OLD.queue_id IS DISTINCT FROM NEW.queue_id THEN
                labels := array_append(labels, 'Изменилась очередь рассмотрения.');
            END IF;
            IF OLD.signed_scan_file_id IS DISTINCT FROM NEW.signed_scan_file_id THEN
                labels := array_append(labels, CASE
                    WHEN NEW.signed_scan_file_id IS NULL THEN 'Подписанный скан удалён.'
                    WHEN OLD.signed_scan_file_id IS NULL THEN 'Загружен подписанный скан. Ожидается подтверждение.'
                    ELSE 'Подписанный скан заменён. Ожидается новое подтверждение.'
                END);
            ELSIF OLD.scan_confirmed_at IS DISTINCT FROM NEW.scan_confirmed_at THEN
                labels := array_append(labels, CASE WHEN NEW.scan_confirmed_at IS NULL
                    THEN 'Подтверждение скана отменено.' ELSE 'Подписанный скан подтверждён.' END);
            END IF;
            IF cardinality(labels)=0 AND OLD.due_at IS NOT DISTINCT FROM NEW.due_at
               AND NOT (OLD.number IS NULL AND NEW.number IS NOT NULL) THEN
                labels := ARRAY['Обновлены данные заявки.'];
            END IF;
        END IF;
        IF TG_OP <> 'DELETE' AND (TG_OP='INSERT' OR OLD.due_at IS DISTINCT FROM NEW.due_at) THEN
            labels := array_append(labels, coalesce('Срок рассмотрения: ' ||
                to_char(a.due_at AT TIME ZONE 'Europe/Moscow','DD.MM.YYYY HH24:MI') || ' мск.', 'Срок рассмотрения снят.'));
        END IF;
    ELSE
        -- Вставку и удаление файлов скана уже отражает signed_scan_file_id.
        IF TG_TABLE_NAME = 'files' THEN
            IF TG_OP='INSERT' AND NEW.purpose='SIGNED_SCAN' THEN RETURN NULL; END IF;
            IF TG_OP='DELETE' AND OLD.purpose='SIGNED_SCAN' THEN RETURN NULL; END IF;
        END IF;
        IF TG_TABLE_NAME='grade_change_forms' AND TG_OP='UPDATE' THEN
            IF (to_jsonb(NEW)-'updated_at') = (to_jsonb(OLD)-'updated_at') THEN RETURN NULL; END IF;
        END IF;
        detail := CASE TG_TABLE_NAME
            WHEN 'grade_change_forms' THEN CASE TG_OP
                WHEN 'INSERT' THEN 'Заполнен бланк изменения оценки.'
                WHEN 'UPDATE' THEN 'Обновлён бланк изменения оценки.'
                ELSE 'Бланк изменения оценки удалён.' END
            WHEN 'decisions' THEN CASE TG_OP WHEN 'INSERT' THEN 'В личном кабинете доступен ответ.'
                WHEN 'UPDATE' THEN 'Ответ по заявке изменён.' ELSE 'Решение отозвано.' END
            WHEN 'teacher_contacts' THEN 'Обновлён журнал связи с преподавателем.'
            WHEN 'teacher_reviews' THEN 'Обновлена информация о проверке преподавателем.'
            WHEN 'files' THEN 'Изменился список файлов.'
            WHEN 'comments' THEN 'Обновлены комментарии.'
            WHEN 'grade_checks' THEN 'Обновлена проверка оценки.'
            ELSE 'Обновлены сведения о научном руководителе.' END;
        IF TG_TABLE_NAME='teacher_reviews' AND TG_OP='UPDATE' THEN
            IF NEW.answered_at IS DISTINCT FROM OLD.answered_at THEN
                detail := 'Получен ответ преподавателя.';
            ELSIF NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at THEN
                detail := 'Проверка преподавателем отменена.';
            ELSIF NEW.overdue_at IS DISTINCT FROM OLD.overdue_at THEN
                detail := 'Истёк срок ответа преподавателя.';
            END IF;
        END IF;
        labels := ARRAY[detail];
    END IF;

    INSERT INTO telegram_outbox(user_id,bot_id,chat_id,application_id,number,changes)
    SELECT p.user_id,p.telegram_bot_id,p.telegram_chat_id,a.id,a.number,labels
    FROM user_notification_settings p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=a.student_id AND u.is_active AND u.role='STUDENT' AND p.telegram_enabled
      AND p.telegram_bot_id IS NOT NULL AND p.telegram_chat_id IS NOT NULL
    ON CONFLICT (transaction_id,application_id,user_id) DO UPDATE SET
        number=coalesce(EXCLUDED.number,telegram_outbox.number),
        changes=telegram_outbox.changes || EXCLUDED.changes;
    RETURN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['applications','decisions','files','comments','teacher_contacts',
        'teacher_reviews','grade_change_forms','grade_checks','supervisor_choices','supervisor_assignments']
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS tg_change ON %I',t);
        EXECUTE format('CREATE TRIGGER tg_change AFTER INSERT OR UPDATE OR DELETE ON %I
                        FOR EACH ROW EXECUTE FUNCTION tg_application_change()',t);
    END LOOP;
END $$;
COMMIT;
