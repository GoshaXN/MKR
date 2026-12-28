"""Use the project's isolated PostgreSQL schema when configured."""
import os

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker

from app.db.session import Base
from tests.test_auth_and_rbac import actors, password_hash, template_version_id  # noqa: F401


@compiles(JSONB, "sqlite")
def compile_jsonb(element, compiler, **kwargs):
    return "JSON"


@pytest.fixture
def db_sessions(request, tmp_path):
    if os.getenv("TEST_DATABASE_URL"):
        yield request.getfixturevalue("db_sessions")
        return

    # A separate file per test lets the reader see only committed changes.
    engine = create_engine(f"sqlite:///{tmp_path / 'reception.db'}")

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    try:
        Base.metadata.create_all(engine)
        yield sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    finally:
        engine.dispose()
