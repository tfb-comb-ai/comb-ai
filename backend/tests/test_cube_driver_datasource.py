from __future__ import annotations

import uuid

import pytest

pytestmark = pytest.mark.integration
SECRET = "warehouse-datasource-secret-at-least-32-bytes!!"


@pytest.fixture
def conn(monkeypatch):

    from sqlalchemy import create_engine

    from core.settings import get_settings

    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    connection = engine.connect()
    transaction = connection.begin()
    yield connection
    transaction.rollback()
    connection.close()
    engine.dispose()
    get_settings.cache_clear()


@pytest.fixture
def api(conn, monkeypatch):
    from fastapi.testclient import TestClient
    from sqlalchemy import text
    from sqlalchemy.orm import sessionmaker

    from apps.api.deps import get_session
    from apps.api.main import create_app
    from modules.data_platform import cube_driver

    connection = conn
    factory = sessionmaker(bind=connection, join_transaction_mode="create_savepoint")
    checked: list[str] = []
    monkeypatch.setattr(cube_driver, "check_outbound_url", lambda url, _policy: checked.append(url))

    def add(kind: str, dsn: str, *, direct: bool = True, enabled: bool = True) -> str:
        cid = "wh_" + uuid.uuid4().hex[:10]
        connection.execute(
            text(
                "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,default_schema,"
                "read_only,enabled,direct_query,last_check_error) VALUES "
                "(:id,'default',:id,'',:kind,:dsn,'',true,:enabled,:direct,'')"
            ),
            {"id": cid, "kind": kind, "dsn": dsn, "enabled": enabled, "direct": direct},
        )
        return cid

    app = create_app()

    def session_dependency():
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = session_dependency
    with TestClient(app) as client:
        yield client, add, checked


def _get(client, name: str, secret: str | None = SECRET, drivers: str | None = None):
    headers = {"X-Cube-Model-Secret": secret} if secret else {}
    params = {"drivers": drivers} if drivers is not None else None
    return client.get(f"/api/v1/internal/cube/datasource/{name}", headers=headers, params=params)


def test_no_loaded_driver_is_a_clear_error(api) -> None:
    from modules.data_platform.warehouse import datasource_name

    client, add, _ = api
    cid = add("hive", "impala://u:p@h:10000/d")
    r = _get(client, datasource_name(cid, "hive"), drivers="")
    assert r.status_code == 400 and "没有加载" in r.text and "驱动" in r.text


def test_returns_driver_for_direct_connection(api) -> None:
    from modules.data_platform.warehouse import datasource_name

    client, add, checked = api
    cid = add("hive", "impala://alice:s3cret@hive.example:10000/dw?auth_mechanism=PLAIN")
    r = _get(client, datasource_name(cid, "hive"))
    assert r.status_code == 200, r.text
    driver = r.json()["driver"]
    assert driver["url"] == "jdbc:hive2://hive.example:10000/dw?hive.groupby.position.alias=true"
    assert driver["properties"] == {"user": "alice", "password": "s3cret"}
    assert checked == ["https://hive.example"]


def test_requires_cube_identity(api) -> None:
    from modules.data_platform.warehouse import datasource_name

    client, add, _ = api
    cid = add("hive", "impala://u:p@h:10000/d")
    assert _get(client, datasource_name(cid, "hive"), secret=None).status_code == 401
    assert _get(client, datasource_name(cid, "hive"), secret="x" * 40).status_code == 401


def test_refuses_when_direct_query_off_or_disabled(api) -> None:
    from modules.data_platform.warehouse import datasource_name

    client, add, _ = api
    off = add("hive", "impala://u:p@h:10000/d", direct=False)
    disabled = add("hive", "impala://u:p@h:10000/d", enabled=False)
    for cid in (off, disabled):
        r = _get(client, datasource_name(cid, "hive"))
        assert r.status_code in (403, 404) and "p@h" not in r.text


def test_kind_changed_after_publish_is_conflict(api) -> None:

    from modules.data_platform.warehouse import datasource_name

    client, add, _ = api
    cid = add("spark", "impala://h:10000/d?auth_mechanism=NOSASL")
    r = _get(client, datasource_name(cid, "hive"))
    assert r.status_code == 409 and "重新发布" in r.text


def test_outbound_denied_hides_password(api, monkeypatch) -> None:
    from contracts.errors import OutboundHostDeniedError
    from modules.data_platform import cube_driver, warehouse

    client, add, _ = api

    def deny(url, _policy):
        raise OutboundHostDeniedError("主机 h 未命中站点规则")

    monkeypatch.setattr(cube_driver, "check_outbound_url", deny)
    cid = add("postgresql", "postgresql+psycopg://root:topsecret@h:5432/spike")
    r = _get(client, warehouse.datasource_name(cid, "postgresql"))
    assert r.status_code != 200 and "topsecret" not in r.text


HOST_DENIALS = [
    "主机 secret-warehouse.internal.example 未命中站点规则",
    "主机 secret-warehouse.internal.example 无法解析",
    "主机 secret-warehouse.internal.example 解析到未授权的私网或回环地址",
]


@pytest.mark.parametrize("message", HOST_DENIALS)
def test_outbound_denial_does_not_echo_the_host(api, monkeypatch, message) -> None:

    from contracts.errors import OutboundHostDeniedError
    from modules.data_platform import cube_driver, warehouse

    client, add, _ = api

    def deny(url, _policy):
        raise OutboundHostDeniedError(message)

    monkeypatch.setattr(cube_driver, "check_outbound_url", deny)
    cid = add("hive", "impala://u:p@secret-warehouse.internal.example:10000/d")
    r = _get(client, warehouse.datasource_name(cid, "hive"))
    assert r.status_code == 403, r.text
    assert "secret-warehouse" not in r.text and "站点规则" not in r.text
    assert r.json()["error"]["message"] == "直连连接的主机不在出站访问策略允许的范围内"


@pytest.mark.parametrize("error", ["ForbiddenError", "InvalidRequestError", "NotFoundError"])
def test_credential_resolution_failure_does_not_echo_the_code(api, monkeypatch, error) -> None:

    from contracts import errors
    from modules.data_platform import credentials, warehouse

    client, add, checked = api
    raised = {
        "ForbiddenError": errors.ForbiddenError(
            "这个空间没有获准使用凭证：secretcode_pw。请管理员在「凭证」里授权给本空间。"
        ),
        "InvalidRequestError": errors.InvalidRequestError(
            "凭证编号「secretcode_pw」有多个获准的来源，分不清该用哪一条。"
        ),
        "NotFoundError": errors.NotFoundError("凭证 secretcode_pw 不存在或不可访问"),
    }[error]

    def boom(*_a: object, **_k: object) -> None:
        raise raised

    monkeypatch.setattr(credentials, "resolve", boom)
    cid = add("hive", "impala://u:{{secret.secretcode_pw}}@hive.example:10000/d")
    r = _get(client, warehouse.datasource_name(cid, "hive"))
    assert r.status_code == 403, r.text
    assert "secretcode_pw" not in r.text
    assert r.json()["error"]["message"] == "直连连接引用的凭证不可用"
    assert checked == []


def test_unencoded_password_is_not_echoed(api) -> None:

    from modules.data_platform.warehouse import datasource_name

    client, add, checked = api
    cid = add("hive", "impala://alice:p@x:y@hive.example:10000/sales?auth_mechanism=LDAP")
    r = _get(client, datasource_name(cid, "hive"))
    assert r.status_code != 200
    assert "p@x" not in r.text and "y@hive" not in r.text
    assert checked == []


@pytest.fixture
def credential(conn):

    from sqlalchemy.orm import Session

    from modules.data_platform import credentials

    def make(secret: str) -> str:
        code = "wh_pw_" + uuid.uuid4().hex[:10]
        with Session(bind=conn, join_transaction_mode="create_savepoint") as session:
            session.info["tenant_id"] = "default"
            credentials.save(session, code=code, secret=secret)
            session.commit()
        return code

    return make


@pytest.mark.parametrize(
    ("stored", "expected"),
    [
        ("s3cretvalue", "s3cretvalue"),
        ("p%3Bw%3Fd%40x", "p;w?d@x"),
    ],
)
def test_secret_reference_is_rendered_into_driver_password(
    api, credential, stored: str, expected: str
) -> None:

    from modules.data_platform.warehouse import datasource_name

    client, add, _ = api
    code = credential(stored)
    cid = add(
        "hive",
        f"impala://alice:{{{{secret.{code}}}}}@hive.example:10000/dw?auth_mechanism=PLAIN",
    )
    r = _get(client, datasource_name(cid, "hive"))
    assert r.status_code == 200, r.text
    driver = r.json()["driver"]
    assert driver["properties"] == {"user": "alice", "password": expected}
    assert expected not in driver["url"] and "secret" not in driver["url"]


def test_missing_secret_reference_is_refused(api) -> None:
    from modules.data_platform.warehouse import datasource_name

    client, add, checked = api
    dsn = "impala://alice:{{secret.wh_pw_missing}}@hive.example:10000/dw?auth_mechanism=PLAIN"
    cid = add("hive", dsn)
    r = _get(client, datasource_name(cid, "hive"))
    assert r.status_code == 403, r.text
    assert "alice" not in r.text and "hive.example" not in r.text and "{{secret" not in r.text
    assert checked == []
