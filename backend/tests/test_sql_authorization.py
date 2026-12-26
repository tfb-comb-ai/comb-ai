from unittest.mock import Mock

import pytest
from sqlalchemy.orm import Session

from apps.api.routers import sql
from contracts.errors import ForbiddenError
from contracts.sql import ExternalSource, SqlRequest
from modules.governance.tokens import Principal


@pytest.mark.parametrize("operation", [sql.validate, sql.execute])
def test_denied_sql_never_resolves_external_sources(monkeypatch, operation) -> None:
    resolve = Mock(return_value=[])
    monkeypatch.setattr(sql.external, "resolve", resolve)

    monkeypatch.setattr(sql, "can_query_raw", lambda *_: False)
    payload = SqlRequest(
        sql="SELECT * FROM private",
        sources=[ExternalSource(alias="private", connection_id="restricted", sql="SELECT 1")],
    )
    viewer = Principal(actor_type="user", actor_id="viewer", role="viewer")

    with Session() as session, pytest.raises(ForbiddenError):
        operation(payload, session, viewer)

    resolve.assert_not_called()
