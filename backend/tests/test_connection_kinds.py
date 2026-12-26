from __future__ import annotations

import uuid
from pathlib import Path
from typing import get_args

import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from contracts.connection import DSN_EXAMPLES, ConnectionKind, ConnectionSpec
from contracts.errors import InvalidRequestError
from core.settings import get_settings
from modules.data_platform import connection as engine
from modules.data_platform import repository


def test_every_declared_kind_has_a_driver_installed() -> None:
    unavailable = [(k.kind, k.unavailable_reason) for k in engine.kinds() if not k.available]
    assert unavailable == [], f"这些类型的驱动没装，配置页上却选得到：{unavailable}"


def test_kinds_cover_the_enum_and_the_dsn_examples() -> None:
    listed = {k.kind for k in engine.kinds()}
    assert listed == set(get_args(ConnectionKind)) == set(DSN_EXAMPLES)


@pytest.mark.integration
@pytest.mark.parametrize("kind", get_args(ConnectionKind))
def test_every_declared_kind_can_actually_be_saved(kind: ConnectionKind) -> None:

    db_engine = create_engine(get_settings().database_url)
    connection_id = "conn_" + uuid.uuid4().hex
    spec = ConnectionSpec(
        id=connection_id, name=f"{kind} 落库测试", kind=kind, dsn=DSN_EXAMPLES[kind]
    )
    with sessionmaker(bind=db_engine)() as session:
        repository.save_connection(session, spec)
        session.commit()
        try:
            assert repository.get_connection(session, connection_id).kind == kind
        finally:
            repository.delete_connection(session, connection_id)
            session.commit()
    db_engine.dispose()


def test_unusable_connection_string_fails_with_a_readable_error() -> None:

    spec = ConnectionSpec(id="x", name="X", kind="postgresql", dsn="postgresql+nodriver://h/d")
    with pytest.raises(InvalidRequestError, match="加载不了"):
        engine.list_tables(spec, spec.dsn)


def test_duckdb_refuses_to_create_a_file(tmp_path: Path) -> None:

    spec = ConnectionSpec(id="d", name="D", kind="duckdb", dsn="duckdb:///没有这个.duckdb")
    with pytest.raises(InvalidRequestError, match="数据目录里没有这个文件"):
        engine.list_tables(spec, spec.dsn, data_root=tmp_path)
    assert list(tmp_path.iterdir()) == [], "报了错还是把文件建出来了"


def test_duckdb_opens_an_existing_file_read_only(tmp_path: Path) -> None:
    import duckdb as duckdb_module

    path = tmp_path / "warehouse.duckdb"
    con = duckdb_module.connect(str(path))
    con.execute("CREATE TABLE dim_org(code TEXT, name TEXT)")
    con.execute("INSERT INTO dim_org VALUES ('21040', '上海一号库')")
    con.close()

    spec = ConnectionSpec(id="d", name="D", kind="duckdb", dsn="duckdb:///warehouse.duckdb")
    assert [t.name for t in engine.list_tables(spec, spec.dsn, data_root=tmp_path)] == ["dim_org"]

    detail = engine.describe(spec, spec.dsn, table="dim_org", data_root=tmp_path)
    assert detail.sample == [{"code": "21040", "name": "上海一号库"}]


@pytest.mark.parametrize(
    ("kind", "expected"),
    [
        ("postgresql", '"客户表"'),
        ("mysql", "`客户表`"),
        ("doris", "`客户表`"),
        ("sqlserver", "[客户表]"),
        ("oracle", '"客户表"'),
    ],
)
def test_identifiers_are_quoted_the_way_each_dialect_wants(kind: str, expected: str) -> None:

    from sqlalchemy import create_engine, select

    from modules.data_platform.connection import _table

    e = create_engine(DSN_EXAMPLES[kind].split("://", 1)[0] + "://h/d")
    sql = str(select(_table(e, "", "客户表", ["金额"])).compile(e))
    assert expected in sql


@pytest.mark.parametrize(
    ("kind", "expected"),
    [
        ("postgresql", "LIMIT"),
        ("mysql", "LIMIT"),
        ("oracle", "FETCH FIRST"),
        ("sqlserver", "TOP"),
    ],
)
def test_row_limit_uses_each_dialect_syntax(kind: str, expected: str) -> None:

    from sqlalchemy import create_engine, select

    from modules.data_platform.connection import _table

    e = create_engine(DSN_EXAMPLES[kind].split("://", 1)[0] + "://h/d")
    sql = str(select(_table(e, "", "t", ["a"])).limit(20).compile(e))
    assert expected in sql


def test_identifier_with_a_newline_is_rejected() -> None:
    from modules.data_platform.connection import _check_identifier

    with pytest.raises(InvalidRequestError, match="不合法"):
        _check_identifier("t\nDROP TABLE x")


def test_kind_and_dsn_must_name_the_same_database() -> None:

    with pytest.raises(ValidationError, match="真正生效的是连接串"):
        ConnectionSpec(id="x", name="X", kind="clickhouse", dsn="mysql+pymysql://u@h:3306/d")


def test_driver_may_vary_as_long_as_the_dialect_matches() -> None:

    for dsn in ("postgresql://u@h/d", "postgresql+psycopg2://u@h/d"):
        assert ConnectionSpec(id="x", name="X", kind="postgresql", dsn=dsn).dsn == dsn


def test_kinds_sharing_a_wire_protocol_accept_it() -> None:

    for kind in ("doris", "starrocks", "tidb"):
        spec = ConnectionSpec(id="x", name="X", kind=kind, dsn="mysql+pymysql://u@h:9030/d")  # type: ignore[arg-type]
        assert spec.kind == kind


def test_every_secret_slot_is_resolved_not_just_the_dsn() -> None:

    from contracts.connection import SshTunnel, TlsFiles

    spec = ConnectionSpec(
        id="x",
        name="X",
        kind="postgresql",
        dsn="postgresql+psycopg://u:{{secret.db}}@h/d",
        ssh=SshTunnel(
            enabled=True,
            host="bastion",
            username="ops",
            auth="key",
            secret="{{secret.pkey}}",
            key_passphrase="{{secret.pass}}",
        ),
        tls=TlsFiles(key_secret="{{secret.tlskey}}"),
    )
    vault = {"db": "D", "pkey": "K", "pass": "P", "tlskey": "T"}
    ready = engine.resolve_secrets(spec, lambda t: vault.get(secretless(t), t))

    assert ready.ssh is not None and ready.tls is not None
    assert ready.ssh.secret == "K"
    assert ready.ssh.key_passphrase == "P"
    assert ready.tls.key_secret == "T"

    assert spec.ssh is not None and spec.ssh.secret == "{{secret.pkey}}"


def secretless(text: str) -> str:
    import re

    m = re.fullmatch(r"\{\{secret\.([^}]+)\}\}", text)
    return m.group(1) if m else text


def test_ssh_tunnel_is_closed_even_when_the_query_blows_up() -> None:

    from contracts.connection import SshTunnel

    stopped: list[bool] = []

    class FakeTunnel:
        local_bind_port = 15432

        def stop(self) -> None:
            stopped.append(True)

    spec = ConnectionSpec(
        id="x",
        name="X",
        kind="postgresql",
        dsn="postgresql+psycopg://u@10.0.0.9:5432/d",
        ssh=SshTunnel(enabled=True, host="bastion", username="ops", secret="pw"),
    )

    seen: list[str] = []
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(engine, "_open_tunnel", lambda *_a, **_k: FakeTunnel())
        patch.setattr(engine, "_engine", lambda _s, dsn, **_k: seen.append(dsn) or _Dummy())
        with pytest.raises(RuntimeError), engine.connected(spec, spec.dsn):
            raise RuntimeError("查询炸了")

    assert stopped == [True], "异常路径上隧道没关"

    assert "127.0.0.1:15432" in seen[0]


class _Dummy:
    def dispose(self) -> None:
        pass


@pytest.mark.parametrize(
    ("key", "expect"),
    [
        ("hunter2", "不像一个私钥"),
        (
            "-----BEGIN OPENSSH PRIVATE KEY----- b3Blb… -----END OPENSSH PRIVATE KEY-----",
            "换行丢了",
        ),
    ],
)
def test_a_mangled_private_key_says_what_went_wrong(key: str, expect: str) -> None:

    from modules.data_platform.connection import _check_private_key

    with pytest.raises(InvalidRequestError, match=expect):
        _check_private_key(key)
