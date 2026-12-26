from __future__ import annotations

import duckdb
import pytest

from contracts.semantic_model import SemanticModelDraft
from db.models import DataVersion, TableAsset
from modules.data_platform.storage import VersionLayout
from modules.governance import row_policy
from tests import test_row_policy_values as base
from tests.test_row_policy_values import TENANT, Env

env = base.env
pytestmark = pytest.mark.integration


def test_推荐值重合最多的维度(env: Env) -> None:
    env.publish([("x", "C1"), ("y", "C2"), ("z", "C3"), ("w", "*")])
    policy = env.policy()
    fact = TableAsset(
        id=f"fact_{env.tag}",
        tenant_id=TENANT,
        name="事实",
        table_name=f"fact_{env.tag}",
        primary_key=["id"],
        space_id=env.space.id,
        columns=[
            {"column": "id", "type": "string", "nullable": False},
            {"column": "company_id", "type": "string"},
            {"column": "region", "type": "string"},
        ],
    )
    env.s.add(fact)
    env.s.flush()
    env.s.add(
        DataVersion(
            source_id=fact.id, version_id="v1", path=str(env.root), status="ready", is_current=True
        )
    )
    env.s.flush()
    layout = VersionLayout(env.root, fact.id, "v1")
    layout.ensure_directory()
    duckdb.connect().execute(
        "COPY (SELECT * FROM (VALUES ('1','C1','华东'),('2','C2','华南'),('3','C9','华东')) "
        f"AS t(id, company_id, region)) TO '{layout.table_path(fact.table_name)}' (FORMAT PARQUET)"
    )
    draft = SemanticModelDraft(
        id="m",
        name="m",
        space_id=env.space.id,
        bindings={"fact": {"dataset_id": fact.id}},
        native={
            "cubes": [
                {
                    "name": "fact",
                    "sql_table": "x",
                    "dimensions": [
                        {"name": "id", "sql": "{CUBE}.id", "type": "string", "primary_key": True},
                        {"name": "company", "sql": '{CUBE}."company_id"', "type": "string"},
                        {"name": "region", "sql": "{CUBE}.region", "type": "string"},
                        {"name": "label", "sql": "{CUBE}.region || 'x'", "type": "string"},
                    ],
                }
            ],
            "views": [],
        },
    )
    ranked = row_policy.suggest_members(env.s, draft, policy)
    assert [m.member for m in ranked] == ["fact.company"]
    assert round(ranked[0].overlap, 2) == 0.67


def test_推荐接口按模型和规则的空间收口(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient

    from apps.api.deps import get_session
    from apps.api.main import create_app
    from core.settings import get_settings
    from db.models import SemanticModel
    from modules.governance.tokens import issue_token

    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    env.publish([("x", "C1")])
    policy = env.policy()
    model_id = f"m_{env.tag}"
    env.s.add(
        SemanticModel(
            id=model_id,
            tenant_id=TENANT,
            space_id=env.space.id,
            revision=1,
            draft={"id": model_id, "name": "m", "space_id": env.space.id},
        )
    )
    env.s.flush()
    app = create_app()
    app.dependency_overrides[get_session] = lambda: env.s
    url = f"/api/v1/row-policies/{policy.id}/suggest-member/{model_id}"

    def call(actor: str) -> int:
        token = issue_token(actor_type="user", actor_id=actor, role="viewer", tenant_id=TENANT)
        return client.post(url, headers={"Authorization": f"Bearer {token}"}).status_code

    with TestClient(app) as client:
        assert call(env.space.owner_id) == 200
        assert call(f"outsider_{env.tag}") == 404
    get_settings.cache_clear()
