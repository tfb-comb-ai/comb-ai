from __future__ import annotations

from uuid import uuid4

import pytest
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.settings import get_settings
from db.models import AppUser, IdentityKey, OidcProvider, UserIdentity
from db.row_policy_models import RowPolicy
from modules.governance import identity_keys, row_policy

pytestmark = pytest.mark.integration
TENANT = "default"


@pytest.fixture
def conn():

    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        yield connection
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()


def session_of(connection, tenant: str = TENANT) -> Session:

    return Session(connection, info={"tenant_id": tenant}, join_transaction_mode="create_savepoint")


def key(tag: str, name: str = "邮箱前缀", *, default: bool = False, id: str | None = None):
    return IdentityKey(
        id=id or f"k_{tag}",
        name=name,
        is_default=default,
        created_by="t",
        updated_by="t",
    )


def test_identity_key_schema(conn) -> None:
    tag = uuid4().hex[:8]
    with session_of(conn) as s:
        s.add(key(tag, default=True, id=f"a_{tag}"))
        s.flush()

        s.add(key(tag, "工号", default=True, id=f"b_{tag}"))
        with pytest.raises(IntegrityError), s.begin_nested():
            s.flush()

    with session_of(conn) as s:
        s.add_all([key(tag, id=f"c_{tag}"), key(tag, id=f"d_{tag}")])
        s.flush()
        saved = s.get(IdentityKey, (TENANT, f"c_{tag}"))
        assert saved is not None
        assert saved.tenant_id == TENANT
        assert saved.is_default is False
        assert saved.created_at is not None and saved.updated_at is not None

        policy = RowPolicy(
            id=f"rp_{tag}",
            tenant_id=TENANT,
            space_id=None,
            name="工号权限",
            dataset_id="perm",
            user_column="person",
            user_match="emp_no",
            value_column="company",
            created_by="t",
            updated_by="t",
        )
        s.add(policy)
        s.flush()
        s.expire(policy)
        assert policy.user_match == "emp_no"


def test_identity_key_default_is_per_tenant(conn) -> None:

    tag = uuid4().hex[:8]
    with session_of(conn, TENANT) as s:
        s.add(key(tag, default=True, id=f"same_{tag}"))
        s.commit()
    with session_of(conn, f"other_{tag}") as s:
        s.add(key(tag, default=True, id=f"same_{tag}"))
        s.flush()
        assert s.scalar(select(IdentityKey)) is not None


def test_identity_key_is_tenant_owned(conn) -> None:

    tag = uuid4().hex[:8]
    with session_of(conn, TENANT) as s:
        s.add(key(tag, id=f"mine_{tag}"))
        s.flush()
        assert s.get(IdentityKey, (TENANT, f"mine_{tag}")) is not None
        s.commit()
    with session_of(conn, f"other_{tag}") as s:
        assert s.scalars(select(IdentityKey).where(IdentityKey.id == f"mine_{tag}")).all() == []


def test_key_columns_default_to_empty_objects(conn) -> None:

    tag = uuid4().hex[:8]
    with session_of(conn) as s:
        provider = OidcProvider(
            id=f"p_{tag}",
            tenant_id=TENANT,
            display_name="企业登录",
            issuer="https://idp.example.com",
            client_id="c",
            client_secret_enc="x",
        )
        user = AppUser(id=str(uuid4()), tenant_id=TENANT, code=f"u{tag}")
        s.add_all([provider, user])
        s.flush()
        identity = UserIdentity(
            id=str(uuid4()),
            tenant_id=TENANT,
            user_id=user.id,
            provider_id=provider.id,
            issuer=provider.issuer,
            subject=f"sub_{tag}",
        )
        s.add(identity)
        s.flush()
        for row in (provider, user, identity):
            s.refresh(row)
        assert provider.key_map == {}
        assert user.manual_keys == {}
        assert identity.keys == {}


EMAIL_PREFIX = {"claim": "email", "take": "before_at"}
EMPLOYEE_ID = {"claim": "employeeId", "take": "whole"}


def test_derive_before_at_takes_text_before_the_at_sign() -> None:
    assert identity_keys.derive(EMAIL_PREFIX, {"email": " Zhang.San2@corp.com "}) == "Zhang.San2"


def test_derive_before_at_without_at_sign_takes_the_whole_value() -> None:
    assert identity_keys.derive(EMAIL_PREFIX, {"email": "zhangsan"}) == "zhangsan"


def test_derive_whole_keeps_the_value_as_is() -> None:
    rule = {"claim": "email", "take": "whole"}
    assert identity_keys.derive(rule, {"email": "Zhang.San@corp.com"}) == "Zhang.San@corp.com"


def test_derive_missing_claim_is_none() -> None:
    assert identity_keys.derive(EMAIL_PREFIX, {"name": "张三"}) is None
    assert identity_keys.derive(EMAIL_PREFIX, {"email": None}) is None


def test_derive_number_claim_becomes_text() -> None:

    assert identity_keys.derive(EMPLOYEE_ID, {"employeeId": 10023}) == "10023"
    assert identity_keys.derive(EMPLOYEE_ID, {"employeeId": 10023.0}) == "10023"


@pytest.mark.parametrize(
    "value",
    [["10023"], {"id": "10023"}, True, False, "", "   ", float("nan"), float("inf"), 1.5, b"1"],
)
def test_derive_not_a_clean_scalar_is_none(value) -> None:

    assert identity_keys.derive(EMPLOYEE_ID, {"employeeId": value}) is None


def test_derive_before_at_with_nothing_before_the_at_sign_is_none() -> None:
    assert identity_keys.derive(EMAIL_PREFIX, {"email": "@corp.com"}) is None
    assert identity_keys.derive(EMAIL_PREFIX, {"email": "  @corp.com"}) is None


def test_derive_before_at_with_two_at_signs_is_none() -> None:

    assert identity_keys.derive(EMAIL_PREFIX, {"email": "a@b@corp.com"}) is None


def test_derive_unknown_rule_is_none() -> None:
    userinfo = {"email": "a@corp.com"}
    assert identity_keys.derive({"claim": "email", "take": "regex"}, userinfo) is None
    assert identity_keys.derive({"claim": "email"}, userinfo) is None
    assert identity_keys.derive({"take": "whole"}, userinfo) is None


def test_normalize_moved_without_changing_behaviour() -> None:
    assert row_policy.normalize is identity_keys.normalize
    assert identity_keys.normalize("  Zhang.San ") == "zhang.san"
    assert identity_keys.normalize(None) == ""
    assert identity_keys.normalize(10023) == "10023"
    assert identity_keys.normalize("Straße") == "strasse"


def make_provider(tenant: str, tag: str, name: str, key_map: dict, *, enabled: bool = True):
    return OidcProvider(
        id=f"p_{tag}_{name}",
        tenant_id=tenant,
        display_name=f"登录 {name}",
        issuer=f"https://{name}.{tag}.example.com",
        client_id="c",
        client_secret_enc="x",
        key_map=key_map,
        enabled=enabled,
    )


def make_user(
    tenant: str, tag: str, name: str, *, enabled: bool = True, manual: dict | None = None
):
    return AppUser(
        id=str(uuid4()),
        tenant_id=tenant,
        code=f"{name}_{tag}",
        enabled=enabled,
        manual_keys=manual or {},
    )


def make_identity(user: AppUser, provider: OidcProvider, keys: dict) -> UserIdentity:
    return UserIdentity(
        id=str(uuid4()),
        tenant_id=user.tenant_id,
        user_id=user.id,
        provider_id=provider.id,
        issuer=provider.issuer,
        subject=f"sub_{uuid4().hex}",
        keys=keys,
    )


def stamped(value: str, rule: dict = EMAIL_PREFIX) -> dict:
    return {"emp": {"value": value, "rule": rule}}


@pytest.fixture
def world(conn):

    tag = uuid4().hex[:8]
    tenant = f"t_{tag}"
    with session_of(conn, tenant) as s:
        s.add(key(tag, id="emp"))
        providers = {n: make_provider(tenant, tag, n, {"emp": EMAIL_PREFIX}) for n in ("a", "b")}
        s.add_all(providers.values())
        s.flush()

        class World:
            pass

        w = World()
        w.session, w.tenant, w.tag, w.providers = s, tenant, tag, providers  # type: ignore[attr-defined]

        def add_user(name: str, *, enabled: bool = True, manual: dict | None = None):
            user = make_user(tenant, tag, name, enabled=enabled, manual=manual)
            s.add(user)
            s.flush()
            return user

        def link(user: AppUser, provider_name: str, keys: dict):
            row = make_identity(user, providers[provider_name], keys)
            s.add(row)
            s.flush()
            return row

        w.add_user, w.link = add_user, link  # type: ignore[attr-defined]

        def resolve(user: AppUser, key_id: str = "emp"):

            identity_keys.clear_holder_cache()
            return identity_keys.resolve(s, tenant, user, key_id)

        w.resolve = resolve  # type: ignore[attr-defined]
        yield w


def test_stamp_writes_value_and_the_rule_it_was_computed_with(world) -> None:
    provider = make_provider(
        world.tenant, world.tag, "s", {"emp": EMAIL_PREFIX, "no": EMPLOYEE_ID, "gone": EMPLOYEE_ID}
    )
    out = identity_keys.stamp(provider, {"email": "Zhang.San@corp.com", "employeeId": None})
    assert out == {"emp": {"value": "Zhang.San", "rule": EMAIL_PREFIX}}


def test_stamp_without_key_map_is_empty(world) -> None:
    provider = make_provider(world.tenant, world.tag, "s", {})
    assert identity_keys.stamp(provider, {"email": "a@corp.com"}) == {}


def test_stamp_skips_malformed_rules(world) -> None:
    provider = make_provider(
        world.tenant, world.tag, "s", {"emp": "email", "x": None, "y": {"claim": "email"}}
    )
    assert identity_keys.stamp(provider, {"email": "a@corp.com"}) == {}


def test_one_identity_value_resolves(world) -> None:
    user = world.add_user("u1")
    world.link(user, "a", stamped("zhang.san"))
    assert world.resolve(user) == ("ok", "zhang.san")


def test_resolved_value_is_normalized_but_candidates_keep_comparison_form(world) -> None:
    user = world.add_user("u1")
    world.link(user, "a", stamped(" Zhang.San "))
    assert world.resolve(user) == ("ok", "zhang.san")
    assert identity_keys.candidates(world.session, user, "emp") == {"zhang.san"}


def test_no_value_is_none(world) -> None:
    user = world.add_user("u1")
    assert world.resolve(user) == ("none", None)
    world.link(user, "a", {})
    assert world.resolve(user) == ("none", None)


def test_two_identities_with_same_value_after_normalize_is_ok(world) -> None:
    user = world.add_user("u1")
    world.link(user, "a", stamped("zhang.san"))
    world.link(user, "b", stamped("ZHANG.SAN"))
    assert world.resolve(user) == ("ok", "zhang.san")


def test_two_identities_with_different_values_conflict(world) -> None:
    user = world.add_user("u1")
    world.link(user, "a", stamped("zhang.san"))
    world.link(user, "b", stamped("zhang.san2"))
    assert world.resolve(user) == ("conflict", None)


def test_manual_value_alone_is_ok(world) -> None:
    user = world.add_user("u1", manual={"emp": " X "})
    assert world.resolve(user) == ("ok", "x")


def test_manual_value_differing_from_identity_value_conflicts(world) -> None:
    user = world.add_user("u1", manual={"emp": "x"})
    world.link(user, "a", stamped("y"))
    assert world.resolve(user) == ("conflict", None)


def test_manual_value_equal_to_identity_value_is_ok(world) -> None:
    user = world.add_user("u1", manual={"emp": "ZHANG.SAN"})
    world.link(user, "a", stamped("zhang.san"))
    assert world.resolve(user) == ("ok", "zhang.san")


def test_blank_values_do_not_count(world) -> None:
    user = world.add_user("u1", manual={"emp": "   "})
    world.link(user, "a", stamped("zhang.san"))
    assert world.resolve(user) == ("ok", "zhang.san")


def test_value_in_another_accounts_candidates_makes_both_sides_lose_it(world) -> None:

    a = world.add_user("a")
    b = world.add_user("b")
    world.link(a, "a", stamped("x"))
    world.link(a, "b", stamped("y"))
    world.link(b, "a", stamped("x"))
    assert world.resolve(a) == ("conflict", None)
    assert world.resolve(b) == ("duplicate", None)


def test_two_enabled_accounts_with_the_same_value_are_both_duplicate(world) -> None:
    a = world.add_user("a")
    b = world.add_user("b")
    world.link(a, "a", stamped("Zhang.San"))
    world.link(b, "a", stamped("zhang.san"))
    assert world.resolve(a) == ("duplicate", None)
    assert world.resolve(b) == ("duplicate", None)


def test_duplicate_through_manual_value(world) -> None:
    a = world.add_user("a", manual={"emp": "zhang.san"})
    b = world.add_user("b")
    world.link(b, "a", stamped("zhang.san"))
    assert world.resolve(a) == ("duplicate", None)
    assert world.resolve(b) == ("duplicate", None)


def test_disabled_account_with_the_same_value_does_not_count_as_duplicate(world) -> None:
    a = world.add_user("a")
    old = world.add_user("old")
    world.link(a, "a", stamped("zhang.san"))
    world.link(old, "a", stamped("zhang.san"))
    assert world.resolve(a) == ("duplicate", None)
    old.enabled = False
    world.session.flush()
    assert world.resolve(a) == ("ok", "zhang.san")

    assert world.resolve(old) == ("none", None)

    old.enabled = True
    world.session.flush()
    assert world.resolve(a) == ("duplicate", None)


def test_disabled_provider_value_does_not_count(world) -> None:
    user = world.add_user("u1")
    world.link(user, "a", stamped("zhang.san"))
    world.providers["a"].enabled = False
    world.session.flush()
    assert world.resolve(user) == ("none", None)


def test_deleted_provider_value_does_not_count(world) -> None:
    user = world.add_user("u1")
    world.link(user, "a", stamped("zhang.san"))
    world.session.delete(world.providers["a"])
    world.session.flush()
    assert world.resolve(user) == ("none", None)


def test_changed_rule_invalidates_the_stored_value(world) -> None:
    user = world.add_user("u1")
    world.link(user, "a", stamped("zhang.san"))
    world.providers["a"].key_map = {"emp": {"claim": "upn", "take": "before_at"}}
    world.session.flush()
    assert world.resolve(user) == ("none", None)

    world.providers["a"].key_map = {"emp": EMAIL_PREFIX}
    world.session.flush()
    assert world.resolve(user) == ("ok", "zhang.san")


def test_rule_changed_only_in_take_invalidates_the_stored_value(world) -> None:
    user = world.add_user("u1")
    world.link(user, "a", stamped("zhang.san"))
    world.providers["a"].key_map = {"emp": {"claim": "email", "take": "whole"}}
    world.session.flush()
    assert world.resolve(user) == ("none", None)


def test_rule_removed_from_key_map_invalidates_the_stored_value(world) -> None:
    user = world.add_user("u1")
    world.link(user, "a", stamped("zhang.san"))
    world.providers["a"].key_map = {}
    world.session.flush()
    assert world.resolve(user) == ("none", None)


def test_invalid_identity_does_not_affect_the_others(world) -> None:

    user = world.add_user("u1")
    world.link(user, "a", stamped("zhang.san2"))
    world.link(user, "b", stamped("zhang.san"))
    assert world.resolve(user) == ("conflict", None)
    world.providers["a"].enabled = False
    world.session.flush()
    assert world.resolve(user) == ("ok", "zhang.san")


def test_invalid_identity_value_does_not_make_others_duplicate(world) -> None:
    a = world.add_user("a")
    b = world.add_user("b")
    world.link(a, "a", stamped("zhang.san"))
    world.link(b, "a", stamped("zhang.san"))
    world.providers["a"].enabled = False
    world.session.flush()
    assert world.resolve(a) == ("none", None)
    assert world.resolve(b) == ("none", None)


def test_stored_value_that_is_not_text_is_ignored(world) -> None:
    user = world.add_user("u1", manual={"emp": 123})
    world.link(user, "a", {"emp": {"value": ["zhang.san"], "rule": EMAIL_PREFIX}})
    world.link(user, "b", {"emp": "zhang.san"})
    assert world.resolve(user) == ("none", None)


def test_identity_of_a_provider_in_another_tenant_does_not_count(conn, world) -> None:
    other = f"o_{world.tag}"
    foreign = make_provider(other, world.tag, "x", {"emp": EMAIL_PREFIX})
    world.session.add(foreign)
    user = world.add_user("u1")
    row = make_identity(user, foreign, stamped("zhang.san"))
    world.session.add(row)
    world.session.flush()
    assert world.resolve(user) == ("none", None)


def test_same_value_in_another_tenant_is_not_a_duplicate(world) -> None:
    a = world.add_user("a")
    world.link(a, "a", stamped("zhang.san"))
    stranger = make_user(f"o_{world.tag}", world.tag, "b", manual={"emp": "zhang.san"})
    world.session.add(stranger)
    world.session.flush()
    assert world.resolve(a) == ("ok", "zhang.san")


def test_account_of_another_tenant_or_an_undefined_key_resolves_to_none(world) -> None:
    user = world.add_user("u1")
    world.link(user, "a", stamped("zhang.san"))
    assert identity_keys.resolve(world.session, f"o_{world.tag}", user, "emp") == ("none", None)

    user.manual_keys = {"gone": "x"}
    world.session.flush()
    assert world.resolve(user, "gone") == ("none", None)


def test_index_lists_enabled_accounts_per_normalized_value(world) -> None:
    a = world.add_user("a")
    b = world.add_user("b", manual={"emp": "ZHANG.SAN"})
    c = world.add_user("c")
    off = world.add_user("off", enabled=False)
    world.link(a, "a", stamped("zhang.san"))
    world.link(a, "b", stamped("li.si"))
    world.link(c, "a", stamped("wang.wu"))
    world.link(off, "a", stamped("wang.wu"))
    got = identity_keys.index(world.session, world.tenant, "emp")
    assert {value: sorted(u.id for u in users) for value, users in got.items()} == {
        "zhang.san": sorted([a.id, b.id]),
        "li.si": [a.id],
        "wang.wu": [c.id],
    }


def test_index_of_an_undefined_key_is_empty(world) -> None:
    user = world.add_user("u1", manual={"gone": "x"})
    assert user.id
    assert identity_keys.index(world.session, world.tenant, "gone") == {}


@pytest.fixture
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(identity_keys, "_clock", lambda: now[0])
    return now


@pytest.fixture
def scans(monkeypatch):

    calls: list[tuple[str, str]] = []
    real = identity_keys._holders

    def counting(session, tenant, key_id):
        calls.append((tenant, key_id))
        return real(session, tenant, key_id)

    monkeypatch.setattr(identity_keys, "_holders", counting)
    return calls


def fresh(world) -> None:

    identity_keys.clear_holder_cache()


def test_holder_scan_is_cached_for_ten_seconds(world, clock, scans) -> None:
    a = world.add_user("a")
    b = world.add_user("b")
    world.link(a, "a", stamped("x"))
    world.link(b, "a", stamped("y"))
    fresh(world)
    for who in (a, b, a, b):
        assert identity_keys.resolve(world.session, world.tenant, who, "emp")[0] == "ok"
    assert len(scans) == 1
    clock[0] += 9.9
    identity_keys.resolve(world.session, world.tenant, a, "emp")
    assert len(scans) == 1
    clock[0] += 0.2
    identity_keys.resolve(world.session, world.tenant, a, "emp")
    assert len(scans) == 2


def test_actor_own_value_is_never_cached(world, clock, scans) -> None:

    a = world.add_user("a", manual={"emp": "x"})
    b = world.add_user("b")
    world.link(b, "a", stamped("y"))
    fresh(world)
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("ok", "x")
    world.link(a, "a", stamped("x2"))
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("conflict", None)
    a.manual_keys = {"emp": "y"}
    world.session.flush()
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("conflict", None)
    world.session.delete(
        world.session.scalars(select(UserIdentity).where(UserIdentity.user_id == a.id)).one()
    )
    world.session.flush()

    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("duplicate", None)
    assert len(scans) == 1


def test_duplicate_state_lags_by_at_most_the_ttl(world, clock, scans) -> None:

    a = world.add_user("a")
    world.link(a, "a", stamped("x"))
    fresh(world)
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("ok", "x")
    b = world.add_user("b")
    world.link(b, "a", stamped("x"))
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("ok", "x")
    assert identity_keys.resolve(world.session, world.tenant, b, "emp") == ("duplicate", None)
    clock[0] += 10.0
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("duplicate", None)


def test_clear_holder_cache_forces_a_fresh_scan(world, clock, scans) -> None:
    a = world.add_user("a")
    world.link(a, "a", stamped("x"))
    fresh(world)
    identity_keys.resolve(world.session, world.tenant, a, "emp")
    identity_keys.clear_holder_cache()
    identity_keys.resolve(world.session, world.tenant, a, "emp")
    assert len(scans) == 2
    identity_keys.clear_holder_cache("somebody_else")
    identity_keys.resolve(world.session, world.tenant, a, "emp")
    assert len(scans) == 2
    identity_keys.clear_holder_cache(world.tenant)
    identity_keys.resolve(world.session, world.tenant, a, "emp")
    assert len(scans) == 3


def test_holder_cache_is_keyed_by_tenant_and_key(world, clock, scans) -> None:

    a = world.add_user("a")
    world.link(a, "a", stamped("x"))
    other = f"o_{world.tag}"
    with session_of(world.session.get_bind(), other) as s:
        s.add(key(world.tag, id="emp"))
        stranger = make_user(other, world.tag, "z", manual={"emp": "x"})
        s.add(stranger)
        s.flush()
        fresh(world)
        assert identity_keys.resolve(s, other, stranger, "emp") == ("ok", "x")
        assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("ok", "x")
    assert {tenant for tenant, _ in scans} == {other, world.tenant}


def test_admin_edits_in_this_process_do_not_wait_for_the_ttl(world, clock, scans) -> None:

    a = world.add_user("a", manual={"emp": "x"})
    b = world.add_user("b")
    fresh(world)
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("ok", "x")
    identity_keys.set_manual(world.session, b, "emp", "x")
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("duplicate", None)
    identity_keys.set_manual(world.session, b, "emp", None)
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("ok", "x")


def test_account_detail_view_reads_the_holders_fresh(world, clock, scans) -> None:

    a = world.add_user("a")
    world.link(a, "a", stamped("x"))
    fresh(world)
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("ok", "x")
    b = world.add_user("b")
    world.link(b, "a", stamped("x"))
    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == (
        "ok",
        "x",
    )
    (row,) = identity_keys.user_keys(world.session, a)
    assert row.state == "duplicate"

    assert identity_keys.resolve(world.session, world.tenant, a, "emp") == ("duplicate", None)


def test_expired_entries_are_dropped_when_another_is_stored(world, clock) -> None:
    a = world.add_user("a")
    world.link(a, "a", stamped("x"))
    fresh(world)
    identity_keys.resolve(world.session, world.tenant, a, "emp")
    assert (world.tenant, "emp") in identity_keys._holder_cache
    clock[0] += 60
    other = world.add_user("b", manual={"other": "y"})
    world.session.add(key(world.tag, id="other"))
    world.session.flush()
    identity_keys.resolve(world.session, world.tenant, other, "other")
    assert (world.tenant, "emp") not in identity_keys._holder_cache


def test_holder_scan_has_no_per_user_bind_list(world) -> None:

    for number in range(40):
        user = world.add_user(f"u{number}")
        world.link(user, "a", stamped(f"v{number}"))
    sizes: list[int] = []
    connection = world.session.get_bind()

    def watch(conn, cursor, statement, parameters, context, executemany):
        sizes.append(len(parameters))

    event.listen(connection, "before_cursor_execute", watch)
    try:
        assert len(identity_keys.index(world.session, world.tenant, "emp")) == 40
    finally:
        event.remove(connection, "before_cursor_execute", watch)
    assert sizes and max(sizes) <= 12, sizes
