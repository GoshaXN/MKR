import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

from app.core.config import settings
from app.db.session import Base, get_db
from app.main import create_app


@pytest.fixture(scope="session")
def db_engine():
    url = os.getenv("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Задайте TEST_DATABASE_URL для интеграционных тестов PostgreSQL")
    schema = f"rbac_test_{uuid4().hex}"
    engine = create_engine(url, execution_options={"schema_translate_map": {None: schema}})
    try:
        with engine.begin() as conn:
            conn.execute(CreateSchema(schema))
            Base.metadata.create_all(conn)
        yield engine
    finally:
        with engine.begin() as conn:
            conn.execute(DropSchema(schema, cascade=True, if_exists=True))
        engine.dispose()


@pytest.fixture
def db_sessions(db_engine):
    with db_engine.connect() as conn:
        transaction = conn.begin()
        try:
            yield sessionmaker(
                bind=conn, autoflush=False, expire_on_commit=False,
                join_transaction_mode="create_savepoint",
            )
        finally:
            transaction.rollback()


@pytest.fixture
def client(db_sessions, monkeypatch, tmp_path):
    app = create_app()

    def override_get_db():
        with db_sessions() as db:
            yield db

    monkeypatch.setattr(settings, "FILE_STORAGE_DIR", tmp_path)
    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
