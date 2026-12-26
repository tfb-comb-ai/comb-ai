from __future__ import annotations

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.dataset import DatasetSpec
from core.settings import get_settings
from db.models import TableAsset
from modules.data_catalog.schema import ConfigLogicalSchema
from modules.governance.tokens import issue_token
from modules.sql_console import visibility

TENANT = "default"


def _spec(dataset_id: str, table: str) -> DatasetSpec:
    return DatasetSpec(
        id=dataset_id,
        name=dataset_id,
        table=table,
        primary_key=["id"],
        columns=[{"column": "id", "type": "string", "label": "编号", "nullable": False}],
    )


def test_同表名的两个资产都保留_按表名再按数据集编码排序() -> None:
    schema = ConfigLogicalSchema(
        [
            _spec("ds_b", "orders"),
            _spec("ds_z", "alpha"),
            _spec("ds_a", "orders"),
        ]
    )
    assert [(d.table, d.source_id) for d in schema.datasets()] == [
        ("alpha", "ds_z"),
        ("orders", "ds_a"),
        ("orders", "ds_b"),
    ]


def test_同表名也不在这里抛错() -> None:

    schema = ConfigLogicalSchema([_spec("ds_a", "orders"), _spec("ds_b", "orders")])
    assert [d.source_id for d in schema.datasets()] == ["ds_a", "ds_b"]


@pytest.mark.integration
def test_同名表_sql_schema接口返回200并标出冲突(monkeypatch: pytest.MonkeyPatch) -> None:

    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    tag = uuid.uuid4().hex[:8]
    actor = f"admin_{tag}"
    table = f"samename_{tag}"
    ids = {"a": f"dsa_{tag}", "b": f"dsb_{tag}"}
    with (
        engine.connect() as connection,
        connection.begin() as transaction,
        Session(connection, info={"tenant_id": TENANT, "actor_id": "setup"}) as session,
    ):
        for dataset_id in ids.values():
            session.add(
                TableAsset(
                    id=dataset_id,
                    name=dataset_id,
                    table_name=table,
                    primary_key=["id"],
                    columns=[
                        {"column": "id", "type": "string", "label": "编号", "nullable": False}
                    ],
                )
            )
        session.flush()
        app = create_app()
        app.dependency_overrides[get_session] = lambda: session
        handed: list[list[tuple[str, str]]] = []
        real = visibility.visible_datasets

        def spy(session: Session, *, schema: ConfigLogicalSchema, **kwargs: Any) -> Any:
            handed.append([(d.table, d.source_id) for d in schema.datasets()])
            return real(session, schema=schema, **kwargs)

        monkeypatch.setattr("apps.api.routers.sql.visible_datasets", spy)
        token = issue_token(actor_type="user", actor_id=actor, role="admin", tenant_id=TENANT)
        with TestClient(app) as client:
            response = client.get(
                "/api/v1/sql/schema", headers={"Authorization": f"Bearer {token}"}
            )
        assert response.status_code == 200, response.text

        assert {(table, i) for i in ids.values()} <= set(handed[-1])
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()
