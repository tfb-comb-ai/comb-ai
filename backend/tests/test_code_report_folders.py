from __future__ import annotations

import pytest

from db.report_models import LibraryEntry
from modules.codebase.codecs import report_id
from tests.test_code_deploy import (  # noqa: F401  pytest
    chart,
    codes,
    dataset,
    default_env,
    env,
    model,
    request,
    run,
    ship,
)
from tests.test_code_repository import Env

pytestmark = pytest.mark.integration


def _folders(env: Env) -> list[str]:  # noqa: F811

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(LibraryEntry, report_id(env.sid, "chart", "monthly"))
        chain: list[str] = []
        parent = row.parent_id
        while parent:
            folder = session.get(LibraryEntry, parent)
            chain.insert(0, folder.name)
            parent = folder.parent_id
        return chain


def test_reports_follow_their_repository_directory_into_folders(env: Env) -> None:  # noqa: F811
    sales, finance = codes(env)
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            (
                "chart",
                "monthly",
                chart(env),
                {"name": "月度成交", "directory": "销售/月度/monthly"},
            ),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    assert _folders(env) == ["销售", "月度"]

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(LibraryEntry, report_id(env.sid, "chart", "monthly"))
        session.get(LibraryEntry, row.parent_id).name = "月度报表"
    assert run(env, request(env)).status == "succeeded"
    assert _folders(env) == ["销售", "月度报表"]

    change = env.change("owner")
    moved = env.ok(
        "POST", f"/changes/{change}/resources/chart/monthly/move", "owner", json={"parent": "财务"}
    )
    assert moved["code"] == "monthly"
    assert env.ok(
        "GET", "/file", "owner", params={"path": "财务/monthly/chart.yaml", "change": change}
    )
    env.ok("POST", f"/changes/{change}/commit", "owner", json={})
    env.ok("POST", f"/changes/{change}/merge", "owner")
    assert run(env, request(env)).status == "succeeded"
    assert _folders(env) == ["财务"]

    other = env.change("owner")
    assert (
        env.call(
            "POST",
            f"/changes/{other}/resources/model/{finance}/move",
            "owner",
            json={"parent": "x"},
        ).status_code
        == 400
    )
    assert (
        env.call(
            "POST",
            f"/changes/{other}/resources/chart/monthly/move",
            "owner",
            json={"parent": sales},
        ).status_code
        == 400
    )
