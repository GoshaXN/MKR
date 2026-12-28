"""Isolated API rules. No database or HTTP server required."""
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.api.v1.applications import _change_status, _validate_form
from app.models.models import ApplicationStatusHistory, Status


@pytest.mark.parametrize("rules,value", [
    ({"required": True}, None),
    ({"required": True}, "  "),
    ({"required": True}, []),
    ({"max_length": 3}, "тест"),
    ({"type": "enum", "values": ["А", "Б"]}, "В"),
    ({"type": "array", "min_items": 2}, ["А"]),
    ({"type": "array"}, "А"),
])
def test_invalid_form(rules, value):
    with pytest.raises(HTTPException) as error:
        _validate_form({"fields": [{"name": "item", **rules}]}, {"item": value})
    assert error.value.status_code == 422


@pytest.mark.parametrize("rules,value,submit", [
    ({"required": True}, None, False),
    ({"max_length": 3}, "ЯрГ", True),
    ({"type": "enum", "values": ["А", "Б"]}, "Б", True),
    ({"type": "array", "min_items": 2}, ["А", "Б"], True),
])
def test_valid_form(rules, value, submit):
    _validate_form({"fields": [{"name": "item", **rules}]}, {"item": value}, require_all=submit)


def test_transition_records_both_statuses_and_author():
    db = Mock(spec=Session)
    previous = uuid4()
    item = SimpleNamespace(id=uuid4(), status_id=previous)
    author = SimpleNamespace(id=uuid4())
    target = Status(id=uuid4(), code="SUBMITTED")
    db.scalar.return_value = target
    assert _change_status(db, item, target.code, author) is target
    assert item.status_id == target.id
    db.add.assert_called_once()
    row = db.add.call_args.args[0]
    assert isinstance(row, ApplicationStatusHistory)
    assert (row.application_id, row.changed_by) == (item.id, author.id)
    assert (row.previous_status_id, row.new_status_id) == (previous, target.id)


def test_unknown_status_does_not_change_application():
    db = Mock(spec=Session)
    db.scalar.return_value = None
    original = uuid4()
    item = SimpleNamespace(status_id=original)
    with pytest.raises(HTTPException) as error:
        _change_status(db, item, "MISSING", SimpleNamespace(id=uuid4()))
    assert error.value.status_code == 500
    assert item.status_id == original
    db.add.assert_not_called()
