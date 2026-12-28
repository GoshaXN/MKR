-- Запуск через psql в сервисе migrate. Секрет поступает из окружения.
\getenv bot_password BOT_DB_PASSWORD
BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='reception_telegram') THEN
        CREATE ROLE reception_telegram LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
    END IF;
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO reception_telegram',current_database());
END $$;
ALTER ROLE reception_telegram PASSWORD :'bot_password';
GRANT USAGE ON SCHEMA public TO reception_telegram;
GRANT SELECT (id,is_active,role) ON users TO reception_telegram;
GRANT SELECT, INSERT, UPDATE, DELETE ON telegram_runtime TO reception_telegram;
GRANT SELECT, DELETE ON telegram_links TO reception_telegram;
GRANT SELECT, UPDATE, DELETE ON telegram_outbox TO reception_telegram;
GRANT SELECT (user_id,telegram_chat_id,telegram_enabled,telegram_bot_id),
      UPDATE (telegram_enabled,telegram_chat_id,telegram_bot_id,updated_at)
      ON user_notification_settings TO reception_telegram;
COMMIT;
