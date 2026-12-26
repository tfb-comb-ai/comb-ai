from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from contracts.errors import ForbiddenError, InvalidQueryError
from contracts.semantic_model import ModelRowAccess, ModelViewAccess, RowScopeRule, ViewAccessItem
from modules.cube_gateway import execution, mcp, view_access
from modules.governance import model_access


def _artifact(views: list[dict]) -> SimpleNamespace:
    return SimpleNamespace(model={"views": views})


def test_没有任何访问组包含的对外视图被认出来_不公开的不算() -> None:
    native = {"views": [{"name": "a"}, {"name": "b"}, {"name": "inner", "public": False}]}
    assert view_access.uncovered(native, {"a": [{"group": "dag_1"}]}) == ["b"]
    assert view_access.uncovered(native, {}) == ["a", "b"]


def test_视图开了权限且没有组_说谁都用不了() -> None:
    art = _artifact([{"name": "v", "access_policy": [{"group": view_access.NOBODY}]}])
    with pytest.raises(ForbiddenError) as raised:
        execution._deny_view(art, "v", [])  # type: ignore[arg-type]
    assert raised.value.params == {"reason": "view_not_granted", "view": "v", "no_group": True}
    assert "没有任何访问组包含它" in raised.value.message


def test_视图开了权限_你不在组里_不给组名() -> None:
    art = _artifact([{"name": "v", "access_policy": [{"group": "dag_secret"}]}])
    with pytest.raises(ForbiddenError) as raised:
        execution._deny_view(art, "v", [])  # type: ignore[arg-type]
    assert raised.value.params["no_group"] is False
    assert "dag_secret" not in raised.value.message


@pytest.mark.parametrize(
    "views",
    [[], [{"name": "v"}], [{"name": "v", "public": False, "access_policy": [{"group": "g"}]}]],
)
def test_视图写错_没开权限_不公开_报错逐字和原来一样(views: list[dict]) -> None:
    with pytest.raises(InvalidQueryError) as raised:
        execution._deny_view(_artifact(views), "v", [])  # type: ignore[arg-type]
    assert raised.value.message == "指定的语义视图不存在或不可访问"

    assert raised.value.params == {"reason": "source_unavailable"}


def test_mcp_报错带上权限原因() -> None:
    exc = ForbiddenError("x", params={"reason": "view_not_granted", "view": "v", "no_group": True})
    body = mcp.failed(exc, "x")
    details = json.loads(body["content"][1]["text"])["error"]["details"]
    assert details == {"reason": "view_not_granted", "view": "v", "no_group": True}


def test_0行且行权限没给你值_状态里说是行权限() -> None:
    session = SimpleNamespace(
        info={
            mcp.ROW_SCOPE: lambda _m: {
                "reason": "row_policy_no_values",
                "message": model_access.NO_VALUES_EN,
            }
        },
    )
    status = mcp._status(session, "m", None, rows=0, complete=True)
    assert status["access"]["reason"] == "row_policy_no_values"
    assert status["message"].startswith("Row permissions: the permission table has no row")

    asked: list[str] = []
    session.info[mcp.ROW_SCOPE] = lambda m: asked.append(m)
    assert "access" not in mcp._status(session, "m", None, rows=3, complete=True)
    assert asked == []


def test_自查摘要_不受行权限限制只管行_视图权限另说() -> None:
    rows = ModelRowAccess(mode="unrestricted", rules=[])
    views = ModelViewAccess(
        enabled=True, views=[ViewAccessItem(view="v", visible=False, fields="none", masked=0)]
    )
    text = model_access._summary(rows, views)
    assert "行权限：不受限" in text
    assert "视图 v 你用不了" in text
    none = ModelRowAccess(mode="rules", rules=[RowScopeRule(member="c.d", scope="none")])
    assert model_access.NO_VALUES in model_access._summary(none, ModelViewAccess(enabled=False))
