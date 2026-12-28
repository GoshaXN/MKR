-- ============================================================================
-- Спринт 2 | Инфобезопасность (PostgreSQL): расширения, роли и привилегии
-- Источник истины: REST API и БД.docx + общие вводные Спринта 2
-- ============================================================================

-- Расширения для генерации UUID v4 и криптографических функций
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Ограничиваем права по умолчанию для публичной роли PUBLIC
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

DO $$
BEGIN
    EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
END
$$;

-- Создаём прикладную роль приложения с минимально необходимыми привилегиями
-- Доступ предоставляется отдельной учётной записи через членство в роли.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'reception_app') THEN
        CREATE ROLE reception_app NOLOGIN
            NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION
            CONNECTION LIMIT 50;
    END IF;
END
$$;

-- Отдельная роль только для чтения (аудит/мониторинг)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'reception_readonly') THEN
        CREATE ROLE reception_readonly NOLOGIN
            NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION
            CONNECTION LIMIT 10;
    END IF;
END
$$;

DO $$
BEGIN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO reception_app, reception_readonly', current_database());
END
$$;

GRANT USAGE ON SCHEMA public TO reception_app, reception_readonly;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO reception_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT ON TABLES TO reception_readonly;
