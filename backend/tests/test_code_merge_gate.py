from __future__ import annotations

import pytest

from db.code_models import CodeRepo
from modules.codebase import service
from modules.governance.tokens import Principal
from tests.test_code_repository import env  # noqa: F401

pytestmark = pytest.mark.integration

BROKEN = "name: 销售\ntables:\n  - this is not a table\n"


def _ready(env, change: str) -> dict:  # noqa: F811
    env.ok("POST", f"/changes/{change}/submit", "writer")
    env.ok("POST", f"/changes/{change}/reviews", "maint", json={"state": "approved"})
    return env.ok("GET", f"/changes/{change}")


def test_a_change_that_breaks_a_resource_cannot_merge(env) -> None:  # noqa: F811
    change = env.change("writer")
    env.write(change, "sales/dataset.yaml", BROKEN, "writer")
    detail = _ready(env, change)
    merge = detail["mergeability"]
    assert merge["can_merge"] is False
    assert any("合并后有" in r and "sales/dataset.yaml" in r for r in merge["reasons"]), merge
    refused = env.call("POST", f"/changes/{change}/merge", "maint")
    assert refused.status_code == 409, refused.text

    env.write(change, "sales/dataset.yaml", "name: 销售\n", "writer")
    assert _ready(env, change)["mergeability"]["can_merge"] is True
    env.ok("POST", f"/changes/{change}/merge", "maint")


def test_errors_already_on_main_do_not_block_unrelated_changes(env) -> None:  # noqa: F811
    env.ok("GET", "")
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.query(CodeRepo).filter_by(space_id=env.sid).one()
        owner = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id=env.tenant)
        service.commit_to_main(session, repo, {"legacy/dataset.yaml": BROKEN}, owner, "遗留")
    change = env.change("writer")
    env.write(change, "README.md", "说明\n", "writer")
    assert _ready(env, change)["mergeability"]["can_merge"] is True
    env.ok("POST", f"/changes/{change}/merge", "maint")


def _land_tree(*, primary_key: bool, mode: str) -> dict[str, str]:
    table = "columns:\n  id:\n    type: integer\n    nullable: false\n"
    if primary_key:
        table += "primary_key: [id]\n"
    flow = (
        "name: 落地\n"
        "nodes:\n"
        "  - {id: s, kind: start, label: 开始}\n"
        f"  - {{id: l, kind: land, label: 写入, config: {{dataset_id: t_a, mode: {mode}}}}}\n"
        "  - {id: e, kind: end, label: 结束}\n"
        "edges:\n"
        "  - {source: s, target: l}\n"
        "  - {source: l, target: e}\n"
    )
    return {"t_a/table.yaml": table, "pull/workflow.yaml": flow}


KEYLESS = "落地节点「写入」按增量写入表 t_a，但这张表没有主键：给表设主键，或把写入方式改成整表覆盖"


def test_incremental_landing_into_a_keyless_table_is_an_error(env) -> None:  # noqa: F811

    from modules.codebase import resources

    env.ok("GET", "")
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.query(CodeRepo).filter_by(space_id=env.sid).one()

        def found(tree: dict[str, str]) -> list[tuple[str, str, str]]:
            return [
                (i.path, i.message, i.severity)
                for i in resources.validate_files(session, repo, tree)
                if "没有主键" in i.message
            ]

        assert found(_land_tree(primary_key=False, mode="incremental")) == [
            ("pull/workflow.yaml", KEYLESS, "error")
        ]
        assert found(_land_tree(primary_key=True, mode="incremental")) == []
        assert found(_land_tree(primary_key=False, mode="full")) == []
        session.rollback()
