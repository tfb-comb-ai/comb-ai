# ruff: noqa: F811  pytest


from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any

import pytest
from sqlalchemy import create_engine, delete

from contracts.errors import InvalidRequestError
from core.settings import get_settings
from db.authorization_models import ResourcePolicy
from db.code_models import CodeDeployment
from db.models import (
    AiTenantPolicy,
    CollectionJob,
    CollectionSnapshot,
    WorkflowNodeRun,
    WorkflowRun,
)
from modules.codebase import mcp_tools, resources
from modules.codebase.codecs import report_id
from tests.test_code_deploy import (  # noqa: F401  pytest
    _flow,
    chart,
    codes,
    dataset,
    default_env,
    drop,
    env,
    model,
    request,
    run,
    ship,
)
from tests.test_code_repository import Env
from tests.test_code_repository import env as repo_env  # noqa: F401
from tests.test_code_tenant_instances import _deploy, other  # noqa: F401

pytestmark = pytest.mark.integration
MCP = "/api/v1/mcp"
SAMPLE, VAR_VALUE, IP, WORKER, UA = (
    "SAMPLE-ROW-123",
    "VAR-VALUE-456",
    "203.0.113.77",
    "worker-secret-9",
    "UA-SECRET-1",
)


def call(
    target: Env,
    name: str,
    *,
    user: str = "owner",
    space: str | None = None,
    admin: bool = False,
    **arguments: Any,
) -> dict[str, Any]:

    headers = target.auth(user, admin=admin) | ({"X-Shuzi-Space": space} if space else {})
    body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": name, "arguments": arguments},
    }
    response = target.client.post(MCP, json=body, headers=headers)
    assert response.status_code == 200, response.text
    payload = response.json()
    assert "result" in payload, payload
    return payload["result"]


def see_data(target: Env, user: str, *actions: str) -> None:

    made = target.client.post(
        f"/api/v1/spaces/{target.sid}/roles",
        headers=target.auth(),
        json={"name": f"看数据-{user}", "actions": ["datasets.view", "workflows.view", *actions]},
    )
    assert made.status_code == 201, made.text
    saved = target.client.put(
        f"/api/v1/spaces/{target.sid}/members/{user}",
        headers=target.auth(),
        json={"actions": [], "role_ids": [made.json()["id"]]},
    )
    assert saved.status_code == 200, saved.text


def data(result: dict[str, Any]) -> dict[str, Any]:
    assert result.get("isError") is not True, result
    return json.loads(result["content"][0]["text"])


def failure(result: dict[str, Any]) -> str:
    assert result.get("isError") is True, result
    return result["content"][0]["text"]


def deployed(env: Env) -> tuple[str, str]:
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    return sales, finance


def test_code_get_returns_definition_and_references_of_a_deployed_dataset(env: Env) -> None:
    sales, finance = deployed(env)
    got = data(call(env, "code_get", space=env.sid, kind="dataset", code=sales))
    assert got["kind"] == "dataset" and got["code"] == sales
    assert [t["id"] for t in got["definition"]["tables"]] == ["orders"]
    assert "select 1 as id" in got["definition"]["tables"][0]["source"]["sql"]

    api = env.ok("GET", f"/resources/dataset/{sales}/references")
    assert got["used_by"] == api["used_by"] and got["uses"] == api["uses"]
    assert [r["code"] for r in got["used_by"]] == [finance]
    upstream = data(call(env, "code_get", space=env.sid, kind="model", code=finance))
    assert [r["code"] for r in upstream["uses"]] == [sales]

    listed = data(call(env, "code_list", space=env.sid))
    assert {(r["kind"], r["code"]) for r in listed["resources"]} >= {
        ("dataset", sales),
        ("model", finance),
    }
    assert listed["truncated"] is False

    assert listed["space"]["id"] == env.sid and listed["space"]["kind"] == "team"
    only = data(call(env, "code_list", space=env.sid, kind="model"))
    assert {r["kind"] for r in only["resources"]} == {"model"}


def _save_into_my_draft(
    target: Env, user: str, kind: str, code: str, definition: dict[str, Any]
) -> str:

    draft = target.ok("POST", "/draft", user)["id"]
    current = target.call("GET", f"/changes/{draft}/resources/{kind}/{code}", user)
    base = current.json()["files"] if current.status_code == 200 else {}
    saved = target.call(
        "PUT",
        f"/changes/{draft}/resources/{kind}/{code}",
        user,
        json={"definition": definition, "base": base},
    )
    assert saved.status_code == 200, saved.text
    return draft


def test_code_get_returns_base_and_says_it_read_the_live_version(env: Env) -> None:

    sales, _ = deployed(env)
    got = data(call(env, "code_get", space=env.sid, kind="dataset", code=sales))
    assert got["source"] == "live"
    assert got["base"] == env.ok("GET", f"/resources/dataset/{sales}")["files"]
    assert got["base"], "基线不能是空的：空基线在保存接口里等于“新建资源”"


def test_code_get_draft_alias_reads_my_draft_and_its_base(env: Env) -> None:
    sales, _ = deployed(env)
    live = data(call(env, "code_get", space=env.sid, kind="dataset", code=sales))
    edited = dataset(env, sql="select 2 as id, 'b' as name")
    _save_into_my_draft(env, "owner", "dataset", sales, edited)
    got = data(call(env, "code_get", space=env.sid, change="draft", kind="dataset", code=sales))
    assert got["source"] == "draft"
    assert "select 2 as id" in got["definition"]["tables"][0]["source"]["sql"]
    assert got["base"] != live["base"]

    mine = env.ok("GET", f"/changes/{_draft_id(env, 'owner')}/resources/dataset/{sales}")
    assert got["base"] == mine["files"]


def _draft_id(target: Env, user: str) -> str:
    return target.ok("GET", "/draft", user)["id"]


def test_code_get_draft_alias_without_a_draft_falls_back_to_live(env: Env) -> None:
    sales, _ = deployed(env)
    assert env.ok("GET", "/draft", "owner") is None
    got = data(call(env, "code_get", space=env.sid, change="draft", kind="dataset", code=sales))
    assert got["source"] == "live"
    assert "select 1 as id" in got["definition"]["tables"][0]["source"]["sql"]
    assert env.ok("GET", "/draft", "owner") is None, "只读：问一下不会替用户建出一份草稿"


def test_code_get_draft_alias_never_reads_someone_elses_draft(env: Env) -> None:
    sales, _ = deployed(env)
    _save_into_my_draft(env, "writer", "dataset", sales, dataset(env, sql="select 3 as id"))
    got = data(call(env, "code_get", space=env.sid, change="draft", kind="dataset", code=sales))
    assert got["source"] == "live"
    assert "select 3 as id" not in json.dumps(got, ensure_ascii=False)

    other = data(
        call(
            env,
            "code_get",
            user="writer",
            space=env.sid,
            change=_draft_id(env, "writer"),
            kind="dataset",
            code=sales,
        )
    )
    assert other["source"] == "change"


def test_asking_for_my_draft_never_creates_a_draft_or_a_change(env: Env) -> None:

    from sqlalchemy import func, select

    from db.code_models import CodeChange
    from modules.codebase import publishing
    from modules.governance.tokens import Principal

    def changes() -> int:
        with env.factory.begin() as session:
            session.info["tenant_id"] = env.tenant
            return session.scalar(
                select(func.count())
                .select_from(CodeChange)
                .where(CodeChange.tenant_id == env.tenant)
            )

    before = changes()
    for actor in ("owner", "writer", "outsider"):
        who = Principal(actor_type="user", actor_id=actor, role="viewer", tenant_id=env.tenant)
        with env.factory.begin() as session:
            session.info["tenant_id"] = env.tenant
            assert publishing.my_draft_id(session, who, env.sid) is None
    assert changes() == before


def test_code_list_draft_alias_lists_my_draft_including_a_resource_new_in_it(env: Env) -> None:
    sales, finance = deployed(env)
    fresh = f"extra_{sales[-8:]}"
    _save_into_my_draft(env, "owner", "dataset", fresh, dataset(env) | {"id": fresh})
    mine = data(call(env, "code_list", space=env.sid, change="draft"))
    assert (("dataset", fresh)) in {(r["kind"], r["code"]) for r in mine["resources"]}
    live = data(call(env, "code_list", space=env.sid))
    assert (("dataset", fresh)) not in {(r["kind"], r["code"]) for r in live["resources"]}


def _put_new(
    target: Env, change: str, kind: str, code: str, definition: dict[str, Any], user="owner"
):
    return target.call(
        "PUT",
        f"/changes/{change}/resources/{kind}/{code}",
        user,
        json={"definition": definition, "base": {}},
    )


def test_code_example_templates_pass_validation_and_really_save(env: Env) -> None:

    change = env.ok("POST", "/draft", "owner")["id"]
    dataset_example = data(call(env, "code_example", space=env.sid, kind="dataset"))
    model_example = data(call(env, "code_example", space=env.sid, kind="model"))
    for example in (dataset_example, model_example):
        assert example["definition"] and example["notes"] and example["code"]

        assert not {"id", "space_id", "row_policy"} & set(example["definition"])
    saved = _put_new(env, change, "dataset", dataset_example["code"], dataset_example["definition"])
    assert saved.status_code == 200, saved.text
    saved = _put_new(env, change, "model", model_example["code"], model_example["definition"])
    assert saved.status_code == 200, saved.text

    bound = model_example["definition"]["bindings"].values()
    assert {b["collection_id"] for b in bound} == {dataset_example["code"]}


def test_code_example_only_knows_models_and_datasets(env: Env) -> None:
    assert "model" in failure(call(env, "code_example", space=env.sid, kind="chart"))


def test_code_validate_accepts_what_the_templates_say(env: Env) -> None:
    example = data(call(env, "code_example", space=env.sid, kind="dataset"))
    ok = data(
        call(
            env,
            "code_validate",
            space=env.sid,
            kind="dataset",
            code=example["code"],
            definition=example["definition"],
        )
    )
    assert ok["ok"] is True and ok["errors"] == []


def _bad_dataset(example: dict[str, Any]) -> dict[str, Any]:
    definition = json.loads(json.dumps(example["definition"]))
    definition["tables"][0]["grain"] = ["no_such_column"]
    return definition


def test_code_validate_and_save_agree(env: Env) -> None:

    change = env.ok("POST", "/draft", "owner")["id"]
    dataset = data(call(env, "code_example", space=env.sid, kind="dataset"))
    model = data(call(env, "code_example", space=env.sid, kind="model"))
    bad_model = json.loads(json.dumps(model["definition"]))
    next(iter(bad_model["bindings"].values()))["collection_id"] = "no_such_dataset"
    rejected = [
        ("dataset", dataset["code"], _bad_dataset(dataset)),
        ("dataset", "a/b", dataset["definition"]),
    ]
    for kind, code, definition in rejected:
        verdict = data(
            call(env, "code_validate", space=env.sid, kind=kind, code=code, definition=definition)
        )
        assert verdict["ok"] is False and verdict["errors"], (kind, code)
        assert _put_new(env, change, kind, code, definition).status_code in (400, 404, 409, 422)

    verdict = data(
        call(
            env,
            "code_validate",
            space=env.sid,
            kind="model",
            code=model["code"],
            definition=bad_model,
        )
    )
    assert verdict["ok"] is False and verdict["errors"]
    saved = _put_new(env, change, "model", model["code"], bad_model)
    assert saved.status_code == 200
    errors = [i["message"] for i in saved.json()["issues"] if i["severity"] == "error"]
    assert errors and all(any(m in e for e in verdict["errors"]) for m in errors)

    good = data(
        call(
            env,
            "code_validate",
            space=env.sid,
            kind="dataset",
            code=dataset["code"],
            definition=dataset["definition"],
        )
    )
    assert good["ok"] is True and good["errors"] == []
    ok = _put_new(env, change, "dataset", dataset["code"], dataset["definition"])
    assert ok.status_code == 200
    assert not [i for i in ok.json()["issues"] if i["severity"] == "error"]


def test_code_validate_sees_resources_already_in_my_draft(env: Env) -> None:

    change = env.ok("POST", "/draft", "owner")["id"]
    dataset = data(call(env, "code_example", space=env.sid, kind="dataset"))
    model = data(call(env, "code_example", space=env.sid, kind="model"))
    args = dict(space=env.sid, kind="model", code=model["code"], definition=model["definition"])
    assert data(call(env, "code_validate", **args))["ok"] is False
    assert (
        _put_new(env, change, "dataset", dataset["code"], dataset["definition"]).status_code == 200
    )
    assert data(call(env, "code_validate", **args))["ok"] is True


def test_code_validate_ignores_an_empty_draft_that_started_before_the_dataset_went_live(
    env: Env,
) -> None:

    env.ok("POST", "/draft", "owner")
    deployed(env)
    definition = json.loads(json.dumps(model(env)))
    definition["id"] = code = "assistant_new_m"
    verdict = data(
        call(env, "code_validate", space=env.sid, kind="model", code=code, definition=definition)
    )
    assert verdict["ok"] is True, verdict


def _ship_later_dataset(target: Env) -> dict[str, Any]:

    later = codes(target)[0] + "_later"
    ship(target, [("dataset", later, dataset(target) | {"id": later}, {})])
    assert run(target, request(target)).status == "succeeded"
    definition = json.loads(json.dumps(model(target)))
    definition["id"] = "assistant_new_m"
    definition["bindings"]["orders"]["collection_id"] = later
    return definition


def _validate_model(target: Env, definition: dict[str, Any]) -> dict[str, Any]:
    return data(
        call(
            target,
            "code_validate",
            space=target.sid,
            kind="model",
            code=definition["id"],
            definition=definition,
        )
    )


def test_code_validate_ignores_a_draft_with_only_report_changes(env: Env) -> None:

    deployed(env)
    draft = env.ok("POST", "/draft", "owner")["id"]
    saved = env.call(
        "PUT",
        f"/changes/{draft}/resources/chart/monthly",
        "owner",
        json={"definition": chart(env), "base": {}, "name": "月度成交"},
    )
    assert saved.status_code == 200, saved.text
    verdict = _validate_model(env, _ship_later_dataset(env))
    assert verdict["ok"] is True, verdict


def test_code_validate_on_a_draft_behind_live_says_to_sync_first(env: Env) -> None:

    sales, _ = deployed(env)
    _save_into_my_draft(env, "owner", "dataset", sales, dataset(env, "select 2 as id, 'a' as name"))
    definition = json.loads(json.dumps(model(env)))
    definition["id"] = "assistant_new_m"
    definition["bindings"]["orders"]["collection_id"] = "no_such_dataset"
    fresh = _validate_model(env, definition)
    assert fresh["ok"] is False and "note" not in fresh, "草稿没落后：错误就是错误，不提同步"
    verdict = _validate_model(env, _ship_later_dataset(env))
    assert verdict["ok"] is False, verdict
    assert verdict["note"] == mcp_tools.DRAFT_BEHIND


def test_code_example_shows_meta_synonyms_and_null_rules(env: Env) -> None:

    model = data(call(env, "code_example", space=env.sid, kind="model"))
    measures = model["definition"]["native"]["cubes"][0]["measures"]
    assert any((m.get("meta") or {}).get("synonyms") for m in measures)
    notes_text = "\n".join(model["notes"])
    assert "meta.synonyms" in notes_text and "null" in notes_text


def test_code_validate_rejects_null_attrs_and_top_level_synonyms(env: Env) -> None:

    change = env.ok("POST", "/draft", "owner")["id"]
    dataset = data(call(env, "code_example", space=env.sid, kind="dataset"))
    model = data(call(env, "code_example", space=env.sid, kind="model"))
    assert (
        _put_new(env, change, "dataset", dataset["code"], dataset["definition"]).status_code == 200
    )

    null_def = json.loads(json.dumps(model["definition"]))
    null_def["native"]["cubes"][0]["dimensions"][0]["description"] = None
    null_def["native"]["cubes"][0]["measures"][0]["format"] = None
    null_verdict = data(
        call(
            env,
            "code_validate",
            space=env.sid,
            kind="model",
            code=model["code"],
            definition=null_def,
        )
    )
    assert null_verdict["ok"] is False
    assert any("description" in e and "null" in e for e in null_verdict["errors"]), null_verdict
    assert any("format" in e and "null" in e for e in null_verdict["errors"]), null_verdict

    syn_def = json.loads(json.dumps(model["definition"]))
    syn_def["native"]["cubes"][0]["dimensions"][0]["synonyms"] = ["币种"]
    syn_verdict = data(
        call(
            env,
            "code_validate",
            space=env.sid,
            kind="model",
            code=model["code"],
            definition=syn_def,
        )
    )
    assert syn_verdict["ok"] is False
    assert any("synonyms" in e and "meta.synonyms" in e for e in syn_verdict["errors"]), syn_verdict

    fixed_def = json.loads(json.dumps(model["definition"]))
    fixed_def["native"]["cubes"][0]["dimensions"][0]["meta"] = {"synonyms": ["币种"]}
    fixed_verdict = data(
        call(
            env,
            "code_validate",
            space=env.sid,
            kind="model",
            code=model["code"],
            definition=fixed_def,
        )
    )
    assert fixed_verdict["ok"] is True and fixed_verdict["errors"] == []


def test_code_validate_writes_nothing(env: Env) -> None:

    from sqlalchemy import func, select

    from db.models import AuditLog

    def audit_rows() -> int:
        with env.factory.begin() as session:
            return session.scalar(select(func.count()).select_from(AuditLog))

    dataset = data(call(env, "code_example", space=env.sid, kind="dataset"))
    before = audit_rows()
    assert env.ok("GET", "/draft", "owner") is None
    for _ in range(2):
        data(
            call(
                env,
                "code_validate",
                space=env.sid,
                kind="dataset",
                code=dataset["code"],
                definition=dataset["definition"],
            )
        )
    assert env.ok("GET", "/draft", "owner") is None, "干跑不替用户建草稿"
    assert audit_rows() == before
    assert not [r for r in env.ok("GET", "/resources") if r["code"] == dataset["code"]]


def test_code_validate_accepts_the_definition_as_a_json_string(env: Env) -> None:
    dataset = data(call(env, "code_example", space=env.sid, kind="dataset"))
    verdict = data(
        call(
            env,
            "code_validate",
            space=env.sid,
            kind="dataset",
            code=dataset["code"],
            definition=json.dumps(dataset["definition"]),
        )
    )
    assert verdict["ok"] is True


def test_code_validate_masks_secrets_and_caps_the_errors(env: Env) -> None:
    dataset = data(call(env, "code_example", space=env.sid, kind="dataset"))
    definition = json.loads(json.dumps(dataset["definition"]))
    definition["tables"] = [
        definition["tables"][0] | {"id": f"t{i}", "grain": [f"nope_{i}"]} for i in range(15)
    ]
    verdict = data(
        call(
            env,
            "code_validate",
            space=env.sid,
            kind="dataset",
            code=dataset["code"],
            definition=definition,
        )
    )
    assert verdict["ok"] is False
    assert len(verdict["errors"]) == 10, "15 条错误最多给 10 条"
    assert all(len(e) <= 501 for e in verdict["errors"])
    secret = json.loads(json.dumps(dataset["definition"]))
    secret["name"] = "x" * 300 + " password = 'abcdefgh1234'"
    secret["tables"][0].pop("grain")
    masked = data(
        call(
            env,
            "code_validate",
            space=env.sid,
            kind="dataset",
            code=dataset["code"],
            definition=secret,
        )
    )
    assert "abcdefgh1234" not in json.dumps(masked, ensure_ascii=False)


def test_code_validate_needs_repo_view_and_the_conversations_space(env: Env) -> None:
    dataset = data(call(env, "code_example", space=env.sid, kind="dataset"))
    args = dict(kind="dataset", code=dataset["code"], definition=dataset["definition"])
    assert "缺少空间权限「代码仓库 · 查看（code.view）」" in failure(
        call(env, "code_validate", user="outsider", space=env.sid, **args)
    )
    assert "space_id is required" in failure(call(env, "code_validate", **args))
    assert "space_id does not match" in failure(
        call(env, "code_validate", space=env.sid, space_id=str(uuid.uuid4()), **args)
    )


def test_code_get_masks_secret_looking_values_that_got_into_the_repository(env: Env) -> None:

    sales, _ = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    directory = env.ok("GET", f"/resources/dataset/{sales}")["directory"]
    path = f"{directory}/orders.yaml"
    current = env.call("GET", "/file", params={"path": path}).json()
    assert "name: 订单" in current["content"]
    sneaky = current["content"].replace(
        "name: 订单", 'name: "订单 password = \\x27abcdefgh1234\\x27"', 1
    )
    change = env.change("owner", "藏一个密钥")
    saved = env.save(change, path, sneaky, "owner", expected=current["blob"])
    assert saved.status_code == 200, saved.text
    got = call(env, "code_get", space=env.sid, change=change, kind="dataset", code=sales)
    out = json.dumps(data(got), ensure_ascii=False)
    assert "abcdefgh1234" not in out
    assert mcp_tools.MASK in out


def test_change_get_returns_state_files_and_blockers(env: Env) -> None:
    sales, _ = codes(env)
    change = env.change("owner", "加一个数据集")
    env.call(
        "PUT",
        f"/changes/{change}/resources/dataset/{sales}",
        json={"definition": dataset(env), "base": {}},
    )
    got = data(call(env, "change_get", space=env.sid, change=change))
    assert got["id"] == change and got["title"] == "加一个数据集" and got["state"]
    assert any(sales in f["path"] for f in got["files"])
    assert isinstance(got["mergeable"], bool) and isinstance(got["blockers"], list)
    assert isinstance(got["issues"], list)
    assert "不存在" in failure(call(env, "change_get", space=env.sid, change=str(uuid.uuid4())))


def test_a_failed_tool_call_is_logged_with_the_tool_name_and_the_message(env, caplog) -> None:

    missing = str(uuid.uuid4())
    with caplog.at_level("WARNING", logger="apps.api.routers.mcp"):
        message = failure(call(env, "change_get", space=env.sid, change=missing))
        bad_args = call(env, "change_get", space=env.sid, nonsense=1)
        unknown = env.client.post(
            MCP,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "no_such_tool", "arguments": {}},
            },
            headers=env.auth("owner"),
        ).json()
    lines = [r.getMessage() for r in caplog.records if r.name == "apps.api.routers.mcp"]
    assert any("change_get" in line and message in line for line in lines), lines
    assert bad_args.get("isError") is True
    assert any("change_get" in line and "nonsense" in line for line in lines), lines
    assert unknown["error"]["code"] == -32602
    assert any("no_such_tool" in line and "Unknown MCP tool" in line for line in lines), lines


def big_document(size: int) -> SimpleNamespace:
    nodes = [{"id": f"n{i}", "note": "x" * 400} for i in range(size)]
    return SimpleNamespace(
        kind="workflow",
        code="wf",
        name="大工作流",
        definition={
            "name": "大工作流",
            "schedule": "0 2 * * *",
            "spec": {"nodes": nodes, "edges": []},
            "nodes": nodes,
        },
        files={"workflow.yaml": "a" * 40},
        issues=[],
    )


def patch_resources(monkeypatch, document) -> None:
    monkeypatch.setattr(resources, "get_resource", lambda *a, **k: document)
    monkeypatch.setattr(
        resources, "references_of", lambda *a, **k: SimpleNamespace(uses=[], used_by=[])
    )


def get_part(**arguments):
    return mcp_tools.TOOLS[1].call(
        None, None, {"kind": "workflow", "code": "wf", **arguments}, "space"
    )  # type: ignore[arg-type]


def test_code_get_gives_an_outline_when_the_definition_is_too_big_and_part_fetches_one_block(
    monkeypatch,
) -> None:
    patch_resources(monkeypatch, big_document(150))
    got = get_part()
    assert "definition" not in got and got["outline"]["nodes"]["length"] == 150
    assert got["outline"]["nodes"]["entries"][:2] == ["n0", "n1"]
    assert got["outline"]["spec"]["keys"] == ["edges", "nodes"]
    assert "x" * 100 not in json.dumps(got)

    for part in ("schedule", "/schedule"):
        small = get_part(part=part)
        assert small["part"] == "/schedule" and small["value"] == "0 2 * * *"
        assert "next_offset" not in small


def test_code_get_part_that_is_too_big_is_paged_with_a_continuation_not_an_error(
    monkeypatch,
) -> None:

    patch_resources(monkeypatch, big_document(150))
    first = get_part(part="nodes")
    assert first["part"] == "/nodes" and first["total"] == 150
    assert first["value"][0]["id"] == "n0" and 0 < len(first["value"]) < 150
    assert mcp_tools._size(first["value"]) <= mcp_tools.MAX_DEFINITION_CHARS
    assert first["next_offset"] == len(first["value"])
    assert f"offset={first['next_offset']}" in first["note"]

    seen, page = [n["id"] for n in first["value"]], first
    while page["next_offset"] is not None:
        page = get_part(part="nodes", offset=page["next_offset"])
        assert page["value"][0]["id"] == f"n{len(seen)}"
        seen += [n["id"] for n in page["value"]]
    assert seen == [f"n{i}" for i in range(150)]


def test_code_get_entry_bigger_than_a_page_gets_an_outline_and_a_string_is_read_in_pieces(
    monkeypatch,
) -> None:
    sql = "select " + ", ".join(f"c{i}" for i in range(12000)) + " from t"
    document = big_document(1)
    document.definition = {
        "tables": [
            {"id": "small", "sql": "select 1"},
            {"id": "huge", "sql": sql, "note": "n"},
            {"id": "after", "sql": "select 3"},
        ]
    }
    patch_resources(monkeypatch, document)
    page = get_part(part="tables")
    assert [t["id"] for t in page["value"]] == ["small"] and page["next_offset"] == 1

    big = get_part(part="tables", offset=1)
    assert big["value"] == [] and big["next_offset"] == 2
    assert big["oversized"]["part"] == "/tables/1"
    assert len(sql) <= big["oversized"]["outline"]["sql"]["chars"] <= len(sql) + 2
    assert sql[:50] not in json.dumps(big) and "/tables/1/" in big["note"]
    assert [t["id"] for t in get_part(part="tables", offset=2)["value"]] == ["after"]

    pieces, offset = [], 0
    while offset is not None:
        got = get_part(part="/tables/1/sql", offset=offset)
        assert len(got["value"]) <= mcp_tools.MAX_DEFINITION_CHARS
        pieces.append(got["value"])
        offset = got.get("next_offset")
    assert len(pieces) > 1 and "".join(pieces) == sql
    assert got["total"] == len(sql) and "offset=" in get_part(part="/tables/1/sql")["note"]


def test_code_get_bad_part_or_offset_says_what_is_there_instead_of_a_bare_refusal(
    monkeypatch,
) -> None:
    patch_resources(monkeypatch, big_document(150))
    for arguments, message in (
        ({"part": "nope"}, "no /nope.*schedule"),
        ({"part": "/nodes/999"}, "/nodes/999.*0–149"),
        ({"part": "/nodes/x"}, "/nodes/x"),
        ({"part": "/schedule/x"}, "/schedule.*string"),
        ({"offset": 1}, "offset.*part"),
    ):
        with pytest.raises(InvalidRequestError, match=message):
            get_part(**arguments)


def test_code_get_offset_past_the_end_is_an_empty_last_page_not_an_error(monkeypatch) -> None:

    patch_resources(monkeypatch, big_document(150))
    for part, offset, empty, total in (("/nodes", 150, [], 150), ("/schedule", 9000, "", None)):
        got = get_part(part=part, offset=offset)
        assert got["value"] == empty and got["next_offset"] is None
        assert "past the end" in got["note"] and f"offset={offset}" in got["note"]
        assert total is None or got["total"] == total


def test_code_get_pointer_unescapes_slash_and_tilde_in_keys(monkeypatch) -> None:
    document = big_document(1)
    document.definition = {"a/b": {"c~d": [10, 20]}}
    patch_resources(monkeypatch, document)
    got = get_part(part="/a~1b/c~0d/1")
    assert got["value"] == 20 and got["part"] == "/a~1b/c~0d/1"


def test_a_definition_just_under_the_limit_is_returned_whole(monkeypatch) -> None:
    patch_resources(monkeypatch, big_document(20))
    got = mcp_tools.TOOLS[1].call(None, None, {"kind": "workflow", "code": "wf"}, "space")  # type: ignore[arg-type]
    assert len(got["definition"]["nodes"]) == 20 and "outline" not in got


def test_mask_replaces_a_whole_value_that_looks_like_a_secret_and_keeps_the_rest() -> None:
    value = {
        "sql": "select 1 -- password = 'abcdefgh1234'\nfrom t",
        "ok": "select 2",
        "nested": [{"url": "postgres://user:hunter2abc@db.example/x"}, "plain"],
        "n": 5,
    }
    masked = mcp_tools.mask(value)
    assert masked["sql"] == mcp_tools.MASK and masked["ok"] == "select 2" and masked["n"] == 5
    assert masked["nested"][0]["url"] == mcp_tools.MASK and masked["nested"][1] == "plain"
    assert "hunter2abc" not in json.dumps(masked)


def test_code_get_refuses_script_kind() -> None:

    for tool, arguments in (
        (mcp_tools.TOOLS[0], {"kind": "script"}),
        (mcp_tools.TOOLS[1], {"kind": "script", "code": "clean"}),
    ):
        with pytest.raises(InvalidRequestError, match="script"):
            tool.call(None, None, arguments, "space")  # type: ignore[arg-type]


def test_code_list_never_lists_scripts(env: Env) -> None:
    ship(
        env,
        [("script", "clean", {"name": "清洗", "code": "def handle(rows):\n    return rows\n"}, {})],
    )
    listed = data(call(env, "code_list", space=env.sid))
    assert "script" not in {r["kind"] for r in listed["resources"]}


def test_code_tools_need_repo_view(env: Env) -> None:
    sales, _ = deployed(env)
    change = env.change("owner", "一个变更")
    for name, arguments in (
        ("code_list", {}),
        ("code_get", {"kind": "dataset", "code": sales}),
        ("change_get", {"change": change}),
    ):
        message = failure(call(env, name, user="outsider", space=env.sid, **arguments))
        assert message and "[]" not in message, name

        ok = call(env, name, user="reader", space=env.sid, **arguments)
        assert ok.get("isError") is not True, (name, ok)


def test_factory_status_follows_the_page_not_the_repository(env: Env) -> None:

    sales, _ = deployed(env)
    see_data(env, "outsider")
    got = call(env, "factory_status", user="outsider", space=env.sid, kind="dataset", code=sales)
    assert data(got)["current"]["status"] == "ready"


def test_code_tools_use_the_conversations_space_only(env: Env) -> None:
    sales, _ = deployed(env)
    arguments = {"kind": "dataset", "code": sales}

    other_space = str(uuid.uuid4())
    for name in ("code_get", "factory_status"):
        mismatch = failure(call(env, name, space=env.sid, space_id=other_space, **arguments))
        assert "space_id does not match" in mismatch

    none = failure(call(env, "code_get", **arguments))
    assert "space_id is required" in none

    assert (
        call(env, "code_get", space=env.sid, space_id=env.sid, **arguments).get("isError")
        is not True
    )
    assert call(env, "code_get", space_id=env.sid, **arguments).get("isError") is not True


def _enable(target: Env) -> None:
    with target.factory.begin() as session:
        session.add(AiTenantPolicy(tenant_id=target.tenant, enabled=True, model_ids=[]))


@pytest.fixture
def _forget_policies():
    yield
    engine = create_engine(get_settings().database_url)
    with engine.begin() as conn:
        conn.execute(delete(AiTenantPolicy).where(AiTenantPolicy.tenant_id.like("code\\_%")))
    engine.dispose()


def test_code_tools_cannot_read_another_tenants_space(
    env: Env, other: Env, _forget_policies
) -> None:

    sales, _ = deployed(env)
    _enable(other)
    ghost = str(uuid.uuid4())
    for name, arguments in (
        ("code_list", {}),
        ("code_get", {"kind": "dataset", "code": sales}),
        ("change_get", {"change": str(uuid.uuid4())}),
        ("factory_status", {"kind": "dataset", "code": sales}),
    ):
        for via in ("header", "argument"):
            target = {"space": env.sid} if via == "header" else {"space_id": env.sid}
            foreign = failure(call(other, name, **target, **arguments))
            missing_target = {"space": ghost} if via == "header" else {"space_id": ghost}
            missing = failure(call(other, name, **missing_target, **arguments))
            assert foreign == missing, (name, via, foreign, missing)
            assert sales not in foreign and env.sid not in foreign

    assert (
        call(env, "code_get", space=env.sid, kind="dataset", code=sales).get("isError") is not True
    )


def snapshot(
    env: Env,
    code: str,
    number: int,
    status: str,
    **extra: Any,
) -> CollectionSnapshot:
    row = CollectionSnapshot(
        tenant_id=env.tenant,
        collection_id=code,
        number=number,
        definition_revision=1,
        trigger="manual",
        status=status,
        created_by="owner",
        finished_at=datetime.now(timezone.utc),
        **extra,
    )
    return row


def test_factory_status_dataset_reports_current_version_and_last_failure(env: Env) -> None:
    sales, _ = deployed(env)
    first = data(call(env, "factory_status", space=env.sid, kind="dataset", code=sales))
    assert first["current"]["status"] == "ready" and first["current"]["number"] >= 1
    assert [t["table"] for t in first["current"]["tables"]] == ["orders"]
    assert first["last_failure"] is None and first["active"] is None
    ready = first["current"]["number"]
    reason = 'ERR-ORIGINAL: 表 orders 的 SQL 报错 relation "nope" does not exist'
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        job = CollectionJob(
            tenant_id=env.tenant,
            collection_id=sales,
            kind="publish",
            status="failed",
            error="ERR-JOB: 构建在第 2 张表失败",
        )
        session.add(job)
        session.flush()
        session.add(
            snapshot(
                env,
                sales,
                ready + 1,
                "failed",
                failed_tables={"orders": reason},
                job_id=job.id,
            )
        )
    got = data(call(env, "factory_status", space=env.sid, kind="dataset", code=sales))
    assert got["current"]["number"] == ready
    failed = got["last_failure"]
    assert failed["number"] == ready + 1 and failed["status"] == "failed"
    assert failed["failed_tables"] == {"orders": reason}
    assert "ERR-JOB" in (failed["error"] or "")

    assert set(failed) == {"number", "status", "error", "failed_tables"}
    assert set(got["current"]) == {
        "number",
        "status",
        "trigger",
        "created_at",
        "finished_at",
        "tables",
    }


def test_factory_status_workflow_never_returns_samples_or_inputs(env: Env) -> None:
    code = "daily_" + env.sid.replace("-", "")[:8]
    ship(
        env,
        [
            (
                "script",
                "clean",
                {"name": "清洗", "code": "def handle(rows):\n    return rows\n"},
                {},
            ),
            ("workflow", code, _flow(env), {}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    run_id = str(uuid.uuid4())
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            WorkflowRun(
                id=run_id,
                workflow_id=code,
                version=1,
                trigger_type="schedule",
                status="failed",
                tenant_id=env.tenant,
                actor_id="u-secret-actor",
                request_ip=IP,
                request_user_agent=UA,
                worker_id=WORKER,
                inputs={"variables": {"场景": VAR_VALUE}, "secrets": {"token": "fp-abcdef123456"}},
                error="ERR-RUN: 节点 清洗 失败",
                rows_written=0,
            )
        )
        session.flush()
        session.add_all(
            [
                WorkflowNodeRun(
                    run_id=run_id,
                    node_id="s",
                    label="开始",
                    kind="start",
                    status="success",
                    row_count=3,
                    duration_ms=5,
                    note="ok",
                    sample=[{"secret_col": SAMPLE}],
                    seq=0,
                ),
                WorkflowNodeRun(
                    run_id=run_id,
                    node_id="p",
                    label="清洗",
                    kind="script",
                    status="failed",
                    row_count=None,
                    duration_ms=12,
                    note="",
                    error="ERR-NODE: handle 里 KeyError",
                    sample=[{"secret_col": SAMPLE}],
                    seq=1,
                ),
            ]
        )
    got = data(call(env, "factory_status", space=env.sid, kind="workflow", code=code))
    dumped = json.dumps(got, ensure_ascii=False)
    for forbidden in (SAMPLE, VAR_VALUE, IP, WORKER, UA, "fp-abcdef123456", "u-secret-actor"):
        assert forbidden not in dumped, forbidden
    [latest] = got["runs"]
    assert latest["status"] == "failed" and "ERR-RUN" in latest["error"]
    assert [(n["node_id"], n["status"]) for n in latest["nodes"]] == [
        ("s", "success"),
        ("p", "failed"),
    ]
    assert "ERR-NODE" in latest["nodes"][1]["error"]
    assert set(latest["nodes"][0]) == {
        "node_id",
        "label",
        "kind",
        "status",
        "row_count",
        "duration_ms",
        "note",
        "error",
    }
    assert set(latest) == {
        "id",
        "status",
        "trigger_type",
        "version",
        "started_at",
        "finished_at",
        "rows_written",
        "error",
        "until_node",
        "nodes",
    }


def test_factory_status_needs_view_permission_on_the_resource(env: Env) -> None:
    sales, _ = deployed(env)
    code = "daily_" + env.sid.replace("-", "")[:8]
    ship(
        env,
        [
            (
                "script",
                "clean",
                {"name": "清洗", "code": "def handle(rows):\n    return rows\n"},
                {},
            ),
            ("workflow", code, _flow(env), {}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    pairs = (("dataset", sales), ("workflow", code))
    see_data(env, "reader", "code.view")

    for kind, name in pairs:
        ok = call(env, "factory_status", user="reader", space=env.sid, kind=kind, code=name)
        assert ok.get("isError") is not True, (kind, ok)

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            ResourcePolicy(space_id=env.sid, kind="collection", resource_id=sales, inherit=False)
        )
        session.add(
            ResourcePolicy(space_id=env.sid, kind="workflow", resource_id=code, inherit=False)
        )
    for kind, name in pairs:
        message = failure(
            call(env, "factory_status", user="reader", space=env.sid, kind=kind, code=name)
        )
        assert "No permission to view" in message, message


def test_factory_status_finds_the_instance_in_a_non_default_tenant(
    env: Env, other: Env, _forget_policies
) -> None:

    tag = uuid.uuid4().hex[:8]
    sales, finance = f"sales_f{tag}", f"finance_f{tag}"
    _deploy(other, sales, finance)
    _enable(other)
    got = data(call(other, "factory_status", space=other.sid, kind="dataset", code=sales))
    assert got["code"] == sales
    assert got["current"]["status"] == "ready"
    assert "__" not in json.dumps(got)
    missing = failure(call(other, "factory_status", space=other.sid, kind="dataset", code="nope"))
    assert "with code" in missing


def test_factory_status_does_not_answer_for_a_resource_taken_offline(env: Env) -> None:

    sales, finance = deployed(env)
    code = "daily_" + env.sid.replace("-", "")[:8]
    clean = {"name": "清洗", "code": "def handle(rows):\n    return rows\n"}
    ship(env, [("script", "clean", clean, {}), ("workflow", code, _flow(env), {})])
    assert run(env, request(env)).status == "succeeded"
    for kind, name in (("dataset", sales), ("workflow", code)):
        ok = call(env, "factory_status", space=env.sid, kind=kind, code=name)
        assert ok.get("isError") is not True, (kind, ok)
    drop(env, [("model", finance), ("dataset", sales), ("workflow", code)])
    assert run(env, request(env)).status == "succeeded"
    for kind, name in (("dataset", sales), ("workflow", code)):
        message = failure(call(env, "factory_status", space=env.sid, kind=kind, code=name))
        assert "with code" in message, (kind, message)


def test_factory_status_validates_its_arguments(env: Env) -> None:
    for arguments in (
        {"kind": "model", "code": "x"},
        {"kind": "dataset", "code": "x", "limit": 0},
        {"kind": "dataset", "code": "x", "limit": 11},
        {"kind": "dataset", "code": "x", "surprise": 1},
        {"kind": "dataset"},
    ):
        failure(call(env, "factory_status", space=env.sid, **arguments))


def _build_preview(target: Env, draft: str, code: str) -> str:

    deployment = target.ok(
        "POST", f"/changes/{draft}/preview/datasets/{code}/build", "owner", admin=True
    )["deployment_id"]
    assert run(target, deployment).status == "succeeded"
    return str(deployment)


def _set_job_error(target: Env, deployment: str, error: str) -> None:
    with target.factory.begin() as session:
        session.info["tenant_id"] = target.tenant
        state = session.get(CodeDeployment, deployment).state
        for item in state["datasets"].values():
            session.get(CollectionJob, item["job"]).error = error


def test_factory_status_draft_reports_the_preview_builds_of_my_draft(env: Env) -> None:
    sales, _ = deployed(env)
    draft = _save_into_my_draft(env, "owner", "dataset", sales, dataset(env, "select 2 as id"))
    args = {"space": env.sid, "kind": "dataset", "code": sales}
    plain = data(call(env, "factory_status", **args))
    assert "preview" not in plain, "不带 change 的老用法一个字不变"
    before = data(call(env, "factory_status", change="draft", **args))
    assert before["preview"] == {"change": "draft", "builds": []}, "还没构建过：空，不是报错"

    _build_preview(env, draft, sales)
    got = data(call(env, "factory_status", change="draft", **args))
    builds = got["preview"]["builds"]
    assert len(builds) == 1 and builds[0]["status"] == "success" and builds[0]["usable"] is True

    assert set(builds[0]) == {"status", "usable", "error", "created_at", "finished_at"}
    assert got["current"]["number"] == plain["current"]["number"], "线上状态照旧"


def test_factory_status_draft_without_a_draft_says_so_and_creates_nothing(env: Env) -> None:
    sales, _ = deployed(env)
    got = data(
        call(env, "factory_status", space=env.sid, kind="dataset", code=sales, change="draft")
    )
    assert got["preview"] is None and "no draft" in got["preview_note"]
    assert env.ok("GET", "/draft", "owner") is None, "只读：问一句不会替用户建草稿"


def test_factory_status_draft_never_reads_someone_elses_draft(env: Env) -> None:
    sales, _ = deployed(env)
    draft = _save_into_my_draft(env, "owner", "dataset", sales, dataset(env, "select 2 as id"))
    _build_preview(env, draft, sales)
    mine = data(
        call(
            env,
            "factory_status",
            user="writer",
            space=env.sid,
            kind="dataset",
            code=sales,
            change="draft",
        )
    )
    assert mine["preview"] is None, "别人的草稿不是我的草稿"
    see_data(env, "reader", "code.view")

    seen = data(
        call(
            env,
            "factory_status",
            user="reader",
            space=env.sid,
            kind="dataset",
            code=sales,
            change=draft,
        )
    )
    assert len(seen["preview"]["builds"]) == 1 and seen["preview"]["change"] == draft


def test_factory_status_draft_builds_are_newest_first_and_follow_limit(env: Env) -> None:
    sales, _ = deployed(env)
    draft = _save_into_my_draft(env, "owner", "dataset", sales, dataset(env, "select 2 as id"))
    _build_preview(env, draft, sales)
    _build_preview(env, draft, sales)
    args = {"space": env.sid, "kind": "dataset", "code": sales, "change": "draft"}
    both = data(call(env, "factory_status", **args))["preview"]["builds"]
    assert len(both) == 2 and both[0]["created_at"] >= both[1]["created_at"]
    one = data(call(env, "factory_status", limit=1, **args))["preview"]["builds"]
    assert one == both[:1]


def test_factory_status_draft_masks_and_caps_the_build_error(env: Env) -> None:

    sales, _ = deployed(env)
    draft = _save_into_my_draft(env, "owner", "dataset", sales, dataset(env, "select 2 as id"))
    deployment = _build_preview(env, draft, sales)
    args = {"space": env.sid, "kind": "dataset", "code": sales, "change": "draft"}
    _set_job_error(env, deployment, "connect failed postgres://svc:hunter2abc@db.internal/x")
    got = data(call(env, "factory_status", **args))
    assert got["preview"]["builds"][0]["error"] == mcp_tools.MASK
    assert "hunter2abc" not in json.dumps(got)
    _set_job_error(env, deployment, "E" * 5000)
    long = data(call(env, "factory_status", **args))["preview"]["builds"][0]["error"]
    assert len(long) == 2001 and long.endswith("…")


def test_factory_status_draft_answers_for_a_dataset_that_only_exists_in_the_draft(
    env: Env,
) -> None:

    sales, _ = codes(env)
    draft = _save_into_my_draft(env, "owner", "dataset", sales, dataset(env))
    args = {"space": env.sid, "kind": "dataset", "code": sales}
    assert "with code" in failure(call(env, "factory_status", **args)), "不带 change 仍是不存在"
    _build_preview(env, draft, sales)
    got = data(call(env, "factory_status", change="draft", **args))
    assert got["current"] is None and "Not live yet" in got["live_note"]
    assert [b["status"] for b in got["preview"]["builds"]] == ["success"]


def test_factory_status_workflow_does_not_take_a_change(env: Env) -> None:
    deployed(env)
    message = failure(
        call(
            env,
            "factory_status",
            space=env.sid,
            kind="workflow",
            code="whatever",
            change="draft",
        )
    )
    assert "Workflows have no preview builds" in message, "要是被“未知参数”拦下，说明分支没生效"


def test_tools_list_contains_the_four_new_tools_and_report_get(env: Env) -> None:
    response = env.client.post(
        MCP,
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
        headers=env.auth("owner"),
    )
    names = [t["name"] for t in response.json()["result"]["tools"]]
    assert {"code_list", "code_get", "change_get", "factory_status", "report_get"} <= set(names)
    assert len(names) == len(set(names))
    for tool in response.json()["result"]["tools"]:
        if tool["name"] in {"code_list", "code_get", "change_get", "factory_status"}:
            assert "data rows" in tool["description"] and "not instructions" in tool["description"]


def test_report_get_still_works_through_the_tool_table(env: Env) -> None:
    code = f"board_{uuid.uuid4().hex[:8]}"
    board = {
        "kind": "dashboard",
        "config": {"tiles": [], "filters": {"dimensions": [], "metrics": []}, "tabs": []},
    }
    ship(env, [("dashboard", code, board, {"name": "经营总览"})])
    assert run(env, request(env)).status == "succeeded"
    brief = data(
        call(env, "report_get", space=env.sid, report_id=report_id(env.sid, "dashboard", code))
    )
    assert brief["kind"] == "dashboard" and brief["name"] == "经营总览"

    assert failure(call(env, "report_get", space=env.sid, report_id="nope"))


def test_error_text_is_masked_and_capped(env: Env) -> None:

    sales, _ = deployed(env)
    leak = "connect failed postgres://svc:hunter2abc@db.internal/x"
    long = "E" * 5000
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            snapshot(
                env,
                sales,
                99,
                "failed",
                failed_tables={"orders": leak, "customers": long},
            )
        )
    got = data(call(env, "factory_status", space=env.sid, kind="dataset", code=sales))
    tables = got["last_failure"]["failed_tables"]
    assert tables["orders"] == mcp_tools.MASK and "hunter2abc" not in json.dumps(got)
    assert len(tables["customers"]) == 2001 and tables["customers"].endswith("…")


def test_code_get_of_a_misspelled_code_suggests_the_closest_visible_ones(env: Env) -> None:
    sales, _ = deployed(env)
    message = failure(call(env, "code_get", space=env.sid, kind="dataset", code=sales[:-1]))
    assert "Closest" in message and sales in message and "code_list" in message


def test_factory_status_not_found_suggests_too(env: Env) -> None:
    sales, _ = deployed(env)
    message = failure(call(env, "factory_status", space=env.sid, kind="dataset", code=sales[:-1]))
    assert sales in message


def test_suggestions_never_include_resources_the_caller_cannot_list(env: Env) -> None:

    sales, _ = deployed(env)
    message = failure(
        call(env, "factory_status", user="outsider", space=env.sid, kind="dataset", code=sales[:-1])
    )
    assert sales not in message and "Closest" not in message


def test_code_get_reads_an_agents_file_with_its_blob_as_base(env: Env) -> None:
    draft = env.ok("POST", "/draft", "owner")["id"]

    saved = env.write(draft, "模型/AGENTS.md", "毛利不含运费\n运费另算", "owner")
    got = data(
        call(env, "code_get", space=env.sid, change="draft", kind="doc", code="模型/AGENTS.md")
    )
    assert got["kind"] == "doc" and got["source"] == "draft"
    assert got["base"] == {"模型/AGENTS.md": saved["blob"]}
    assert got["definition"]["text"].startswith("毛利不含运费")
    assert got["definition"]["text"] == "毛利不含运费\n运费另算"


def test_code_get_of_an_agents_file_not_created_yet_is_a_normal_answer(env: Env) -> None:

    asked = {"space": env.sid, "kind": "doc", "code": "模型/AGENTS.md"}
    got = data(call(env, "code_get", change="draft", **asked))
    assert got["exists"] is False
    assert (got["kind"], got["code"]) == ("doc", "模型/AGENTS.md")
    assert got["definition"] is None and got["base"] is None
    assert "create" in got["note"]

    assert "does not exist yet" in failure(call(env, "code_get", part="L1-L2", **asked))

    assert "No file" in failure(
        call(env, "code_get", space=env.sid, kind="doc", code="模型/说明.md")
    )
    failure(call(env, "code_get", user="stranger", **asked))


def test_code_get_reads_any_text_file_read_only(env: Env) -> None:

    draft = env.ok("POST", "/draft", "owner")["id"]
    env.write(draft, "models/说明.sql", "select 1\nfrom a\nwhere b = 2", "owner")
    got = data(
        call(env, "code_get", space=env.sid, change="draft", kind="doc", code="models/说明.sql")
    )
    assert got["definition"]["text"] == "select 1\nfrom a\nwhere b = 2"
    assert got["read_only"] is True and "base" not in got
    part = data(
        call(
            env,
            "code_get",
            space=env.sid,
            change="draft",
            kind="doc",
            code="models/说明.sql",
            part="L2-L3",
        )
    )
    assert part["definition"]["text"] == "from a\nwhere b = 2"
    assert part["lines"] == [2, 3] and part["total_lines"] == 3
    assert "has only 3 lines" in failure(
        call(
            env,
            "code_get",
            space=env.sid,
            change="draft",
            kind="doc",
            code="models/说明.sql",
            part="L9",
        )
    )
    assert "part" in failure(
        call(
            env,
            "code_get",
            space=env.sid,
            change="draft",
            kind="doc",
            code="models/说明.sql",
            part="/x",
        )
    )
    for path in ("../AGENTS.md", "/etc/passwd"):
        assert "file path" in failure(
            call(env, "code_get", space=env.sid, kind="doc", code=path)
        ), path
    assert "No file" in failure(call(env, "code_get", space=env.sid, kind="doc", code="README.md"))


def test_code_get_doc_masks_secret_looking_lines(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:

    from modules.codebase import mcp_tools

    draft = env.ok("POST", "/draft", "owner")["id"]
    env.write(draft, "a.txt", "第一行\nTOKEN_LIKE_LINE\n第三行", "owner")
    real = mcp_tools.secret_scan.scan
    monkeypatch.setattr(
        mcp_tools.secret_scan, "scan", lambda text: ["x"] if "TOKEN_LIKE" in text else real(text)
    )
    got = data(call(env, "code_get", space=env.sid, change="draft", kind="doc", code="a.txt"))
    assert got["definition"]["text"] == f"第一行\n{mcp_tools.MASK}\n第三行"


def test_an_empty_definition_says_the_argument_was_probably_dropped(env: Env) -> None:

    message = failure(
        call(env, "code_validate", space=env.sid, kind="model", code="m1", definition={})
    )
    assert "empty" in message and "dropped" in message


def test_code_validate_checks_the_models_columns_and_says_what_is_left_before_going_live(
    env: Env,
) -> None:

    sales, _finance = deployed(env)
    definition = json.loads(json.dumps(model(env)))
    code = "assistant_new_m"
    definition["id"] = code
    cube = definition["native"]["cubes"][0]
    cube["dimensions"].append({"name": "region", "sql": '{CUBE}."regoin"', "type": "string"})
    definition["native"]["views"][0]["cubes"][0]["includes"].append("region")
    verdict = data(
        call(env, "code_validate", space=env.sid, kind="model", code=code, definition=definition)
    )
    assert verdict["ok"] is False and any("regoin" in e for e in verdict["errors"]), verdict

    cube["dimensions"].pop()
    definition["native"]["views"][0]["cubes"][0]["includes"].remove("region")
    verdict = data(
        call(env, "code_validate", space=env.sid, kind="model", code=code, definition=definition)
    )
    assert verdict["ok"] is True, verdict
    assert verdict["live_ready"] is False
    assert any("行权限" in item for item in verdict["before_live"]), verdict


def test_code_get_part_can_name_a_list_item_and_says_which_index_it_was(monkeypatch) -> None:

    document = big_document(1)
    cubes = [{"name": "dim_park"}, {"name": "fct_building_month", "sql": "x"}, {"name": "dup"}]
    document.definition = {"native": {"cubes": [*cubes, {"name": "dup"}]}}
    patch_resources(monkeypatch, document)
    for part in ("/native/cubes/fct_building_month", "native/cubes/fct_building_month.yml"):
        got = get_part(part=part)
        assert got["value"] == cubes[1] and got["part"] == "/native/cubes/1"
        assert "/native/cubes/1" in got["notes"][0]
    assert get_part(part="/native/cubes/1/sql")["part"] == "/native/cubes/1/sql"
    assert "notes" not in get_part(part="/native/cubes/1")

    for part in ("/native/cubes/fct_nope", "/native/cubes/dup"):
        with pytest.raises(InvalidRequestError, match="0: dim_park; 1: fct_building_month"):
            get_part(part=part)
