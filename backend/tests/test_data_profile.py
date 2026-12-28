# ruff: noqa: F811  pytest


from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from sqlalchemy import delete, select

from apps.api.deps import get_principal
from contracts.dataset import DatasetColumn
from contracts.dataset_collection import DatasetTableEntry, SqlSource
from contracts.errors import ConflictError, ErrorCode, ForbiddenError, NotFoundError
from contracts.semantic_model import CubeBinding, SemanticModelCheckRequest
from contracts.user import UserTokenCreate
from db.models import (
    AppUser,
    AuditLog,
    CollectionRevision,
    CubeModelArtifact,
    DatasetCollection,
    SemanticModel,
    UserToken,
)
from modules.codebase import profiling
from modules.data_platform import collection_revisions
from modules.governance import row_policy, users
from modules.governance.tokens import McpAccess, Principal
from modules.semantic_models import service as models
from tests.test_code_deploy import (  # noqa: F401  pytest
    DATASET,
    MODEL,
    codes,
    default_env,
    env,
    request,
    run,
    ship,
)
from tests.test_code_repository import Env
from tests.test_mcp_factory_tools import call as _call
from tests.test_mcp_factory_tools import data, failure

pytestmark = pytest.mark.integration


def call(target: Env, name: str, **kwargs: Any) -> dict[str, Any]:

    return _call(target, name, space=target.sid, **kwargs)


ROWS = [
    {"id": i, "name": "a" if i % 3 else "b", "mobile": f"1380000{i:04d}", "code": f"K{i % 29}"}
    for i in range(1, 31)
]


class ProfileCube:
    contexts: list[dict[str, Any]] = []
    columns: list[str] = []

    def __init__(self, *_args, **_kwargs) -> None:
        pass

    def close(self) -> None:
        pass

    def _value(self, name: str, rows: list[dict]) -> Any:
        if name == "rows":
            return str(len(rows))
        column, kind = name.split("_", 1)
        values = [
            r[ProfileCube.columns[int(column[1:])]]
            for r in rows
            if r[ProfileCube.columns[int(column[1:])]] is not None
        ]
        return {
            "n": str(len(values)),
            "d": str(len(set(values))),
            "min": min(values, default=None),
            "max": max(values, default=None),
        }[kind]

    def _rows(self, query: dict) -> tuple[list[dict], int]:
        strip = lambda m: m.removeprefix("profile.")  # noqa: E731
        dims = [strip(d) for d in query.get("dimensions", [])]
        measures = [strip(m) for m in query.get("measures", [])]
        if query.get("ungrouped"):
            out = [{f"profile.{d}": r[ProfileCube.columns[int(d[1:])]] for d in dims} for r in ROWS]
            return out[: query.get("limit", 10_000)], len(out)

        groups: dict[tuple, list[dict]] = {} if dims else {(): []}
        for r in ROWS:
            groups.setdefault(tuple(r[ProfileCube.columns[int(d[1:])]] for d in dims), []).append(r)
        out = [
            {
                **{f"profile.{d}": key[i] for i, d in enumerate(dims)},
                **{f"profile.{m}": self._value(m, members) for m in measures},
            }
            for key, members in groups.items()
        ]
        if query.get("order"):
            out.sort(key=lambda r: -int(r["profile.rows"]))
        return out[: query.get("limit", 10_000)], len(out)

    def load(self, query: dict, context: dict) -> list[dict]:
        ProfileCube.contexts.append(context)
        return self._rows(query)[0]

    def load_response(self, query: dict, context: dict, **_kw) -> dict:
        ProfileCube.contexts.append(context)
        rows, total = self._rows(query)
        return {"data": rows, **({"total": total} if query.get("total") else {})}


def _dataset(env: Env) -> dict:
    sales, _ = codes(env)
    sql = (
        "select i as id, case when i % 3 = 0 then 'b' else 'a' end as name, "
        "'1380000' || lpad(cast(i as varchar), 4, '0') as mobile, 'K' || cast(i % 29 as varchar) as code "
        "from range(1, 31) t(i)"
    )
    table = DATASET["tables"][0] | {
        "source": {"kind": "sql", "sql": sql},
        "columns": [
            {"column": "id", "type": "integer", "nullable": False},
            {"column": "name", "type": "string"},
            {"column": "mobile", "type": "string"},
            {"column": "code", "type": "string"},
        ],
    }
    return DATASET | {"id": sales, "tables": [table]}


@pytest.fixture
def live(env: Env, monkeypatch) -> Env:
    sales, _ = codes(env)
    ship(env, [("dataset", sales, _dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    monkeypatch.setattr(models, "CubeClient", ProfileCube)
    ProfileCube.contexts = []
    native = profiling._native

    def recording(columns, key):
        ProfileCube.columns = [c.column for c in columns]
        return native(columns, key)

    monkeypatch.setattr(profiling, "_native", recording)
    return env


def _audits(env: Env, action: str) -> list[AuditLog]:
    with env.factory() as session:
        return list(
            session.scalars(
                select(AuditLog).where(
                    AuditLog.action == action, AuditLog.resource == f"{codes(env)[0]}.orders"
                )
            )
        )


def test_profile_gives_stats_top_values_and_masked_samples_capped_at_20(live: Env) -> None:
    sales, _ = codes(live)
    out = data(call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders"))
    assert out["rows"] == 30
    by = {c["column"]: c for c in out["columns"]}
    assert by["id"]["distinct"] == 30 and "top" not in by["id"]
    assert by["name"]["top"] == [{"value": "a", "count": 20}, {"value": "b", "count": 10}]

    assert by["mobile"]["masked"] is True and by["mobile"]["min"] == profiling.MASK
    assert by["mobile"]["non_null"] == 30
    assert len(out["sample"]) == profiling.SAMPLE_LIMIT == 20
    assert {r["mobile"] for r in out["sample"]} == {profiling.MASK}
    assert {r["name"] for r in out["sample"]} <= {"a", "b"}

    assert "sample" in failure(
        call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders", sample=21)
    )
    [audit] = [a for a in _audits(live, "data.profile") if "outcome" not in a.detail]
    assert audit.actor_id == "owner" and audit.detail["masked"] == ["mobile"]
    assert audit.detail["sample_rows"] == 20 and audit.detail["dataset"]


def test_key_check_counts_and_lists_duplicate_keys(live: Env) -> None:
    sales, _ = codes(live)
    good = data(
        call(
            live, "data_key_check", space_id=live.sid, dataset=sales, table="orders", columns=["id"]
        )
    )
    assert good["usable_as_key"] is True and good["distinct_keys"] == 30
    bad = data(
        call(
            live,
            "data_key_check",
            space_id=live.sid,
            dataset=sales,
            table="orders",
            columns=["code"],
        )
    )
    assert bad["usable_as_key"] is False and bad["distinct_keys"] == 29
    assert bad["duplicates"] == [{"key": {"code": "K1"}, "count": 2}]
    assert len(_audits(live, "data.profile_key")) == 2


def test_only_people_with_dataset_preview_permission_can_profile(live: Env) -> None:
    sales, _ = codes(live)

    for user in ("writer", "outsider", "reader"):
        failure(
            call(live, "data_profile", user=user, space_id=live.sid, dataset=sales, table="orders")
        )
        failure(
            call(
                live,
                "data_key_check",
                user=user,
                space_id=live.sid,
                dataset=sales,
                table="orders",
                columns=["id"],
            )
        )
    assert not ProfileCube.contexts

    for action in ("data.profile", "data.profile_key"):
        audits = _audits(live, action)
        assert sorted(a.actor_id for a in audits) == ["outsider", "reader", "writer"]
        assert all(a.detail["outcome"] == "denied" and a.detail["reason"] for a in audits)
        assert all(a.detail["dataset"] == sales for a in audits)


def _external(live: Env, principal: Principal, name: str, **arguments: Any) -> dict[str, Any]:

    app = live.client.app
    app.dependency_overrides[get_principal] = lambda: principal
    try:
        response = live.client.post(
            "/api/v1/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            },
            headers={"X-Shuzi-Via": "assistant", "X-Shuzi-Space": live.sid},
        )
        listed = live.client.post(
            "/api/v1/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"}
        ).json()["result"]["tools"]
    finally:
        app.dependency_overrides.pop(get_principal, None)
    assert not {t["name"] for t in listed} & profiling.NAMES
    assert response.status_code == 200, response.text
    return response.json()["result"]


def test_external_oauth_clients_are_refused_even_with_the_factory_scope(live: Env) -> None:
    sales, _ = codes(live)
    oauth = Principal(
        tenant_id=live.tenant,
        actor_type="user",
        actor_id="owner",
        role="viewer",
        mcp=McpAccess(
            audience="http://testserver/api/v1/mcp",
            client_id="c1",
            grant_id="g1",
            scopes=("mcp:factory", "mcp:read"),
        ),
    )
    refused = _external(live, oauth, "data_profile", dataset=sales, table="orders")
    assert "only available to the platform's AI assistant" in failure(refused)
    refused = _external(
        live, oauth, "data_key_check", dataset=sales, table="orders", columns=["id"]
    )
    assert failure(refused)
    assert not ProfileCube.contexts
    for action in ("data.profile", "data.profile_key"):
        [audit] = _audits(live, action)
        assert audit.actor_id == "owner" and audit.detail["outcome"] == "denied"
        assert audit.detail["reason"] == "not_assistant" and audit.detail["dataset"] == sales

    plain = call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders")
    assert data(plain)["rows"] == 30
    body = {
        "jsonrpc": "2.0",
        "id": 3,
        "method": "tools/call",
        "params": {"name": "data_profile", "arguments": {"space_id": live.sid, "table": "orders"}},
    }
    bare = live.client.post("/api/v1/mcp", json=body, headers=live.auth()).json()["result"]
    assert "only available" in failure(bare)


def test_bad_arguments_are_refused_and_audited(live: Env) -> None:
    sales, _ = codes(live)
    failure(call(live, "data_profile", space_id=live.sid, dataset=sales, table="nope"))
    failure(call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders", sample=21))
    with live.factory() as session:
        audits = list(
            session.scalars(
                select(AuditLog).where(
                    AuditLog.action == "data.profile", AuditLog.resource.like(f"{sales}.%")
                )
            )
        )
    assert sorted(a.resource for a in audits) == [f"{sales}.nope", f"{sales}.orders"]
    assert all(a.detail["outcome"] == "denied" and a.detail["reason"] for a in audits)
    assert not ProfileCube.contexts


def test_profile_artifact_is_no_model_and_the_cube_callback_rechecks_preview(
    live: Env, monkeypatch
) -> None:
    sales, _ = codes(live)
    monkeypatch.setattr(profiling, "_drop", lambda _session, _artifact: None)
    data(call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders"))
    artifact_id = ProfileCube.contexts[0]["artifact"]

    with live.factory.begin() as session:
        added = [u for u in ("owner", "writer", "reader") if session.get(AppUser, u) is None]
        session.add_all(AppUser(id=u, tenant_id=live.tenant, code=u, role="viewer") for u in added)
    try:
        _recheck(live, artifact_id)
    finally:
        with live.factory.begin() as session:
            for u in added:
                session.delete(session.get(AppUser, u))
    published = live.client.get("/api/v1/semantic-models/published", headers=live.auth()).json()
    assert not any(str(m.get("id", "")).startswith("profile__") for m in published)


def _recheck(live: Env, artifact_id: str) -> None:  # noqa: D103
    with live.factory() as session:
        stored = session.get(CubeModelArtifact, artifact_id)
        model_id = stored.definition["semantic_model"]
        assert model_id.startswith("profile__")
        assert stored.definition["preview"]["profile"]["kind"] == "dataset"

        assert session.get(SemanticModel, model_id) is None
        key = {"artifact_id": artifact_id, "model_key": stored.model_key}
        assert row_policy.decide(
            session, tenant=live.tenant, actor="owner", actor_type="user", **key
        ).none
        for stranger in ("writer", "reader"):
            with pytest.raises(ForbiddenError):
                row_policy.decide(
                    session, tenant=live.tenant, actor=stranger, actor_type="user", **key
                )


def test_sensitive_values_are_recognised_without_a_telling_column_name() -> None:
    column = DatasetColumn(column="contact", type="string")
    assert not profiling.sensitive_name(column)
    assert profiling.sensitive_values(["13812345678", "13912345678", None])
    assert profiling.sensitive_values(["a@example.com", "x@example.org"])
    assert profiling.sensitive_values(["11010119900307803X"])
    assert not profiling.sensitive_values(["上海一园", "苏州二园", "13812345678"])
    assert profiling.sensitive_name(
        DatasetColumn(column="x", type="string", description="身份证号")
    )


def test_warehouse_recheck_takes_the_space_of_an_undeployed_preview(live: Env, monkeypatch) -> None:

    from apps.api.routers import cube as cube_router
    from modules.cube_gateway import registry

    seen: list[str | None] = []
    monkeypatch.setattr(
        cube_router.space_connections,
        "require_live_grant",
        lambda _s, **kw: seen.append(kw["space_id"]),
    )
    binding = {"registration_id": "r1", "schema_name": "db", "table": "t"}
    artifact = registry.Artifact(
        "a" * 64,
        "r",
        "s",
        "v",
        {
            "semantic_model": "profile__x",
            "bindings": {"t": binding},
            "preview": {"space_id": live.sid},
        },
        {},
        "b" * 64,
    )
    with live.factory() as session:
        cube_router._require_warehouse_grants(session, live.tenant, artifact)
    assert seen == [live.sid]


def test_min_max_of_unique_sensitive_values_stay_masked_without_samples(
    live: Env, monkeypatch
) -> None:

    monkeypatch.setattr(profiling, "sensitive_name", lambda _c: False)
    sales, _ = codes(live)
    out = data(
        call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders", sample=0)
    )
    mobile = {c["column"]: c for c in out["columns"]}["mobile"]
    assert mobile["min"] == profiling.MASK and mobile["max"] == profiling.MASK


def test_key_check_on_an_empty_table_says_it_cannot_tell(live: Env, monkeypatch) -> None:

    monkeypatch.setattr(sys.modules[__name__], "ROWS", [])
    sales, _ = codes(live)
    out = data(
        call(
            live, "data_key_check", space_id=live.sid, dataset=sales, table="orders", columns=["id"]
        )
    )
    assert out["rows"] == 0
    assert out["usable_as_key"] is None and out["unique"] is None
    assert "empty" in out["note"]


def test_profile_without_columns_says_which_columns_were_left_out(live: Env, monkeypatch) -> None:

    monkeypatch.setattr(profiling, "MAX_COLUMNS", 2)
    sales, _ = codes(live)
    out = data(call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders"))
    assert [c["column"] for c in out["columns"]] == ["id", "name"]
    assert out["omitted_columns"] == {"count": 2, "names": ["mobile", "code"]}
    assert len(ProfileCube.columns) <= 2

    refused = failure(
        call(
            live,
            "data_profile",
            space_id=live.sid,
            dataset=sales,
            table="orders",
            columns=["name", "code"],
        )
    )
    assert "id" in refused

    monkeypatch.setattr(profiling, "MAX_COLUMNS", 3)
    original = profiling._dataset_target

    def key_last(*args, **kwargs):
        found = original(*args, **kwargs)
        found.columns = found.columns[1:] + found.columns[:1]
        return found

    monkeypatch.setattr(profiling, "_dataset_target", key_last)
    out = data(call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders"))
    assert len(ProfileCube.columns) <= 3 and "id" in ProfileCube.columns
    assert out["omitted_columns"]["count"] == 4 - len(out["columns"])


def test_key_check_audit_names_the_masked_columns(live: Env) -> None:
    sales, _ = codes(live)
    data(
        call(
            live,
            "data_key_check",
            space_id=live.sid,
            dataset=sales,
            table="orders",
            columns=["mobile", "name"],
        )
    )
    [audit] = _audits(live, "data.profile_key")
    assert audit.detail["masked"] == ["mobile"]


def test_profile_artifact_is_removed_after_use_and_stale_ones_are_swept(live: Env) -> None:
    sales, _ = codes(live)
    data(call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders"))
    data(call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders"))
    used = {c["artifact"] for c in ProfileCube.contexts}
    assert len(used) == 2
    with live.factory() as session:
        assert not session.scalars(
            select(CubeModelArtifact.id).where(CubeModelArtifact.id.in_(used))
        ).all()

    old = datetime.now(timezone.utc) - timedelta(hours=2)
    rows = {
        "p_old": ({"semantic_model": "profile__x", "preview": {"profile": {}}}, old),
        "p_new": ({"semantic_model": "profile__x", "preview": {"profile": {}}}, None),
        "m_old": ({"semantic_model": "finance"}, old),
    }
    ids = {k: f"test_{k}_{live.tenant}"[:64] for k in rows}
    with live.factory.begin() as session:
        for key, (definition, created) in rows.items():
            session.add(
                CubeModelArtifact(
                    id=ids[key],
                    model_key="k",
                    semantic_revision="r",
                    source_id="s",
                    version_id="v",
                    definition=definition,
                    model={},
                    **({"created_at": created} if created else {}),
                )
            )
    try:
        with live.factory.begin() as session:
            assert profiling.purge_stale(session) >= 1
        with live.factory() as session:
            left = set(
                session.scalars(
                    select(CubeModelArtifact.id).where(CubeModelArtifact.id.in_(ids.values()))
                )
            )
        assert left == {ids["p_new"], ids["m_old"]}
    finally:
        with live.factory.begin() as session:
            session.execute(delete(CubeModelArtifact).where(CubeModelArtifact.id.in_(ids.values())))


def test_personal_access_tokens_are_refused_even_with_the_assistant_headers(live: Env) -> None:

    sales, _ = codes(live)
    with live.factory.begin() as session:
        added = session.get(AppUser, "owner") is None
        if added:
            session.add(AppUser(id="owner", tenant_id=live.tenant, code="owner", role="viewer"))
            session.flush()
        token, out = users.create_token(
            session, session.get(AppUser, "owner"), UserTokenCreate(name="profile-test")
        )
    try:
        for name, extra in (("data_profile", {}), ("data_key_check", {"columns": ["id"]})):
            response = live.client.post(
                "/api/v1/mcp",
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {
                        "name": name,
                        "arguments": {"dataset": sales, "table": "orders", **extra},
                    },
                },
                headers={
                    "Authorization": f"Bearer {token}",
                    "X-Shuzi-Via": "assistant",
                    "X-Shuzi-Space": live.sid,
                },
            )
            assert response.status_code == 200, response.text
            assert "only available" in failure(response.json()["result"])
        assert not ProfileCube.contexts
        for action in ("data.profile", "data.profile_key"):
            [audit] = _audits(live, action)
            assert audit.detail["outcome"] == "denied" and audit.detail["reason"] == "pat"
    finally:
        with live.factory.begin() as session:
            session.execute(delete(UserToken).where(UserToken.id == out.id))
            if added:
                session.delete(session.get(AppUser, "owner"))


def _live_collection(live: Env) -> tuple[str, int]:
    sales, _ = codes(live)
    with live.factory() as session:
        row = session.scalar(
            select(DatasetCollection).where(
                DatasetCollection.space_id == live.sid, DatasetCollection.id == sales
            )
        )
        assert row is not None and row.published_revision is not None
        return row.id, row.published_revision


def test_missing_table_lists_available_tables_without_misleading_republish_hint(live: Env) -> None:
    sales, _ = codes(live)
    msg = failure(
        call(live, "data_profile", space_id=live.sid, dataset=sales, table="sql_table_pa")
    )
    assert "没有表" in msg and "sql_table_pa" in msg
    assert "orders（订单）" in msg
    assert "发布新修订" not in msg

    denied_msg = failure(
        call(live, "data_profile", user="writer", space_id=live.sid, dataset=sales, table="nope")
    )
    assert "orders（订单）" not in denied_msg

    cid, rev = _live_collection(live)
    with live.factory() as session, pytest.raises(NotFoundError) as exc_info:
        collection_revisions.revision_entry(session, cid, rev, "sql_table_pa", reachable={live.sid})
    assert exc_info.value.http_status == 404
    assert exc_info.value.code == ErrorCode.DATASET_NOT_FOUND
    assert "没有表 sql_table_pa" in exc_info.value.message
    assert "orders（订单）" in exc_info.value.message

    many = [
        DatasetTableEntry(
            id=f"t_{i:02d}",
            name=f"表{i:02d}",
            source=SqlSource(sql="select 1 as id"),
        )
        for i in range(1, 23)
    ]
    summary = collection_revisions.available_tables_summary(many)
    assert "t_01（表01）" in summary and "t_20（表20）" in summary
    assert "t_21" not in summary and "等 22 张" in summary


def test_unavailable_table_reports_unavailable_reason(live: Env) -> None:
    sales, _ = codes(live)
    cid, rev = _live_collection(live)
    with live.factory.begin() as session:
        stored = session.get(CollectionRevision, (cid, rev))
        assert stored is not None
        broken = dict(stored.definition["tables"][0]) | {
            "id": "broken_tbl",
            "name": "异常表",
            "availability": "unavailable",
            "unavailable_reason": "上游表字段缺失",
        }
        stored.definition = {**stored.definition, "tables": [*stored.definition["tables"], broken]}
    msg = failure(call(live, "data_profile", space_id=live.sid, dataset=sales, table="broken_tbl"))
    assert "不可用" in msg and "上游表字段缺失" in msg and "发布新修订" in msg
    with live.factory() as session, pytest.raises(ConflictError) as exc_info:
        collection_revisions.revision_entry(session, cid, rev, "broken_tbl", reachable={live.sid})
    assert "上游表字段缺失" in exc_info.value.message

    missing = failure(call(live, "data_profile", space_id=live.sid, dataset=sales, table="ghost"))
    assert "orders（订单）" in missing and "broken_tbl" not in missing


def test_profile_matches_unique_display_name_and_rejects_ambiguous_name(live: Env) -> None:
    sales, _ = codes(live)

    out = data(call(live, "data_profile", space_id=live.sid, dataset=sales, table="订单"))
    assert out["rows"] == 30 and out["table"] == f"{sales}.orders"
    [audit] = [a for a in _audits(live, "data.profile") if "outcome" not in a.detail]
    assert audit.detail["table"] == "orders"

    cid, rev = _live_collection(live)
    with live.factory.begin() as session:
        stored = session.get(CollectionRevision, (cid, rev))
        assert stored is not None
        first = dict(stored.definition["tables"][0]) | {"name": "Orders"}
        second = dict(stored.definition["tables"][0]) | {"id": "orders_alt", "name": "orders"}
        stored.definition = {**stored.definition, "tables": [first, second]}
    ambiguous = failure(
        call(live, "data_profile", space_id=live.sid, dataset=sales, table="ORDERS")
    )
    assert "多张" in ambiguous and "改用表编号" in ambiguous
    assert "orders（Orders）" in ambiguous and "orders_alt（orders）" in ambiguous

    exact = data(call(live, "data_profile", space_id=live.sid, dataset=sales, table="orders"))
    assert exact["rows"] == 30 and exact["table"] == f"{sales}.orders"


def test_model_binding_missing_table_lists_available_tables(live: Env) -> None:
    sales, finance = codes(live)
    cid, rev = _live_collection(live)

    with live.factory() as session:
        session.info["reachable_space_ids"] = {live.sid}
        checked = models.check_model(
            session,
            SemanticModelCheckRequest(
                space_id=live.sid,
                native=MODEL["native"],
                bindings={
                    "orders": CubeBinding(
                        collection_id=cid, definition_revision=rev, table_id="sql_table_pa"
                    )
                },
            ),
        )
    binding_issues = [i for i in checked.issues if i.code == "binding_unavailable"]
    assert binding_issues
    assert "没有表 sql_table_pa" in binding_issues[0].message
    assert "orders（订单）" in binding_issues[0].message
    assert "发布新修订" not in binding_issues[0].message

    resp = live.client.post(
        "/api/v1/semantic-models/check",
        headers=live.auth(),
        json={
            "space_id": live.sid,
            "native": MODEL["native"],
            "bindings": {
                "orders": {
                    "collection_id": cid,
                    "definition_revision": rev,
                    "table_id": "sql_table_pa",
                }
            },
        },
    )
    assert resp.status_code == 200, resp.text
    http_issues = [i for i in resp.json()["issues"] if i["code"] == "binding_unavailable"]
    assert http_issues
    assert "没有表 sql_table_pa" in http_issues[0]["message"]
    assert "orders（订单）" in http_issues[0]["message"]

    bad_model = MODEL | {
        "id": finance,
        "bindings": {
            "orders": {
                "collection_id": sales,
                "definition_revision": 1,
                "table_id": "sql_table_pa",
            }
        },
    }
    validated = data(
        call(
            live,
            "code_validate",
            space_id=live.sid,
            kind="model",
            code=finance,
            definition=bad_model,
        )
    )
    assert validated["ok"] is False
    assert any(
        "没有表 sql_table_pa" in err and "orders（订单）" in err for err in validated["errors"]
    )


def _direct_entry(**over: Any) -> DatasetTableEntry:
    return DatasetTableEntry.model_validate(
        {
            "id": "orders",
            "name": "订单",
            "source": {
                "kind": "sql",
                "sql": "select id, amount from dw.orders",
                "query_context": {"connection_id": "c1", "schema_name": "dw"},
            },
            "columns": [
                {"column": "id", "type": "integer"},
                {"column": "amount", "type": "string"},
            ],
            "storage_mode": "query_ref",
            **over,
        }
    )


def test_profile_of_a_direct_table_without_grain_takes_the_first_column(monkeypatch) -> None:

    from types import SimpleNamespace

    from modules.codebase import mcp_tools

    row = SimpleNamespace(id="dc1", space_id="s1", published_revision=3)
    monkeypatch.setattr(mcp_tools, "_instance", lambda *_a: row)
    monkeypatch.setattr(profiling.collection_execution, "require_dataset_action", lambda *_a: None)
    monkeypatch.setattr(profiling, "reachable_ids", lambda *_a: {"s1"})
    monkeypatch.setattr(profiling, "revision_entry", lambda *_a, **_k: _direct_entry())
    seen: list[list[str]] = []

    def direct(_session: Any, entry: DatasetTableEntry, space_id: str) -> CubeBinding:
        seen.append(list(entry.grain))
        return CubeBinding(
            registration_id="r1", sql="select 1", primary_key=entry.grain, columns=entry.columns
        )

    monkeypatch.setattr(models, "_direct_binding", direct)
    found = profiling._dataset_target(None, None, "s1", "ds", "orders")  # type: ignore[arg-type]
    assert seen == [["id"]]
    assert found.key == ["id"] and found.binding.registration_id == "r1"


def test_formal_model_binding_of_a_direct_table_still_needs_grain(monkeypatch) -> None:

    from types import SimpleNamespace

    from contracts.errors import InvalidQueryError

    record = SimpleNamespace(id="c1", name="数仓", enabled=True, direct_query=True, kind="mysql")
    session = SimpleNamespace(get=lambda *_a: record)
    monkeypatch.setattr(models.warehouse, "require_direct_kind", lambda _k: None)
    monkeypatch.setattr(models, "_registration", lambda *_a: "r1")
    with pytest.raises(InvalidQueryError, match="没有选结果唯一键"):
        models._direct_binding(session, _direct_entry(), "s1")  # type: ignore[arg-type]


@pytest.mark.parametrize("key", [["id"], []], ids=["顶上的第一列当主键", "数仓表不给主键"])
def test_row_count_is_count_1_not_count_of_the_stand_in_primary_key(key: list[str]) -> None:

    columns = [
        DatasetColumn(column="id", type="integer"),
        DatasetColumn(column="b", type="integer"),
    ]
    native = profiling._native(columns, key or [columns[0].column])
    measures = {m["name"]: m for m in native["cubes"][0]["measures"]}
    assert measures["rows"] == {"name": "rows", "type": "count", "sql": "1"}
    assert [d["primary_key"] for d in native["cubes"][0]["dimensions"]] == [True, False]
