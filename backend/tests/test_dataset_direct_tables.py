from __future__ import annotations

import uuid

import pytest
from sqlalchemy import text

from contracts.dataset import DatasetColumn
from contracts.dataset_collection import DatasetTableEntry
from contracts.errors import InvalidQueryError
from contracts.semantic_model import CubeBinding, SemanticModelCheckRequest, SemanticModelDraft

pytestmark = pytest.mark.integration

LIVE = [
    DatasetColumn(column="id", type="integer", nullable=False),
    DatasetColumn(column="amount", type="decimal", precision=38, scale=6),
]
SQL = "select id, amount from fact"
VIEWS = [{"name": "analysis", "cubes": [{"join_path": "orders", "includes": ["total", "id"]}]}]


def _cube(name: str = "orders") -> dict:
    return {
        "name": name,
        "dimensions": [{"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True}],
        "measures": [{"name": "total", "sql": '{CUBE}."amount"', "type": "sum"}],
    }


def _entry(connection: str, **over: object) -> dict:
    return {
        "id": "orders",
        "name": "订单",
        "source": {
            "kind": "sql",
            "sql": SQL,
            "query_context": {"connection_id": connection, "schema_name": "dw"},
        },
        "columns": [c.model_dump() for c in LIVE],
        "grain": ["id"],
        "storage_mode": "query_ref",
        **over,
    }


@pytest.fixture
def direct(connection_api, monkeypatch):

    from sqlalchemy.orm import Session

    from db.models import CollectionRevision, DatasetCollection
    from modules.data_platform import warehouse

    client, auth, source, table, db = connection_api
    db.execute(
        text("UPDATE data_connection SET kind='hive', dsn=:dsn, direct_query=true WHERE id=:id"),
        {"id": source, "dsn": "impala://u:p@hive.example:10000/default?auth_mechanism=PLAIN"},
    )
    space = client.post("/api/v1/spaces", json={"name": "owner"}, headers=auth()).json()["id"]
    bare = client.post("/api/v1/spaces", json={"name": "bare"}, headers=auth()).json()["id"]
    reg = client.put(
        f"/api/v1/spaces/{space}/connections/{source}/registration",
        json={"all_tables": True},
        headers=auth(admin=True),
    ).json()["id"]
    asked: list[str] = []

    def sql_columns(_session, connection_id, sql):
        assert connection_id == source
        asked.append(sql)
        return list(LIVE), []

    monkeypatch.setattr(warehouse, "sql_columns", sql_columns)

    def session() -> Session:
        s = Session(bind=db, join_transaction_mode="create_savepoint")
        s.info["tenant_id"] = "default"
        s.info["reachable_space_ids"] = {space, bare}
        return s

    def collection(in_space: str = space, **over: object) -> str:
        cid = "ds_direct_" + uuid.uuid4().hex[:8]
        definition = {
            "id": cid,
            "name": "直连数据集",
            "space_id": in_space,
            "tables": [_entry(source, **over)],
        }
        with session() as s:
            s.add(
                DatasetCollection(
                    id=cid,
                    space_id=in_space,
                    draft=definition,
                    draft_revision=1,
                    published_revision=1,
                    published_draft=definition,
                )
            )
            s.add(CollectionRevision(collection_id=cid, revision=1, definition=definition))
            s.commit()
        return cid

    def draft(cid: str, model_space: str = space, **bindings: CubeBinding) -> SemanticModelDraft:
        return SemanticModelDraft(
            id="direct_m",
            name="直连数据集模型",
            space_id=model_space,
            native={"cubes": [_cube(name) for name in ("orders", *bindings)], "views": VIEWS},
            bindings={
                "orders": CubeBinding(collection_id=cid, definition_revision=1, table_id="orders"),
                **bindings,
            },
            row_policy={"unrestricted": True},
        )

    return {
        "space": space,
        "bare": bare,
        "reg": reg,
        "source": source,
        "table": table,
        "session": session,
        "collection": collection,
        "draft": draft,
        "asked": asked,
    }


def test_direct_entry_property() -> None:
    connection = {"connection_id": "c1", "schema_name": ""}
    sql = {"kind": "sql", "sql": "select 1 as a", "query_context": connection}
    base = {"id": "t", "name": "t", "columns": [{"column": "a", "type": "integer"}]}
    assert DatasetTableEntry.model_validate({**base, "source": sql}).direct
    assert not DatasetTableEntry.model_validate(
        {**base, "source": sql, "storage_mode": "materialized"}
    ).direct
    local = {"kind": "sql", "sql": "select 1 as a"}
    assert not DatasetTableEntry.model_validate({**base, "source": local}).direct
    asset = {"kind": "table_asset", "table_asset_id": "ta_x"}
    assert not DatasetTableEntry.model_validate({**base, "source": asset}).direct


def test_bind_resolves_dataset_direct_table_to_warehouse_sql(direct) -> None:
    from core.settings import get_settings
    from modules.data_platform import warehouse
    from modules.semantic_models import service

    cid = direct["collection"]()
    artifact = service.bind_model(direct["session"](), direct["draft"](cid), get_settings())
    cube = artifact.model["cubes"][0]

    assert "dw.fact" in cube["sql"].replace("`", "").replace('"', "")
    assert cube["data_source"] == warehouse.datasource_name(direct["source"], "hive")
    assert cube["measures"][0]["sql"] == "{CUBE}.`amount`"
    binding = artifact.definition["bindings"]["orders"]

    assert binding["registration_id"] == direct["reg"]
    assert binding["primary_key"] == ["id"]
    assert artifact.definition["direct_sources"]["orders"] == {
        "collection_id": cid,
        "definition_revision": 1,
        "table_id": "orders",
    }
    assert direct["asked"], "发布时要在数仓上核对结果列"


def test_plain_warehouse_model_has_no_collections_key(direct) -> None:

    from core.settings import get_settings
    from modules.semantic_models import service

    binding = CubeBinding(registration_id=direct["reg"], sql=SQL, primary_key=["id"], columns=LIVE)
    built = direct["draft"]("unused").model_copy(update={"bindings": {"orders": binding}})
    artifact = service.bind_model(direct["session"](), built, get_settings())
    assert "direct_sources" not in artifact.definition


def test_mixing_direct_and_local_is_rejected(direct, monkeypatch) -> None:
    from contracts.dataset import DatasetSpec
    from core.settings import get_settings
    from modules.semantic_models import service

    local = DatasetSpec(id=direct["table"], name="本地表", columns=LIVE, primary_key=["id"])
    monkeypatch.setattr(service, "get_dataset", lambda _s, _id: local)
    cid = direct["collection"]()
    built = direct["draft"](cid, local=CubeBinding(dataset_id=direct["table"]))
    with pytest.raises(InvalidQueryError, match="一个模型只能有一个数据源") as caught:
        service.bind_model(direct["session"](), built, get_settings())
    message = caught.value.message

    assert "orders" in message and "local" in message and "批准连接" in message
    check = service.check_model(
        direct["session"](),
        SemanticModelCheckRequest(
            native=built.native, bindings=built.bindings, space_id=direct["space"]
        ),
    )
    assert any(
        i.severity == "error" and "一个模型只能有一个数据源" in i.message for i in check.issues
    )


def test_no_registration_names_table_and_connection(direct) -> None:
    from core.settings import get_settings
    from modules.semantic_models import service

    cid = direct["collection"](in_space=direct["bare"])
    with pytest.raises(InvalidQueryError) as caught:
        service.bind_model(
            direct["session"](), direct["draft"](cid, model_space=direct["bare"]), get_settings()
        )
    message = caught.value.message
    assert "订单" in message and "批准连接" in message and "登记" in message


def test_direct_table_without_grain_is_unavailable(direct) -> None:
    from core.settings import get_settings
    from modules.semantic_models import service

    cid = direct["collection"](grain=[])
    with pytest.raises(InvalidQueryError, match="结果唯一键"):
        service.bind_model(direct["session"](), direct["draft"](cid), get_settings())


def test_braces_in_dataset_sql_name_the_table(direct) -> None:
    from core.settings import get_settings
    from modules.semantic_models import service

    entry = _entry(direct["source"])
    braces = {**entry["source"], "sql": "select id, amount from fact where c rlike 'a{2}'"}
    cid = direct["collection"](source=braces)
    with pytest.raises(InvalidQueryError, match="花括号") as caught:
        service.bind_model(direct["session"](), direct["draft"](cid), get_settings())
    assert "订单" in caught.value.message


def test_same_connection_model_sql_and_dataset_direct_table_mix(direct) -> None:

    from core.settings import get_settings
    from modules.semantic_models import service

    cid = direct["collection"]()
    written = CubeBinding(registration_id=direct["reg"], sql=SQL, primary_key=["id"], columns=LIVE)
    artifact = service.bind_model(
        direct["session"](), direct["draft"](cid, other=written), get_settings()
    )
    assert {b["registration_id"] for b in artifact.definition["bindings"].values()} == {
        direct["reg"]
    }


def test_revoked_registration_denies_queries_on_a_published_dataset_direct_model(direct) -> None:

    from apps.api.routers.cube import _require_warehouse_grants
    from contracts.errors import ForbiddenError
    from contracts.semantic_model import SemanticModelSave
    from core.settings import get_settings
    from db.space_connection_models import SpaceConnection
    from modules.semantic_models import service

    cid = direct["collection"]()
    session = direct["session"]()
    built = direct["draft"](cid)
    service.save_model(session, SemanticModelSave(draft=built, expected_revision=0))
    artifact = service.bind_model(session, built, get_settings())
    _require_warehouse_grants(session, "default", artifact)
    session.delete(session.get(SpaceConnection, direct["reg"]))
    session.flush()
    with pytest.raises(ForbiddenError, match="直连授权已撤销"):
        _require_warehouse_grants(session, "default", artifact)


def test_is_direct_is_false_when_the_dataset_cannot_be_read(direct) -> None:

    from modules.semantic_models import service

    missing = CubeBinding(collection_id="no_such_dataset", definition_revision=1, table_id="t")
    assert service.is_direct(direct["session"](), missing) is False


def test_double_quotes_on_a_hive_direct_table_are_reported_before_deploy(direct) -> None:

    from modules.semantic_models import service

    cid = direct["collection"]()
    draft = direct["draft"](cid)
    draft.native["cubes"][0]["measures"][0]["sql"] = '"amount"'
    entries = {"orders": DatasetTableEntry.model_validate(_entry(direct["source"]))}
    problems = service.direct_problems(
        direct["session"](), direct["space"], draft.bindings, entries, native=draft.native
    )
    assert any(cube == "orders" and "双引号" in message for cube, message in problems), problems

    draft.native["cubes"][0]["measures"][0]["sql"] = '{CUBE}."amount"'
    assert not service.direct_problems(
        direct["session"](), direct["space"], draft.bindings, entries, native=draft.native
    )


def test_a_truncated_deploy_summary_still_says_why_and_how_to_fix() -> None:

    from modules.codebase import failures
    from modules.semantic_models import service

    leftovers = [f"measures.member_number_{i}" for i in range(30)]
    text = failures.summary("模型 m 编译失败：", [service._quote_message("cust_deal", leftovers)])
    assert "双引号" in text and '{CUBE}."列名"' in text and "等 30 处" in text, text
    assert "member_number_29" not in text
