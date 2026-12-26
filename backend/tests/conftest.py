from __future__ import annotations

import os
import pathlib
import secrets
from typing import Any

import pytest

os.environ.setdefault("DEV_SKIP_AUTH", "false")
os.environ.setdefault("JWT_SIGNING_KEYS", secrets.token_urlsafe(48))
os.environ.setdefault("LOG_LEVEL", "WARNING")


os.environ.setdefault("SHUZI_ERROR_LOG", "0")


os.environ.setdefault("CUBEJS_API_SECRET", secrets.token_urlsafe(32))

if not os.environ.get("SECRET_ENCRYPTION_KEY"):
    from cryptography.fernet import Fernet

    os.environ["SECRET_ENCRYPTION_KEY"] = Fernet.generate_key().decode()


os.environ.setdefault("SHUZI_TEST_MODE", "1")

os.environ.setdefault("ALERT_WATCH_SECONDS", "0")


def _envfile_url() -> str | None:

    from pathlib import Path

    from dotenv import dotenv_values

    env = Path(__file__).resolve().parents[1] / ".env"
    return dotenv_values(env).get("DATABASE_URL") if env.is_file() else None


def _devdb_url() -> str | None:

    import socket

    from scripts.devdb import DBPORT, url

    with socket.socket() as probe:
        probe.settimeout(1.0)
        if probe.connect_ex(("127.0.0.1", int(DBPORT))) != 0:
            return None
    return url()


def _resolve_url() -> str | None:

    return os.environ.get("DATABASE_URL") or _envfile_url() or _devdb_url()


def _isolate_database() -> None:

    raw = _resolve_url()
    if not raw:
        return
    from sqlalchemy.engine import make_url

    url = make_url(raw)
    name = url.database
    worker = os.environ.get("PYTEST_XDIST_WORKER")
    if not name or (name.endswith("_test") and not worker):
        return
    base = name if name.endswith("_test") else f"{name}_test"

    target = f"{base[: -len('_test')]}_{worker}_test" if worker else base
    os.environ["DATABASE_URL"] = url.set(database=target).render_as_string(hide_password=False)

    from sqlalchemy import create_engine, text

    admin = create_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as conn:
            exists = conn.execute(
                text("SELECT 1 FROM pg_database WHERE datname = :n"), {"n": target}
            ).first()
            if not exists and worker:
                try:
                    conn.execute(text(f'CREATE DATABASE "{target}" TEMPLATE "{base}"'))
                    exists = True
                except Exception:  # noqa: BLE001
                    pass
            if not exists:
                conn.execute(text(f'CREATE DATABASE "{target}"'))
    except Exception:  # noqa: BLE001
        return
    finally:
        admin.dispose()

    _migrate()


def _migrate() -> None:

    from alembic import command
    from alembic.config import Config

    root = pathlib.Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "db/migrations"))
    config.set_main_option("sqlalchemy.url", os.environ["DATABASE_URL"])
    try:
        command.upgrade(config, "head")
    except Exception as exc:  # noqa: BLE001
        print(f"⚠️  测试库迁移失败，依赖数据库的用例会跳过：{exc}")


_isolate_database()


def _looked_up(call: Any) -> tuple[tuple[dict[str, Any], str, Any], ...]:

    import inspect
    import re

    func = inspect.unwrap(call)
    if not hasattr(func, "__globals__"):
        func = func.__init__ if isinstance(func, type) else type(func).__call__
    scope = getattr(func, "__globals__", None)
    if scope is None:
        return ()
    names = {
        name
        for text in getattr(func, "__annotations__", {}).values()
        if isinstance(text, str)
        for name in re.findall(r"[^\W\d]\w*(?:\.[^\W\d]\w*)*", text)
    }
    return tuple((scope, name, _find(scope, name)) for name in names)


def _find(scope: dict[str, Any], name: str) -> Any:
    first, *rest = name.split(".")
    value = scope.get(first)
    for part in rest:
        value = getattr(value, part, None)
    return value


def _reuse_dependants() -> None:

    import copy
    import functools

    from fastapi import routing
    from fastapi.dependencies import utils

    original = utils.get_dependant

    @functools.lru_cache(maxsize=32768)
    def remembered(path, call, name, own, parent, use_cache, scope, concurrency):  # type: ignore[no-untyped-def]
        found = original(
            path=path,
            call=call,
            name=name,
            own_oauth_scopes=None if own is None else list(own),
            parent_oauth_scopes=None if parent is None else list(parent),
            use_cache=use_cache,
            scope=scope,
            **({} if concurrency is None else {"concurrency": concurrency}),
        )
        calls, todo = {}, [found]
        while todo:
            one = todo.pop()
            calls[one.call] = None
            todo.extend(one.dependencies)
        return found, [entry for used in calls for entry in _looked_up(used)]

    def get_dependant(  # type: ignore[no-untyped-def]
        *,
        path,
        call,
        name=None,
        own_oauth_scopes=None,
        parent_oauth_scopes=None,
        use_cache=True,
        scope=None,
        concurrency=None,
    ):
        own = None if own_oauth_scopes is None else tuple(own_oauth_scopes)
        parent = None if parent_oauth_scopes is None else tuple(parent_oauth_scopes)
        try:
            found, seen = remembered(path, call, name, own, parent, use_cache, scope, concurrency)
            if all(_find(where, key) is value for where, key, value in seen):
                return found
        except TypeError:
            pass
        return original(
            path=path,
            call=call,
            name=name,
            own_oauth_scopes=own_oauth_scopes,
            parent_oauth_scopes=parent_oauth_scopes,
            use_cache=use_cache,
            scope=scope,
            **({} if concurrency is None else {"concurrency": concurrency}),
        )

    def for_route(**kwargs):  # type: ignore[no-untyped-def]
        own = copy.copy(get_dependant(**kwargs))
        own.dependencies = list(own.dependencies)
        return own

    utils.get_dependant = get_dependant  # type: ignore[assignment]
    routing.get_dependant = for_route  # type: ignore[attr-defined]


_reuse_dependants()


def _keep_rewritten_tests() -> None:

    root = os.environ.get("SHUZI_TEST_PYC")
    if not root:
        return
    from _pytest.assertion import rewrite

    backend = pathlib.Path(__file__).resolve().parents[1]
    original = rewrite.get_cache_dir

    def get_cache_dir(file: pathlib.Path) -> pathlib.Path:
        if file.is_relative_to(backend / "tests"):
            return pathlib.Path(root) / file.parent.relative_to(backend)
        return original(file)

    rewrite.get_cache_dir = get_cache_dir


_keep_rewritten_tests()


_PHANTOM: set[str] = set()
_REAL: set[str] = set()


def _account_exists(user_id: str) -> bool:
    from sqlalchemy import create_engine, text
    from sqlalchemy.pool import NullPool

    from core.settings import get_settings

    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with engine.connect() as connection:
            found = connection.execute(
                text("SELECT 1 FROM app_user WHERE id = :id"), {"id": user_id}
            ).first()
    except Exception:
        return False
    finally:
        engine.dispose()
    return found is not None


def _phantom(session: Any, user_id: str) -> bool:
    from modules.governance.users import live_state

    if user_id in _REAL or user_id not in _PHANTOM:
        return False
    if live_state(session, user_id) is not None:
        _REAL.add(user_id)
        return False
    return True


_SHIM = [True]


def pytest_configure(config: pytest.Config) -> None:

    import sys

    from apps.api import deps
    from apps.api.routers import doubao
    from modules.governance import signup, tokens

    original = tokens.issue_token

    def issue_token(*args: Any, **kwargs: Any) -> str:
        caller = sys._getframe(1).f_globals.get("__name__", "")
        user_id = kwargs.get("actor_id")
        if caller.startswith("tests") and kwargs.get("actor_type") == "user" and user_id:
            (_REAL if _account_exists(user_id) else _PHANTOM).add(user_id)
        return original(*args, **kwargs)

    refresh, limit = deps._refresh_user_state, signup.llm_limit

    def refresh_user_state(session: Any, principal: Any) -> Any:
        if _SHIM[0] and _phantom(session, principal.actor_id):
            return principal
        return refresh(session, principal)

    def llm_limit(session: Any, principal: Any) -> Any:
        if _SHIM[0] and _phantom(session, principal.actor_id):
            return None
        return limit(session, principal)

    tokens.issue_token = issue_token  # type: ignore[assignment]
    deps._refresh_user_state = refresh_user_state  # type: ignore[assignment]
    doubao._refresh_user_state = refresh_user_state  # type: ignore[attr-defined]
    signup.llm_limit = llm_limit  # type: ignore[assignment]


@pytest.fixture(autouse=True)
def _phantom_accounts(request: pytest.FixtureRequest) -> Any:

    _REAL.clear()
    _SHIM[0] = request.node.get_closest_marker("real_accounts") is None
    yield
    _SHIM[0] = True


@pytest.fixture(scope="session", autouse=True)
def _default_data_root(tmp_path_factory: pytest.TempPathFactory) -> None:

    os.environ.setdefault("DATA_ROOT", str(tmp_path_factory.mktemp("data-root")))


@pytest.fixture(scope="session", autouse=True)
def _all_features_licensed() -> None:

    try:
        import ee.license as lic
        from ee.license_token import FEATURES, sign
    except ImportError:
        from core import edition

        edition.has = lambda _session, _feature: True  # type: ignore[assignment]
        return
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

    priv = Ed25519PrivateKey.generate()
    pub = priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw).hex()
    lic.PUBLIC_KEYS = {**lic.PUBLIC_KEYS, "suite": pub}  # type: ignore[misc]
    os.environ["SHUZI_LICENSE"] = sign(
        {
            "id": "lic_suite_all",
            "licensee": "测试",
            "edition": "enterprise",
            "features": list(FEATURES),
            "expires_at": "2099-12-31",
            "issued_at": "2026-11-21",
        },
        priv,
        "suite",
    )

    from core import edition

    edition.set_provider(lic.status)


@pytest.fixture(scope="session", autouse=True)
def _tenants_without_multi_tenant() -> None:

    from tests.editions import MULTI_TENANT

    if MULTI_TENANT:
        return
    from apps.api import tenant_gate
    from modules.governance import users

    tenant_gate.register([tenant_gate.Family("测试：族不设限", lambda _p, _m: True, ())])
    users.set_tenant_slot(lambda _session, _tenant: None)


@pytest.fixture(scope="session", autouse=True)
def _directory_sync_hooks() -> None:

    from modules.governance import directory_sync
    from tests.editions import DIRECTORY_SYNC

    if DIRECTORY_SYNC:
        from ee.directory_sync.hooks import DirectorySync

        directory_sync.set_hooks(DirectorySync())


@pytest.fixture(scope="session", autouse=True)
def _direct_query_kinds() -> None:

    from tests.editions import WAREHOUSE_DIRECT

    if WAREHOUSE_DIRECT:
        from ee.warehouse_direct import attach

        attach()


@pytest.fixture(scope="session", autouse=True)
def _row_policies_without_quota() -> None:

    from core import edition
    from modules.codebase import row_policy_quota

    if edition.community_build():
        row_policy_quota.LIMIT = 10**6


@pytest.fixture(autouse=True)
def _fresh_identity_key_cache() -> None:

    import sys

    module = sys.modules.get("modules.governance.identity_keys")
    if module is not None:
        module.clear_holder_cache()


@pytest.fixture(autouse=True)
def _fresh_login_throttles() -> None:

    global _throttle_db_ok
    if not _throttle_db_ok:
        return
    from sqlalchemy import create_engine, text

    global _throttle_engine
    try:
        if _throttle_engine is None:
            _throttle_engine = create_engine(os.environ["DATABASE_URL"], pool_size=1)
        with _throttle_engine.begin() as conn:
            conn.execute(text("DELETE FROM auth_attempt"))
    except Exception:  # noqa: BLE001
        _throttle_db_ok = False


_throttle_db_ok = True
_throttle_engine: Any = None


@pytest.fixture(scope="module", autouse=True)
def _release_module_engines():

    import weakref

    from sqlalchemy.engine import Engine

    born: weakref.WeakSet[Engine] = weakref.WeakSet()
    original = Engine.__init__

    def track(self, *args, **kwargs):  # type: ignore[no-untyped-def]
        original(self, *args, **kwargs)
        born.add(self)

    Engine.__init__ = track  # type: ignore[method-assign]
    try:
        yield
    finally:
        Engine.__init__ = original  # type: ignore[method-assign]
        for engine in list(born):
            if engine._compiled_cache is not None:
                engine._compiled_cache.clear()
            engine.dispose()


@pytest.fixture
def connection_api(monkeypatch):
    import uuid

    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine, text
    from sqlalchemy.orm import sessionmaker

    from apps.api.deps import get_session
    from apps.api.main import create_app
    from core.settings import get_settings
    from modules.governance.tokens import issue_token

    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    database = get_settings().database_url
    engine = create_engine(database)
    connection = engine.connect()
    transaction = connection.begin()
    factory = sessionmaker(bind=connection, join_transaction_mode="create_savepoint")
    prefix = uuid.uuid4().hex[:12]
    source_id = "source_" + prefix

    connection.execute(text(f'CREATE TABLE "preview_{prefix}" (id text, amount numeric(38,6))'))
    connection.execute(
        text(f"INSERT INTO \"preview_{prefix}\" VALUES ('one', 9007199254740993.123456)")
    )
    connection.execute(
        text(
            "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,"
            "default_schema,read_only,enabled,last_check_error) VALUES "
            "(:id,'default','批准连接','','postgresql',:dsn,'public',true,true,'')"
        ),
        {"id": source_id, "dsn": database},
    )
    app = create_app()

    def session_dependency():
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = session_dependency

    def auth(name="owner", *, admin=False, tenant="default"):
        return {
            "Authorization": "Bearer "
            + issue_token(
                actor_type="user",
                actor_id=prefix + name,
                role="admin" if admin else "viewer",
                tenant_id=tenant,
                scopes=("spaces.create",),
            )
        }

    with TestClient(app) as client:
        yield client, auth, source_id, "preview_" + prefix, connection
    transaction.rollback()
    connection.close()
    engine.dispose()
    get_settings.cache_clear()


@pytest.fixture(autouse=True)
def _fresh_reconsent_cache() -> None:

    from modules.governance import signup

    signup._reconsent_switch[0] = 0.0
    signup._reconsented.clear()
