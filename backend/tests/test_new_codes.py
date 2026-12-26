from __future__ import annotations

import re
import uuid
from typing import Any, get_args

import pytest

from contracts.codes import CodeKind
from modules.codebase.codecs import CODE_LIMITS, INSTANCE_SUFFIX, code_ok
from modules.codebase.migration import _fresh_code
from modules.governance import codes
from tests.test_space_codes import World, world  # noqa: F401

R = f"[{codes.ALPHABET}]{{4}}"
free = lambda _code: False  # noqa: E731


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("指标明细", "zhibiaomingxi"),
        ("asset空间", "assetkongjian"),
        ("Sales Orders", "salesorders"),
        ("2026 年预算", "2026nianyusuan"),
        ("Café-ＡＢ１", "cafeab1"),
        ("女装", "nvzhuang"),
        ("🎉🎉", "new"),
        ("  ", "new"),
        ("../../etc'; DROP", "etcdrop"),
    ],
)
def test_名称转成编码里的那一段(name: str, expected: str) -> None:
    assert codes.slug(name) == expected


def test_每一种资产_超长也合规则_只截名称() -> None:
    assert set(codes.PREFIX) == set(get_args(CodeKind))
    space = codes.make("ws", "资产" * 50, free, limit=codes.SPACE_MAX)
    assert len(space) == 28 and re.fullmatch(rf"ws_[a-z]{{20}}_{R}", space)
    for kind in codes.PREFIX:
        prefix = codes.table_prefix(space) if kind == "table" else codes.PREFIX[kind]
        for name in ("指标明细" * 30, "2026", "🎉", "a"):
            code = codes.make(prefix, name, free)
            assert re.fullmatch(rf"{prefix}_[a-z0-9]+_{R}", code), code
            assert len(code) <= 54 <= CODE_LIMITS.get(kind, 54)
            assert code_ok(kind, code) and not INSTANCE_SUFFIX.search(code)
        assert len(codes.make(prefix, "指标明细" * 30, free)) == 54

    assert len(codes.make(codes.table_prefix(space), "指标" * 30, free).split("_")[-2]) == 16


def test_撞了重新起() -> None:
    seen: list[str] = []
    code = codes.make("tbl", "表", lambda c: seen.append(c) or len(seen) < 3)
    assert code == seen[-1] and len(seen) == 3


def test_跨空间导入换编码_只换随机段() -> None:

    long = codes.make(codes.table_prefix("ws_assetkongjian_k3f9"), "指标" * 30, free)
    fresh = _fresh_code(long, lambda c: c == long)
    assert fresh != long and len(fresh) == 54 and fresh[:-4] == long[:-4]
    assert _fresh_code("sales_orders", lambda c: False) == "sales_orders_2"

    assert _fresh_code("ds_sales_user", lambda c: False) == "ds_sales_user_2"


def test_随机段总带数字_自己生成的都认得出(monkeypatch: pytest.MonkeyPatch) -> None:
    drawn = iter("userk3f9")
    monkeypatch.setattr(codes.secrets, "choice", lambda _: next(drawn))
    assert codes.make("ds", "sales", free) == "ds_sales_k3f9"
    monkeypatch.undo()
    for _ in range(500):
        code = codes.make("ds", "sales", free)
        assert any(c.isdigit() for c in code[-4:]) and codes.another(code, free), code


def ask(world: World, kind: str, *names: str, user: str | None = None, **extra: Any) -> Any:  # noqa: F811
    return world.client.post(
        "/api/v1/codes", json={"kind": kind, "names": names, **extra}, headers=world.auth(user)
    )


@pytest.mark.integration
def test_表编码带空间编码_老空间沿用原来的前缀(world: World) -> None:  # noqa: F811
    new = world.team("asset空间").json()
    old = world.team("老空间", code="sa2ebd1").json()
    one = ask(world, "table", "指标明细", space_id=new["id"])
    assert one.status_code == 200, one.text
    assert re.fullmatch(rf"{new['code']}_tbl_zhibiaomingxi_{R}", one.json()["codes"][0])
    two = ask(world, "table", "指标明细", "指标明细", space_id=old["id"]).json()["codes"]
    assert len(set(two)) == 2
    assert all(re.fullmatch(rf"sa2ebd1_tbl_zhibiaomingxi_{R}", c) for c in two)

    assert re.fullmatch(
        rf"ds_xiaoshouku_{R}",
        ask(world, "connection", "销售库", space_id=new["id"]).json()["codes"][0],
    )
    assert re.fullmatch(rf"tbl_x_{R}", ask(world, "table", "x").json()["codes"][0])
    assert ask(world, "user", "x").status_code == 422


@pytest.mark.integration
def test_别的空间和别的租户_要不到编码(world: World) -> None:  # noqa: F811

    made = world.team("财务").json()
    assert ask(world, "table", "x", user="nc_outsider", space_id=made["id"]).status_code == 404
    other = "sc_" + uuid.uuid4().hex[:12]
    world.extra_tenants.append(other)
    denied = world.client.post(
        "/api/v1/codes",
        json={"kind": "table", "names": ["x"], "space_id": made["id"]},
        headers=world.auth("nc_other", tenant=other),
    )
    assert denied.status_code == 404, denied.text


@pytest.mark.integration
def test_和仓库里的撞了就换一个(world: World, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    from modules.codebase import new_codes

    made = world.team("财务").json()
    tails = iter(["aaaa", "aaaa", "bbbb", "cccc"])
    monkeypatch.setattr(codes, "tail", lambda: next(tails))
    monkeypatch.setattr(new_codes, "_in_repo", lambda *_: {"mdl_x_aaaa"})
    assert ask(world, "model", "x", space_id=made["id"]).json()["codes"] == ["mdl_x_bbbb"]
