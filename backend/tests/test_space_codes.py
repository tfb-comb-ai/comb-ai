from __future__ import annotations

import hashlib
import importlib.util
import re
import uuid
from collections.abc import Iterator
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from contracts.space import SPACE_CODE_PATTERN
from modules.governance import codes, space_codes


@pytest.mark.parametrize(
    ("text_in", "lead", "expected"),
    [
        ("Finance", "s", "finance"),
        ("财务 Team-A", "s", "teama"),
        ("财务", "s", ""),
        ("2026 budget", "s", "s2026budget"),
        ("zhang.san@corp", "u", "zhangsancorp"),
        ("a-very-long-login-code-here", "u", "averylonglog"),
        ("x", "s", ""),
    ],
)
def test_normalize(text_in: str, lead: str, expected: str) -> None:
    assert space_codes.normalize(text_in, lead=lead) == expected
    assert expected == "" or space_codes.PATTERN.match(expected)


def _migration(name: str = "*_workspace_code") -> Any:
    path = next(Path(__file__).parents[1].glob(f"db/migrations/versions/{name}.py"))
    spec = importlib.util.spec_from_file_location("workspace_code_migration", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_迁移回填_全部合格且互不重复() -> None:

    rows = [
        ("0", "team", "u" + hashlib.sha256(b"o2").hexdigest()[:6], "o9", ""),
        ("1", "team", "Finance", "o1", ""),
        ("2", "team", "Finance", "o1", ""),
        ("3", "team", "财务", "o1", ""),
        ("4", "team", "财务", "o2", ""),
        ("5", "team", "2026 预算", "o1", ""),
        ("6", "personal", "个人空间", "o1", "zhang.san"),
        ("7", "personal", "个人空间", "o2", ""),
        ("8", "personal", "个人空间", "o3", "9lives"),
        ("9", "personal", "个人空间", "o4", "zhangsan"),
        ("10", "team", "a-very-long-team-name-indeed", "o1", ""),
        ("11", "team", "a-very-long-team-name-indeed", "o1", ""),
        ("12", "personal", "个人空间", "o5", "x"),
    ]
    migration = _migration()
    codes = migration.assign(rows)
    assert set(codes) == {row[0] for row in rows}
    assert all(space_codes.PATTERN.match(code) for code in codes.values()), codes
    assert len(set(codes.values())) == len(rows), codes
    assert codes["1"] == "finance" and codes["2"] == "finance2"
    assert codes["6"] == "zhangsan" and codes["9"] == "zhangsan2"
    assert codes["8"] == "u9lives"
    assert codes["0"] == "u" + hashlib.sha256(b"o2").hexdigest()[:6]
    assert codes["7"] == codes["0"] + "2"
    assert re.fullmatch(r"s[0-9a-f]{6}", codes["3"])
    assert codes == migration.assign(rows)


@pytest.mark.integration
def test_迁移回填的读行SQL_在真库上读出正确的行并分配合格code() -> None:

    from datetime import timedelta

    from core.settings import get_settings
    from db.models import AppUser
    from db.space_models import Space

    migration = _migration()
    engine = create_engine(get_settings().database_url)
    tenant = "scm_" + uuid.uuid4().hex[:12]
    other = "scm_" + uuid.uuid4().hex[:12]
    owner_team = str(uuid.uuid4())
    owner_digit = str(uuid.uuid4())
    owner_cross = str(uuid.uuid4())
    owner_none = "scm_nobody_" + uuid.uuid4().hex[:8]
    base = datetime(2026, 1, 1, tzinfo=timezone.utc)
    spaces = [
        ("w1", "team", "财务", owner_team),
        ("w2", "team", "Finance", owner_team),
        ("w3", "team", "Finance", owner_team),
        ("w4", "personal", "个人空间", owner_digit),
        ("w5", "personal", "个人空间", owner_none),
        ("w6", "personal", "个人空间", owner_cross),
    ]
    ids = {key: str(uuid.uuid4()) for key, *_ in spaces}
    try:
        with engine.begin() as conn:
            conn.execute(
                AppUser.__table__.insert(),
                [
                    {"id": owner_team, "tenant_id": tenant, "code": "team.owner"},
                    {"id": owner_digit, "tenant_id": tenant, "code": "9lives"},
                    {"id": owner_cross, "tenant_id": other, "code": "cross.user"},
                ],
            )
            conn.execute(
                Space.__table__.insert(),
                [
                    {
                        "id": ids[key],
                        "tenant_id": tenant,
                        "name": name,
                        "kind": kind,
                        "owner_id": owner,
                        "code": "p" + uuid.uuid4().hex[:8],
                        "created_at": base + timedelta(minutes=n),
                    }
                    for n, (key, kind, name, owner) in enumerate(spaces)
                ],
            )
        with engine.connect() as conn:
            grouped = migration._tenant_rows(conn)
        assert other not in grouped or all(row[0] not in ids.values() for row in grouped[other])
        rows = grouped[tenant]
        by_key = {v: k for k, v in ids.items()}

        assert [by_key[row[0]] for row in rows] == ["w1", "w2", "w3", "w4", "w5", "w6"]
        logins = {by_key[row[0]]: row[4] for row in rows}
        assert logins == {
            "w1": "",
            "w2": "",
            "w3": "",
            "w4": "9lives",
            "w5": "",
            "w6": "",
        }
        codes = {by_key[k]: v for k, v in migration.assign(rows).items()}
        assert all(space_codes.PATTERN.match(code) for code in codes.values()), codes
        assert len(set(codes.values())) == len(codes), codes
        assert re.fullmatch(r"s[0-9a-f]{6}", codes["w1"])
        assert codes["w2"] == "finance" and codes["w3"] == "finance2"
        assert codes["w4"] == "u9lives"
        assert codes["w5"] == "u" + hashlib.sha256(owner_none.encode()).hexdigest()[:6]
        assert codes["w6"] == "u" + hashlib.sha256(owner_cross.encode()).hexdigest()[:6]
    finally:
        with engine.begin() as conn:
            for t in (tenant, other):
                for table in ("workspace", "app_user"):
                    conn.execute(text(f"DELETE FROM {table} WHERE tenant_id = :t"), {"t": t})
        engine.dispose()


class World:
    def __init__(self, client: TestClient, factory: Any, tenant: str) -> None:
        self.client = client
        self.factory = factory
        self.tenant = tenant
        self.owner = "sc_owner_" + tenant

        self.extra_tenants: list[str] = []

    def auth(self, user: str | None = None, *, tenant: str | None = None) -> dict[str, str]:
        from modules.governance.tokens import issue_token

        token = issue_token(
            actor_type="user",
            actor_id=user or self.owner,
            tenant_id=tenant or self.tenant,
            role="viewer",
            scopes=("spaces.create",),
        )
        return {"Authorization": "Bearer " + token}

    def team(self, name: str, **extra: Any) -> Any:
        return self.client.post("/api/v1/spaces", json={"name": name, **extra}, headers=self.auth())

    def user(self, login: str) -> str:

        from db.models import AppUser

        identifier = str(uuid.uuid4())
        with self.factory.begin() as session:
            session.add(
                AppUser(
                    id=identifier,
                    tenant_id=self.tenant,
                    code=login,
                )
            )
        return identifier

    def personal(self, user: str) -> dict:
        listed = self.client.get("/api/v1/spaces", headers=self.auth(user))
        assert listed.status_code == 200, listed.text
        mine = [s for s in listed.json() if s["kind"] == "personal" and s["owner_id"] == user]
        assert len(mine) == 1, listed.json()
        return mine[0]


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch) -> Iterator[World]:
    from apps.api.deps import get_session
    from apps.api.main import create_app
    from core.settings import get_settings

    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    app = create_app()

    def dependency() -> Iterator[Any]:
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = dependency
    tenant = "sc_" + uuid.uuid4().hex[:12]
    tenants = [tenant]
    try:
        with TestClient(app) as client:
            made = World(client, factory, tenant)
            tenants = made.extra_tenants
            tenants.append(tenant)
            yield made
    finally:
        with engine.begin() as conn:
            for t in tenants:
                for table in ("table_asset", "workspace", "workspace_person", "app_user"):
                    conn.execute(text(f"DELETE FROM {table} WHERE tenant_id = :t"), {"t": t})
        engine.dispose()
        get_settings.cache_clear()


@pytest.mark.integration
def test_两个同名团队空间拿到不同的code(world: World) -> None:
    first, second = world.team("asset空间"), world.team("asset空间")
    assert first.status_code == 201 and second.status_code == 201, second.text
    pattern = rf"ws_assetkongjian_[{codes.ALPHABET}]{{4}}"
    assert re.fullmatch(pattern, first.json()["code"])
    assert re.fullmatch(pattern, second.json()["code"])
    assert first.json()["code"] != second.json()["code"]
    long = world.team("资产" * 60)
    assert long.status_code == 201 and len(long.json()["code"]) == 28, long.text


@pytest.mark.integration
def test_团队空间插入时code被抢先占用_换一个照样建出来(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:

    assert world.team("占位", code="raced").status_code == 201
    real, calls = space_codes.for_team, []

    def first_one_raced(*args: Any) -> str:
        calls.append("x")
        return "raced" if len(calls) == 1 else real(*args)

    monkeypatch.setattr(space_codes, "for_team", first_one_raced)
    made = world.team("财务")
    assert made.status_code == 201, made.text
    assert len(calls) == 2 and made.json()["code"].startswith("ws_caiwu_")


@pytest.mark.integration
def test_同名空间并发新建_各拿各的(world: World) -> None:
    from concurrent.futures import ThreadPoolExecutor

    world.personal(world.user("warm"))
    with ThreadPoolExecutor(5) as pool:
        made = list(pool.map(lambda _: world.team("并发"), range(5)))
    assert [m.status_code for m in made] == [201] * 5, [m.text for m in made]
    assert len({m.json()["code"] for m in made}) == 5


@pytest.mark.integration
def test_没收到回复再发一次_还是那一个空间(world: World) -> None:
    request = str(uuid.uuid4())
    first = world.team("财务", request_id=request)
    again = world.team("财务", request_id=request)
    assert first.status_code == 201 and again.status_code == 201, again.text
    assert first.json()["id"] == again.json()["id"] == request
    assert first.json()["code"] == again.json()["code"]
    assert world.team("另一个", request_id=request).status_code == 409

    other = world.client.post(
        "/api/v1/spaces",
        json={"name": "财务", "request_id": request},
        headers=world.auth("sc_other_" + world.tenant),
    )
    assert other.status_code == 409 and first.json()["code"] not in other.text


@pytest.mark.integration
@pytest.mark.parametrize("code", [None, "fin"])
def test_同一次新建同时发两遍_后到的拿到先建好的那个(
    world: World, monkeypatch: pytest.MonkeyPatch, code: str | None
) -> None:

    from modules.governance import spaces

    request = str(uuid.uuid4())
    extra = {"code": code} if code else {}
    first = world.team("财务", request_id=request, **extra)
    assert first.status_code == 201, first.text
    real, calls = spaces._made_before, []

    def not_yet_visible(*args: Any) -> Any:
        calls.append("x")
        return None if len(calls) == 1 else real(*args)

    monkeypatch.setattr(spaces, "_made_before", not_yet_visible)
    again = world.team("财务", request_id=request, **extra)
    assert again.status_code == 201, again.text
    assert again.json()["id"] == request and again.json()["code"] == first.json()["code"]
    assert len(calls) == 2


@pytest.mark.integration
def test_接口里明写code照旧接受(world: World) -> None:
    for code in ("fin", "asset_space"):
        made = world.team("财务部", code=code)
        assert made.status_code == 201, made.text
        assert made.json()["code"] == code
    again = world.team("另一个", code="fin")
    assert again.status_code == 409, again.text
    assert "空间编码 fin 已被使用" in again.text
    for bad in ("Fin_1", "f", "1fin", "fin__0123abcd", "fin_", "a" * 29):
        assert world.team("格式不对", code=bad).status_code == 422, bad


@pytest.mark.integration
def test_个人空间的code取自登录码(world: World) -> None:
    assert world.personal(world.user("zhang.san"))["code"] == "zhangsan"
    assert world.personal(world.user("9lives"))["code"] == "u9lives"

    assert re.fullmatch(r"u[0-9a-f]{6}", world.personal("sc_nobody_" + world.tenant)["code"])


@pytest.mark.integration
def test_个人空间不会被code撞车吞掉(world: World) -> None:

    assert world.team("Zhang San", code="zhangsan").status_code == 201
    user = world.user("zhang.san")
    space = world.personal(user)
    assert space["code"] == "zhangsan2"

    assert world.personal(user) == space


@pytest.mark.integration
def test_个人空间插入时code被抢先占用_重新分配后照样建出来(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:

    from sqlalchemy import select

    from db.authorization_models import SpaceRole

    assert world.team("占位", code="raced").status_code == 201
    real = space_codes.for_personal
    calls: list[str] = []

    def first_one_raced(*args: Any, **kwargs: Any) -> str:
        calls.append("x")
        return "raced" if len(calls) == 1 else real(*args, **kwargs)

    monkeypatch.setattr(space_codes, "for_personal", first_one_raced)
    user = world.user("lisi")
    space = world.personal(user)
    assert len(calls) == 2, calls
    assert space["code"] == "lisi"
    with world.factory() as session:
        roles = session.scalars(select(SpaceRole.id).where(SpaceRole.space_id == space["id"]))
        assert list(roles), "预置角色没种上"


@pytest.mark.integration
def test_code建好不能改_改名不影响它(world: World) -> None:
    made = world.team("财务部").json()

    def patch(revision: int, **body: Any) -> Any:
        return world.client.patch(
            f"/api/v1/spaces/{made['id']}",
            json={"expected_revision": revision, **body},
            headers=world.auth(),
        )

    renamed = patch(made["revision"], name="销售部")
    assert renamed.status_code == 200 and renamed.json()["name"] == "销售部", renamed.text
    assert renamed.json()["code"] == made["code"]
    changed = patch(renamed.json()["revision"], code="fin")
    assert changed.status_code == 409 and "不能修改" in changed.text, changed.text
    same = patch(renamed.json()["revision"], code=made["code"])
    assert same.status_code == 200 and same.json()["code"] == made["code"]


@pytest.mark.integration
def test_加长列的迁移_有长编码就不许降级_没有就来回都行() -> None:
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    from core.settings import get_settings

    migration = _migration("0232_*")
    engine = create_engine(get_settings().database_url)
    insert = text(
        "INSERT INTO workspace (id, tenant_id, name, code, kind, owner_id) "
        "VALUES (:c, 'sc_mig', 'x', :c, 'team', 'x')"
    )
    width = text(
        "SELECT character_maximum_length FROM information_schema.columns "
        "WHERE table_name = 'workspace' AND column_name = 'code'"
    )
    with engine.connect() as conn, Operations.context(MigrationContext.configure(conn)):
        conn.execute(text("UPDATE workspace SET code = left(md5(id), 12) WHERE length(code) > 12"))
        conn.execute(insert, {"c": "sa2ebd1"})
        migration.downgrade()
        assert conn.scalar(width) == 12
        migration.upgrade()
        assert conn.scalar(width) == 28
        conn.execute(insert, {"c": "ws_assetkongjian_k3f9"})
        with pytest.raises(RuntimeError, match="1 个空间的编码超过 12 位"):
            migration.downgrade()
        kept = conn.scalars(text("SELECT code FROM workspace WHERE tenant_id = 'sc_mig'"))
        assert set(kept) == {"sa2ebd1", "ws_assetkongjian_k3f9"}
        conn.rollback()
    engine.dispose()


@pytest.mark.integration
def test_空间摘要带code(world: World) -> None:
    world.team("Finance")
    world.team("财务")
    listed = world.client.get("/api/v1/spaces", headers=world.auth())
    assert listed.status_code == 200, listed.text
    assert len(listed.json()) >= 3
    assert all(re.match(SPACE_CODE_PATTERN, item["code"]) for item in listed.json())


@pytest.mark.integration
def test_没有管理权限的成员不能改code(world: World) -> None:
    made = world.team("财务部", code="fin").json()
    member = "sc_member_" + world.tenant
    world.client.get("/api/v1/spaces", headers=world.auth(member))
    added = world.client.put(
        f"/api/v1/spaces/{made['id']}/members/{member}",
        json={"actions": []},
        headers=world.auth(),
    )
    assert added.status_code == 200, added.text
    denied = world.client.patch(
        f"/api/v1/spaces/{made['id']}",
        json={"code": "hack", "expected_revision": made["revision"]},
        headers=world.auth(member),
    )
    assert denied.status_code in (403, 404), denied.text
    listed = world.client.get("/api/v1/spaces", headers=world.auth())
    mine = [s for s in listed.json() if s["id"] == made["id"]]
    assert mine and mine[0]["code"] == "fin"


@pytest.mark.integration
def test_不同租户的空间可以用同一个code(world: World) -> None:
    other = "sc_" + uuid.uuid4().hex[:12]
    world.extra_tenants.append(other)
    first = world.team("财务部", code="fin")
    second = world.client.post(
        "/api/v1/spaces",
        json={"name": "财务部", "code": "fin"},
        headers=world.auth("sc_owner_" + other, tenant=other),
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    assert first.json()["code"] == second.json()["code"] == "fin"
