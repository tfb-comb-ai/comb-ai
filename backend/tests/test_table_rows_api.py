from __future__ import annotations

from uuid import uuid4

import duckdb
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import DataVersion, TableAsset
from db.space_models import Space
from modules.data_platform.storage import VersionLayout
from modules.governance.spaces import list_spaces
from modules.governance.tokens import Principal, issue_token

pytestmark = pytest.mark.integration


@pytest.fixture
def table_data_fixture(monkeypatch, tmp_path):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    monkeypatch.setenv("DATA_ROOT", str(tmp_path))
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)

    tenant = "default"
    factory.configure(info={"tenant_id": tenant})

    actor = "u_rows_" + uuid4().hex[:8]
    owner = Principal(actor_type="user", actor_id=actor, role="viewer", tenant_id=tenant)

    mine = "t_mine_" + uuid4().hex[:8]
    others = "t_others_" + uuid4().hex[:8]
    other_space = "s_" + uuid4().hex[:8]

    with factory.begin() as s:
        s.info["tenant_id"] = tenant

        personal = next(sp.id for sp in list_spaces(s, owner) if sp.kind == "personal")
        s.add(Space(id=other_space, tenant_id=tenant, name="别人的空间", kind="team", owner_id="x"))
        s.flush()
        s.add(
            TableAsset(
                id=mine,
                tenant_id=tenant,
                name="我的表",
                table_name=mine,
                primary_key=["id"],
                columns=[
                    {"column": "id", "type": "string"},
                    {"column": "amount", "type": "decimal"},
                ],
                space_id=personal,
            )
        )
        s.add(
            TableAsset(
                id=others,
                tenant_id=tenant,
                name="别人的表",
                table_name=others,
                primary_key=["id"],
                columns=[{"column": "id", "type": "string"}],
                space_id=other_space,
            )
        )
        s.flush()
        s.add(
            DataVersion(
                source_id=mine, version_id="v1", path=str(tmp_path), status="ready", is_current=True
            )
        )
        s.add(
            DataVersion(
                source_id=others,
                version_id="v1",
                path=str(tmp_path),
                status="ready",
                is_current=True,
            )
        )

    layout = VersionLayout(tmp_path, mine, "v1")
    layout.ensure_directory()
    target = layout.table_path(mine)
    duckdb.connect().execute(
        "COPY (SELECT * FROM (VALUES ('r1', 12345678901234567890.12::DECIMAL(38,2))) "
        f"AS t(id, amount)) TO '{target}' (FORMAT PARQUET)"
    )

    app = create_app()

    def dependency():
        with factory.begin() as s:
            yield s

    app.dependency_overrides[get_session] = dependency

    def auth():
        return {
            "Authorization": "Bearer "
            + issue_token(actor_type="user", actor_id=actor, role="viewer", tenant_id=tenant)
        }

    with TestClient(app) as client:
        yield client, mine, others, auth
    with factory.begin() as s:
        s.info["tenant_id"] = tenant
        s.query(DataVersion).filter(DataVersion.source_id.in_([mine, others])).delete(
            synchronize_session=False
        )
        s.query(TableAsset).filter(TableAsset.id.in_([mine, others])).delete(
            synchronize_session=False
        )
        s.query(Space).filter(Space.id == other_space).delete()
    engine.dispose()
    get_settings.cache_clear()


def test_未登录拿不到任何数据表(table_data_fixture):
    client, *_ = table_data_fixture
    assert client.post("/api/v1/table-data/rows", json={"dataset_id": "x"}).status_code == 401
    assert client.get("/api/v1/table-data/datasets").status_code == 401


def test_够不着的空间里的数据表读不到(table_data_fixture):

    client, mine, others, auth = table_data_fixture

    listed = {
        item["id"] for item in client.get("/api/v1/table-data/datasets", headers=auth()).json()
    }
    assert mine in listed
    assert others not in listed

    response = client.post("/api/v1/table-data/rows", json={"dataset_id": others}, headers=auth())
    assert response.status_code == 403


def test_读得到自己的表且金额是字符串(table_data_fixture):
    client, mine, _others, auth = table_data_fixture
    body = client.post("/api/v1/table-data/rows", json={"dataset_id": mine}, headers=auth()).json()
    amount = [c for c in body["columns"] if c["type"] == "decimal"]
    assert amount, "这张表应当有 decimal 列，否则这条用例测不到精度"
    index = body["columns"].index(amount[0])
    assert all(row[index] is None or isinstance(row[index], str) for row in body["rows"])
    assert body["rows"][0][index] == "12345678901234567890.12"


def test_物理明细附加授权列翻译并保留原始键和精确金额(table_data_fixture):
    client, mine, _others, auth = table_data_fixture
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine)
    try:
        with factory.begin() as session:
            asset = session.get(TableAsset, mine)
            asset.columns = [
                {**c, "label": "金额", "localizations": {"en": {"label": "Amount"}}}
                if c["column"] == "amount"
                else c
                for c in asset.columns
            ]
        response = client.post("/api/v1/table-data/rows", json={"dataset_id": mine}, headers=auth())
        assert response.status_code == 200, response.text
        body = response.json()
        column = next(c for c in body["columns"] if c["name"] == "amount")
        assert column["label"] == "金额"
        assert column["localizations"]["en"]["label"] == "Amount"
        assert body["rows"][0][body["columns"].index(column)] == "12345678901234567890.12"
    finally:
        engine.dispose()
