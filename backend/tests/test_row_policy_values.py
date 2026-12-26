from __future__ import annotations

from uuid import uuid4

import duckdb
import pytest
from sqlalchemy import create_engine, update
from sqlalchemy.orm import Session

from core.settings import get_settings
from db.models import (
    ApiClient,
    AppUser,
    DataVersion,
    IdentityKey,
    OidcProvider,
    TableAsset,
    UserIdentity,
)
from db.row_policy_models import RowPolicy
from db.space_models import Space, SpaceMember
from modules.data_platform.storage import VersionLayout
from modules.governance import row_policy

pytestmark = pytest.mark.integration
TENANT = "default"


def write_version(root, table: TableAsset, version: str, rows: list[tuple]) -> None:
    layout = VersionLayout(root, table.id, version)
    layout.ensure_directory()
    values = ", ".join(f"('{u}', '{v}')" for u, v in rows)
    duckdb.connect().execute(
        f"COPY (SELECT * FROM (VALUES {values}) AS t(person, company)) "
        f"TO '{layout.table_path(table.table_name)}' (FORMAT PARQUET)"
    )


class Env:
    def __init__(self, session: Session, root) -> None:
        self.s, self.root = session, root
        self.tag = tag = uuid4().hex[:8]
        self.space = Space(
            id=str(uuid4()),
            tenant_id=TENANT,
            name=f"基金{tag}",
            kind="team",
            owner_id=f"owner_{tag}",
        )
        session.add(self.space)
        session.flush()
        self.users: dict[str, AppUser] = {}
        for key, code, email, name, enabled in (
            ("zhang", f"zhangsan{tag}", f"ZhangSan{tag}@x.com", f"张三{tag}", True),
            ("li", f"lisi{tag}", f"lisi{tag}@x.com", f"李四{tag}", True),
            ("wang1", f"wang1{tag}", None, f"王五{tag}", True),
            ("wang2", f"wang2{tag}", None, f"王五{tag}", True),
            ("gone", f"gone{tag}", None, f"离职{tag}", False),
        ):
            user = AppUser(
                id=str(uuid4()),
                tenant_id=TENANT,
                code=code,
                email=email,
                display_name=name,
                enabled=enabled,
            )
            session.add(user)
            self.users[key] = user
        self.table = TableAsset(
            id=f"perm_{tag}",
            tenant_id=TENANT,
            name="权限表",
            table_name=f"perm_{tag}",
            primary_key=["person", "company"],
            columns=[
                {"column": "person", "type": "string", "nullable": False},
                {"column": "company", "type": "string", "nullable": False},
            ],
            space_id=self.space.id,
        )
        session.add(self.table)
        session.flush()
        session.add(SpaceMember(space_id=self.space.id, user_id=self.users["zhang"].id, actions=[]))
        session.flush()
        self.versions = 0

    def publish(self, rows: list[tuple]) -> None:
        self.versions += 1
        version = f"v{self.versions}"
        self.s.execute(
            update(DataVersion)
            .where(DataVersion.source_id == self.table.id)
            .values(is_current=False)
        )
        self.s.add(
            DataVersion(
                source_id=self.table.id,
                version_id=version,
                path=str(self.root),
                status="ready",
                is_current=True,
            )
        )
        self.s.flush()
        write_version(self.root, self.table, version, rows)

    def policy(self, match: str = "code", user_column: str = "person") -> RowPolicy:
        policy = RowPolicy(
            id=f"rp_{uuid4().hex[:8]}",
            tenant_id=TENANT,
            space_id=self.space.id,
            name="基金权限",
            dataset_id=self.table.id,
            user_column=user_column,
            user_match=match,
            value_column="company",
            created_by="t",
            updated_by="t",
        )
        self.s.add(policy)
        self.s.flush()
        return policy

    def values(self, policy: RowPolicy, who: str, actor_type: str = "user"):
        actor = self.users[who].id if actor_type == "user" else who
        return row_policy.values_for(
            self.s, policy, tenant=TENANT, actor=actor, actor_type=actor_type
        )


@pytest.fixture
def env(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_ROOT", str(tmp_path))
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    with (
        engine.connect() as connection,
        connection.begin() as transaction,
        Session(connection, info={"tenant_id": TENANT}) as session,
    ):
        yield Env(session, tmp_path)
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()


def test_按工号匹配_大小写和空格不影响(env: Env) -> None:
    t = env.tag
    env.publish([(f" ZhangSan{t} ", "C1"), (f"zhangsan{t}", "C2"), (f"lisi{t}", "C3")])
    policy = env.policy("code")
    assert env.values(policy, "zhang") == {"C1", "C2"}
    assert env.values(policy, "li") == {"C3"}


def test_按邮箱匹配(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}@X.COM", "C1")])
    assert env.values(env.policy("email"), "zhang") == {"C1"}


def test_姓名重名的一行谁都不给(env: Env) -> None:
    t = env.tag
    env.publish([(f"王五{t}", "C9"), (f"张三{t}", "C1")])
    policy = env.policy("name")
    assert env.values(policy, "wang1") == frozenset()
    assert env.values(policy, "wang2") == frozenset()
    assert env.values(policy, "zhang") == {"C1"}


def test_星号是全部(env: Env) -> None:
    t = env.tag
    env.publish([(f"lisi{t}", "*"), (f"lisi{t}", "C3")])
    assert env.values(env.policy(), "li") == row_policy.ALL_VALUES


def test_不在表里的人和停用账号没有权限(env: Env) -> None:
    t = env.tag
    env.publish([(f"gone{t}", "C1")])
    policy = env.policy()
    assert env.values(policy, "gone") == frozenset()
    assert env.values(policy, "li") == frozenset()


def test_列不存在时一律当没有权限(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    policy = env.policy(user_column="工号")
    assert env.values(policy, "zhang") == frozenset()
    assert "工号" in (row_policy.report(env.s, policy).problem or "")


def test_没有落地版本时没有权限(env: Env) -> None:
    policy = env.policy()
    assert env.values(policy, "zhang") == frozenset()
    assert row_policy.report(env.s, policy).problem


def test_换了新版本立即按新版本算(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    policy = env.policy()
    assert env.values(policy, "zhang") == {"C1"}
    env.publish([(f"zhangsan{t}", "C2")])
    assert env.values(policy, "zhang") == {"C2"}


def test_接口客户端按_client_id_当工号匹配(env: Env) -> None:
    client_id = f"etl_{env.tag}"
    env.s.add(ApiClient(name="ETL", client_id=client_id, client_secret_hash="x", enabled=True))
    env.s.flush()
    env.publish([(client_id, "C5")])
    assert env.values(env.policy("code"), client_id, actor_type="client") == {"C5"}
    assert env.values(env.policy("email"), client_id, actor_type="client") == frozenset()


def test_匹配报告(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1"), (f"lisi{t}", "C2"), ("查无此人", "C3"), (f"lisi{t}", " ")])
    report = row_policy.report(env.s, env.policy())
    assert (report.rows, report.effective_rows, report.people, report.unmatched_total) == (
        4,
        2,
        2,
        2,
    )
    assert [(u.row, u.reason) for u in report.unmatched] == [(3, "no_account"), (4, "blank")]
    assert report.not_members == [f"李四{t}"]
    assert report.not_members_total == 1


def test_匹配报告_按人列出对上的人和各自的值(env: Env) -> None:

    t = env.tag
    env.publish(
        [(f"zhangsan{t}", "C1"), (f"ZhangSan{t}", "C2"), (f"zhangsan{t}", "C1"), (f"lisi{t}", "C3")]
    )
    report = row_policy.report(env.s, env.policy())
    got = {p.name: (p.values, p.member) for p in report.matched}
    assert got == {f"张三{t}": (["C1", "C2"], True), f"李四{t}": (["C3"], False)}


def test_匹配报告_没对上的按人合并(env: Env) -> None:
    t = env.tag
    env.publish([("查无此人", "C1"), (" 查无此人 ", "C2"), ("查无此人", "C1"), (f"lisi{t}", " ")])
    report = row_policy.report(env.s, env.policy())
    got = [(p.user, p.reason, p.rows, p.first_row, p.values) for p in report.unmatched_people]
    assert got == [("lisi" + t, "blank", 1, 4, []), ("查无此人", "no_account", 3, 1, ["C1", "C2"])]
    assert report.unmatched_people_total == 2


KEY = "emp"
EMAIL_PREFIX = {"claim": "email", "take": "before_at"}


def add_key(env: Env, key_id: str = KEY, *, default: bool = False) -> None:
    env.s.add(
        IdentityKey(
            tenant_id=TENANT,
            id=key_id,
            name="工号",
            is_default=default,
            created_by="t",
            updated_by="t",
        )
    )
    env.s.flush()


def hold(env: Env, who: str, value: str) -> None:

    env.users[who].manual_keys = {**env.users[who].manual_keys, KEY: value}
    env.s.flush()


def sso_value(env: Env, who: str, value: str) -> None:

    provider = OidcProvider(
        id=f"p_{env.tag}_{who}",
        tenant_id=TENANT,
        display_name="企业登录",
        issuer=f"https://idp.{env.tag}.example.com",
        client_id="c",
        client_secret_enc="x",
        key_map={KEY: EMAIL_PREFIX},
    )
    env.s.add(provider)
    env.s.flush()
    env.s.add(
        UserIdentity(
            id=str(uuid4()),
            tenant_id=TENANT,
            user_id=env.users[who].id,
            provider_id=provider.id,
            issuer=provider.issuer,
            subject=f"sub_{uuid4().hex}",
            keys={KEY: {"value": value, "rule": EMAIL_PREFIX}},
        )
    )
    env.s.flush()


def test_权限键规则按键值匹配_大小写不影响(env: Env) -> None:
    add_key(env)
    hold(env, "li", "li.si")
    env.publish([("Li.Si", "公司A"), (f"lisi{env.tag}", "内置工号不认")])
    policy = env.policy(KEY)
    assert env.values(policy, "li") == {"公司A"}

    assert env.values(policy, "zhang") == frozenset()


def test_权限键下账号自己冲突就没有(env: Env) -> None:
    add_key(env)
    hold(env, "li", "li.si")
    sso_value(env, "li", "li.si2")
    env.publish([("li.si", "公司A"), ("li.si2", "公司B")])
    assert env.values(env.policy(KEY), "li") == frozenset()


def test_权限键下两个账号同值双方都没有(env: Env) -> None:
    add_key(env)
    hold(env, "li", "same")
    hold(env, "zhang", "SAME")
    env.publish([("same", "公司A")])
    policy = env.policy(KEY)
    assert env.values(policy, "li") == frozenset()
    assert env.values(policy, "zhang") == frozenset()


def test_权限键下停用账号不参与重复(env: Env) -> None:
    add_key(env)
    hold(env, "li", "same")
    hold(env, "gone", "same")
    env.publish([("same", "公司A")])
    assert env.values(env.policy(KEY), "li") == {"公司A"}
    assert env.values(env.policy(KEY), "gone") == frozenset()


def test_权限键下接口客户端没有值(env: Env) -> None:
    add_key(env)
    client_id = f"etl_{env.tag}"
    env.s.add(ApiClient(name="ETL", client_id=client_id, client_secret_hash="x", enabled=True))
    env.s.flush()
    env.publish([(client_id, "C5")])
    assert env.values(env.policy(KEY), client_id, actor_type="client") == frozenset()


def test_规则引用的键已不存在时当没有(env: Env) -> None:
    hold(env, "li", "li.si")
    env.publish([("li.si", "公司A")])
    assert env.values(env.policy(KEY), "li") == frozenset()


def test_权限键的报告里冲突与重复分开列(env: Env) -> None:
    add_key(env)
    hold(env, "li", "li.si")
    sso_value(env, "li", "li.si2")
    hold(env, "zhang", "twin")
    hold(env, "wang1", "twin")
    hold(env, "wang2", "solo")
    env.publish([("li.si", "A"), ("twin", "B"), ("solo", "C"), ("nobody", "D"), ("li.si2", " ")])
    report = row_policy.report(env.s, env.policy(KEY))
    assert [(u.row, u.reason) for u in report.unmatched] == [
        (1, "conflict"),
        (2, "duplicate"),
        (4, "no_account"),
        (5, "blank"),
    ]
    assert (report.effective_rows, report.people) == (1, 1)


def test_内置匹配的报告不会出现冲突或重复(env: Env) -> None:
    t = env.tag
    env.publish([(f"王五{t}", "C9"), (f"张三{t}", "C1")])
    report = row_policy.report(env.s, env.policy("name"))
    assert [(u.row, u.reason) for u in report.unmatched] == [(1, "ambiguous_name")]
    assert report.effective_rows == 1


def test_权限键的列推荐按键值算命中率(env: Env) -> None:
    add_key(env)
    hold(env, "li", "li.si")
    hold(env, "zhang", "zhang.san")
    env.publish([("li.si", "A"), ("zhang.san", "B"), ("nobody", "C"), ("x", "D")])
    suggested = row_policy.suggest_columns(env.s, env.table)
    hits = {(m.column, m.user_match): m.hit_rate for m in suggested.user}
    assert hits[("person", KEY)] == 0.5
    assert ("company", KEY) not in hits
    assert suggested.user[0].user_match == KEY


def test_规则的租户和账号的租户对不上时自定义键没有值(env: Env) -> None:

    add_key(env)
    hold(env, "li", "li.si")
    foreign = RowPolicy(
        id=f"rp_{env.tag}",
        tenant_id=f"other_{env.tag}",
        space_id=None,
        name="别人家的规则",
        dataset_id=env.table.id,
        user_column="person",
        user_match=KEY,
        value_column="company",
        created_by="t",
        updated_by="t",
    )
    assert (
        row_policy.identity_key(
            env.s, foreign, tenant=TENANT, actor=env.users["li"].id, actor_type="user"
        )
        is None
    )
