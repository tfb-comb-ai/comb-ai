from __future__ import annotations

import uuid
from pathlib import Path

import pytest
from sqlalchemy import delete, text

from db.models import DataVersion, TableAsset, Workflow, WorkflowRun
from modules.data_platform import merge
from tests.test_code_apply_deploy import current, deployed, main_head
from tests.test_code_apply_model import (
    env,  # noqa: F401  pytest
    live_ready,
    record_of,
)
from tests.test_code_deploy import _flow, run
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration

SCRIPT = {"name": "清洗", "code": "def handle(rows):\n    return rows\n"}


def item(e: Env, kind: str, code: str, definition: dict | None, op: str = "save") -> dict:
    found = e.call("GET", f"/resources/{kind}/{code}")
    base = found.json()["files"] if found.status_code == 200 else {}
    out = {"kind": kind, "code": code, "op": op, "base": base}
    if definition is not None:
        out["definition"] = definition
    if found.status_code != 200:
        out["directory"] = code
    return out


def check(e: Env, it: dict, user: str = "owner", *, admin: bool = False):
    return e.call("POST", "/apply/check", user, admin=admin, json={"items": [it]})


def go_live(e: Env, it: dict, user: str = "owner", *, admin: bool = False) -> dict:

    checked = check(e, it, user, admin=admin)
    assert checked.status_code == 200, checked.text
    assert checked.json()["blockers"] == [], checked.json()
    queued = e.call(
        "POST",
        "/apply",
        user,
        admin=admin,
        json={
            "idempotency_key": str(uuid.uuid4()),
            "items": [it],
            "check_id": checked.json()["check_id"],
        },
    )
    assert queued.status_code in (200, 202), queued.text
    record = queued.json()
    assert record["state"] == "queued" and record["deployment_id"], record
    done = run(e, record["deployment_id"])
    assert done.status == "succeeded", done.error
    after = record_of(e, record["id"])
    assert after["state"] == "applied", after["error"]
    return after


def flow_code(e: Env) -> str:
    return "daily_" + e.sid.replace("-", "")[:8]


def test_a_workflow_and_its_script_go_live_through_apply(env: Env) -> None:  # noqa: F811

    live_ready(env)
    go_live(env, item(env, "script", "clean", SCRIPT), admin=True)
    code = flow_code(env)
    before = main_head(env)
    record = go_live(env, item(env, "workflow", code, _flow(env)), admin=True)
    assert record["candidate_commit"] == main_head(env) == deployed(env) != before
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        flow = session.get(Workflow, code)
        assert flow is not None and flow.code_managed and flow.schedule == "0 2 * * *"


def test_changing_a_workflow_needs_a_platform_admin_and_can_be_handed_to_one(
    env: Env,  # noqa: F811
) -> None:

    live_ready(env)
    go_live(env, item(env, "script", "clean", SCRIPT), admin=True)
    code = flow_code(env)
    it = item(env, "workflow", code, _flow(env))
    blocked = check(env, it).json()
    assert [b["kind"] for b in blocked["blockers"]] == ["needs_admin"], blocked
    assert "平台管理员" in blocked["blockers"][0]["message"]
    refused = env.call(
        "POST",
        "/apply",
        json={"idempotency_key": "x", "items": [it], "check_id": blocked["check_id"]},
    )
    assert refused.status_code == 409 and refused.json()["error"]["code"] == "APPLY_BLOCKED"
    handed = env.call(
        "POST",
        "/apply/request",
        json={"idempotency_key": "ask", "items": [it], "check_id": blocked["check_id"]},
    )
    assert handed.status_code in (200, 201), handed.text
    assert handed.json()["state"] == "pending_review"
    go_live(env, it, admin=True)

    script = item(env, "script", "clean", SCRIPT | {"code": "def handle(rows):\n    return []\n"})
    used = check(env, script).json()
    assert used["using"] == 1
    assert [b["kind"] for b in used["blockers"]] == ["needs_admin"], used
    assert code in used["blockers"][0]["message"]


def test_a_workflow_pointing_at_a_missing_script_is_stopped_up_front(env: Env) -> None:  # noqa: F811
    live_ready(env)
    it = item(env, "workflow", flow_code(env), _flow(env, script="nowhere"))
    blocked = check(env, it, admin=True).json()
    assert [b["kind"] for b in blocked["blockers"]] == ["invalid"], blocked
    assert "nowhere" in blocked["blockers"][0]["message"]


def test_deleting_a_script_a_workflow_uses_is_stopped_up_front(env: Env) -> None:  # noqa: F811
    live_ready(env)
    go_live(env, item(env, "script", "clean", SCRIPT), admin=True)
    go_live(env, item(env, "workflow", flow_code(env), _flow(env)), admin=True)
    gone = item(env, "script", "clean", None, op="delete")
    blocked = check(env, gone, admin=True).json()
    assert "invalid" in [b["kind"] for b in blocked["blockers"]], blocked


def test_a_table_asset_goes_live_through_apply_without_a_platform_admin(
    env: Env,  # noqa: F811
) -> None:
    live_ready(env)
    code = "raw_" + env.sid.replace("-", "")[:8]
    spec = {
        "id": code,
        "name": "原始订单",
        "table": code,
        "primary_key": ["id"],
        "columns": [{"column": "id", "type": "string", "nullable": False}],
    }
    go_live(env, item(env, "table", code, spec))
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(TableAsset, code)
        assert row is not None and row.code_managed and row.name == "原始订单"
        session.delete(row)


def test_a_workflow_can_be_stashed_and_test_run_from_the_stash(env: Env) -> None:  # noqa: F811

    live_ready(env)
    go_live(env, item(env, "script", "clean", SCRIPT), admin=True)
    code = flow_code(env)
    stashed = _flow(env) | {"name": "暂存里的"}
    put = env.call(
        "PUT",
        f"/stash/workflow/{code}",
        admin=True,
        json={"definition": stashed, "base": {}, "expected_revision": None},
    )
    assert put.status_code == 200, put.text
    queued = env.call("POST", f"/changes/stash/workflows/{code}/runs", admin=True, json={})
    assert queued.status_code == 202, queued.text
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(WorkflowRun, queued.json()["id"])
        assert row.request["change_id"] == "stash" and row.request["space_id"] == env.sid
        node = row.request["spec"]["nodes"][1]
        assert node["config"]["source"] == SCRIPT["code"]
        row.status = "cancelled"

    refused = env.call("POST", f"/changes/stash/workflows/{code}/runs", json={})
    assert refused.status_code == 403
    assert current(env, "clean", "script")["code"] == "clean"


def test_dropping_the_key_of_a_table_a_workflow_lands_into_incrementally_is_stopped(
    env: Env,  # noqa: F811
) -> None:

    live_ready(env)
    code = "inc_" + env.sid.replace("-", "")[:8]
    spec = {
        "id": code,
        "name": "增量表",
        "table": code,
        "primary_key": ["id"],
        "columns": [{"column": "id", "type": "string", "nullable": False}],
    }
    go_live(env, item(env, "table", code, spec))
    flow = {
        "name": "增量落地",
        "spec": {
            "nodes": [
                {"id": "s", "kind": "start", "label": "开始"},
                {
                    "id": "l",
                    "kind": "land",
                    "label": "写入",
                    "config": {"dataset_id": code, "mode": "incremental"},
                },
                {"id": "e", "kind": "end", "label": "结束"},
            ],
            "edges": [{"source": "s", "target": "l"}, {"source": "l", "target": "e"}],
        },
    }
    go_live(env, item(env, "workflow", flow_code(env), flow), admin=True)
    try:
        keyless = item(env, "table", code, spec | {"primary_key": []})
        blocked = check(env, keyless, admin=True).json()
        assert [b["kind"] for b in blocked["blockers"]] == ["invalid"], blocked
        expected = (
            f"落地节点「写入」按增量写入表 {code}，但这张表没有主键：给表设主键，"
            "或把写入方式改成整表覆盖"
        )
        assert expected in [i["message"] for i in blocked["blockers"][0]["issues"]], blocked
    finally:
        with env.factory.begin() as session:
            session.info["tenant_id"] = env.tenant
            for model, key in ((Workflow, flow_code(env)), (TableAsset, code)):
                row = session.get(model, key)
                if row is not None:
                    session.delete(row)


def _keyed_table(e: Env, prefix: str, key: list[str]) -> tuple[str, dict]:
    code = prefix + e.sid.replace("-", "")[:8]
    spec = {
        "id": code,
        "name": "补主键",
        "table": code,
        "primary_key": key,
        "columns": [
            {"column": "name", "type": "string", "nullable": False},
            {"column": "qty", "type": "integer"},
        ],
    }
    go_live(e, item(e, "table", code, spec))
    return code, spec


def _land(e: Env, code: str, rows: dict) -> None:

    import pyarrow as pa
    import pyarrow.parquet as pq

    from core.settings import get_settings
    from modules.data_platform import versioning
    from modules.data_platform.storage import VersionLayout

    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        layout = VersionLayout(Path(get_settings().data_root), code, "v20261130T000000000")
        versioning.begin_version(session, source_id=code, layout=layout)
        layout.ensure_directory()
        pq.write_table(pa.table(rows), layout.table_path(code))
        versioning.publish_version(
            session,
            source_id=code,
            version_id=layout.version_id,
            row_counts={code: len(next(iter(rows.values())))},
        )


def _drop(e: Env, code: str) -> None:
    import shutil

    from core.settings import get_settings

    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        session.execute(delete(DataVersion).where(DataVersion.source_id == code))
        row = session.get(TableAsset, code)
        if row is not None:
            session.delete(row)

    shutil.rmtree(Path(get_settings().data_root) / code, ignore_errors=True)


def _version_file(code: str) -> Path:
    from core.settings import get_settings
    from modules.data_platform.storage import VersionLayout

    return VersionLayout(Path(get_settings().data_root), code, "v20261130T000000000").table_path(
        code
    )


def _key_blockers(blocked: dict) -> list[dict]:
    return [b for b in blocked["blockers"] if b["message"] == "现有数据不满足新主键"]


def test_补主键_现有数据有重复_应用被拦(env: Env) -> None:  # noqa: F811
    live_ready(env)
    code, spec = _keyed_table(env, "addk_", [])
    try:
        _land(env, code, {"name": ["a", "a", "a", "b"], "qty": [1, 2, 3, 4]})
        blocked = check(env, item(env, "table", code, spec | {"primary_key": ["name"]})).json()
        found = _key_blockers(blocked)
        assert [b["kind"] for b in found] == ["invalid"], blocked
        assert [i["message"] for i in found[0]["issues"]] == [
            "现在这一版数据里，主键列（name）有 2 行重复：先整表覆盖一份干净的数据，再设主键"
        ]
    finally:
        _drop(env, code)


def test_补主键_现有数据干净_放行(env: Env) -> None:  # noqa: F811
    live_ready(env)
    code, spec = _keyed_table(env, "addok_", [])
    try:
        _land(env, code, {"name": ["a", "b"], "qty": [1, 2]})
        passed = check(env, item(env, "table", code, spec | {"primary_key": ["name"]})).json()
        assert passed["blockers"] == [], passed
    finally:
        _drop(env, code)


def test_换主键_新主键列为空也拦(env: Env) -> None:  # noqa: F811
    live_ready(env)
    code, spec = _keyed_table(env, "swk_", ["name"])
    try:
        _land(env, code, {"name": ["a", "b", "c"], "qty": [1, None, 1]})
        it = item(env, "table", code, spec | {"primary_key": ["qty"]})
        it["definition"]["columns"][1]["nullable"] = False
        blocked = check(env, it).json()
        assert [i["message"] for b in _key_blockers(blocked) for i in b["issues"]] == [
            "现在这一版数据里，主键列（qty）有 1 行为空、1 行重复：先整表覆盖一份干净的数据，再设主键"
        ], blocked
    finally:
        _drop(env, code)


def test_去掉主键_不读数据_放行(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    live_ready(env)
    code, spec = _keyed_table(env, "dropk_", ["name"])
    try:
        _land(env, code, {"name": ["a", "b"], "qty": [1, 1]})
        monkeypatch.setattr(merge, "key_problems", _must_not_read)
        passed = check(env, item(env, "table", code, spec | {"primary_key": []})).json()
        assert passed["blockers"] == [], passed
    finally:
        _drop(env, code)


def test_主键没变_不读数据(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    live_ready(env)
    code, spec = _keyed_table(env, "samek_", ["name"])
    try:
        _land(env, code, {"name": ["a", "b"], "qty": [1, 1]})
        monkeypatch.setattr(merge, "key_problems", _must_not_read)
        passed = check(env, item(env, "table", code, spec | {"name": "改个显示名"})).json()
        assert passed["blockers"] == [], passed
    finally:
        _drop(env, code)


def test_还没有数据的表补主键_放行(env: Env) -> None:  # noqa: F811
    live_ready(env)
    code, spec = _keyed_table(env, "emptyk_", [])
    try:
        passed = check(env, item(env, "table", code, spec | {"primary_key": ["name"]})).json()
        assert passed["blockers"] == [], passed
    finally:
        _drop(env, code)


def test_查看非生产环境时_补主键照样核对生产数据(
    env: Env,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    from modules.codebase import deploy

    live_ready(env)
    code, spec = _keyed_table(env, "envk_", [])
    try:
        _land(env, code, {"name": ["a", "a", "b"], "qty": [1, 2, 3]})

        monkeypatch.setattr(deploy, "viewing_scope", lambda *_args: ("test-env", (code,)))
        it = item(env, "table", code, spec | {"primary_key": ["name"]})
        response = env.client.post(
            f"/api/v1/spaces/{env.sid}/code/apply/check",
            headers=env.auth() | {"X-Shuzi-Environment": "test-env"},
            json={"items": [it]},
        )
        assert response.status_code == 200, response.text
        found = _key_blockers(response.json())
        assert [i["message"] for b in found for i in b["issues"]] == [
            "现在这一版数据里，主键列（name）有 1 行重复：先整表覆盖一份干净的数据，再设主键"
        ], response.json()
    finally:
        _drop(env, code)


UNREADABLE = "读不到这张表现在的数据，没法核对新主键：先确认数据版本完好，或整表覆盖一次再设主键"


def test_有数据版本但文件不在_补主键被拦(env: Env) -> None:  # noqa: F811

    live_ready(env)
    code, spec = _keyed_table(env, "gonek_", [])
    try:
        _land(env, code, {"name": ["a", "a"], "qty": [1, 2]})
        _version_file(code).unlink()
        blocked = check(env, item(env, "table", code, spec | {"primary_key": ["name"]})).json()
        found = _key_blockers(blocked)
        assert [i["message"] for b in found for i in b["issues"]] == [UNREADABLE], blocked
    finally:
        _drop(env, code)


def test_有数据版本但文件读不了_补主键被拦(env: Env) -> None:  # noqa: F811
    live_ready(env)
    code, spec = _keyed_table(env, "badk_", [])
    try:
        _land(env, code, {"name": ["a", "b"], "qty": [1, 2]})
        _version_file(code).write_bytes(b"not a parquet file")
        blocked = check(env, item(env, "table", code, spec | {"primary_key": ["name"]})).json()
        found = _key_blockers(blocked)
        assert [i["message"] for b in found for i in b["issues"]] == [UNREADABLE], blocked
    finally:
        _drop(env, code)


def _merged_deployment(e: Env, code: str, spec: dict):

    from sqlalchemy import select

    from db.code_models import CodeDeployment, CodeEnvironment, CodeRepo
    from tests.test_code_deploy import ship

    ship(e, [("table", code, spec, {})])
    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        deployment_id = session.scalar(
            select(CodeDeployment.id)
            .join(CodeEnvironment, CodeEnvironment.id == CodeDeployment.environment_id)
            .join(CodeRepo, CodeRepo.id == CodeEnvironment.repo_id)
            .where(CodeRepo.space_id == e.sid, CodeDeployment.status.in_(("queued", "running")))
        )
    assert deployment_id is not None, "合并后应当排出一单部署"
    return run(e, deployment_id)


def _live_key(e: Env, code: str) -> list[str]:
    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        row = session.get(TableAsset, code)
        assert row is not None
        return list(row.primary_key or [])


def test_不经应用直接部署_给有重复数据的表补主键_部署失败(env: Env) -> None:  # noqa: F811
    live_ready(env)
    code, spec = _keyed_table(env, "depk_", [])
    try:
        _land(env, code, {"name": ["a", "a", "b"], "qty": [1, 2, 3]})
        done = _merged_deployment(env, code, spec | {"primary_key": ["name"]})
        assert done.status == "failed", done.state
        assert (
            "现在这一版数据里，主键列（name）有 1 行重复：先整表覆盖一份干净的数据，再设主键"
            in done.error
        ), done.error
        assert _live_key(env, code) == []
    finally:
        _drop(env, code)


def test_不经应用直接部署_数据干净时补主键成功(env: Env) -> None:  # noqa: F811
    live_ready(env)
    code, spec = _keyed_table(env, "depok_", [])
    try:
        _land(env, code, {"name": ["a", "b"], "qty": [1, 2]})
        done = _merged_deployment(env, code, spec | {"primary_key": ["name"]})
        assert done.status == "succeeded", done.error
        assert _live_key(env, code) == ["name"]
    finally:
        _drop(env, code)


def _must_not_read(*_args: object) -> tuple[int, int]:
    raise AssertionError("主键没加 / 没换，不该读数据")


def test_编码被别的空间占用_应用前检查不拦(env: Env) -> None:  # noqa: F811

    from modules.codebase import instances

    live_ready(env)
    taken = "shared_" + env.sid.replace("-", "")[:8]
    free = "free_" + env.sid.replace("-", "")[:8]
    other = str(uuid.uuid4())
    instance = instances.instance_id(env.tenant, "production", taken)
    spec = {
        "name": "共享",
        "primary_key": ["id"],
        "columns": [{"column": "id", "type": "string", "nullable": False}],
    }
    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                "VALUES (:id, :t, '别的空间', 'team', 'someone')"
            ),
            {"id": other, "t": env.tenant},
        )
        session.execute(
            TableAsset.__table__.insert().values(
                id=instance,
                tenant_id=env.tenant,
                space_id=other,
                name="别的空间的表",
                table_name=taken,
                primary_key=["id"],
                columns=spec["columns"],
                retention={},
                enabled=True,
            )
        )
    try:
        for code in (taken, free):
            passed = check(env, item(env, "table", code, spec | {"id": code, "table": code})).json()
            assert not [b for b in passed["blockers"] if "占用" in b["message"]], passed
    finally:
        with env.factory.begin() as session:
            session.execute(text("DELETE FROM table_asset WHERE id = :id"), {"id": instance})
            session.execute(text("DELETE FROM workspace WHERE id = :id"), {"id": other})
