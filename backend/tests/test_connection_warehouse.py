from __future__ import annotations

import hashlib
import json

import pytest
from pydantic import ValidationError

from contracts.connection import WAREHOUSE_KINDS, ConnectionSpec
from modules.data_platform import connection as engine


def spec(**over: object) -> ConnectionSpec:
    base: dict[str, object] = {
        "id": "wh_conn",
        "name": "数仓",
        "kind": "hive",
        "dsn": "impala://u:{{secret.pw}}@hive:10000/default?auth_mechanism=PLAIN",
    }
    return ConnectionSpec(**{**base, **over})


def test_hs2_kinds_use_impyla_dialect() -> None:
    for kind in ("hive", "spark", "impala"):
        assert spec(kind=kind).kind == kind
    with pytest.raises(ValidationError, match="连接串却是 mysql"):
        spec(dsn="mysql+pymysql://u@h/db")


def test_kinds_report_direct_query_support() -> None:
    by_kind = {k.kind: k for k in engine.kinds()}
    assert {k for k, info in by_kind.items() if info.supports_direct_query} == WAREHOUSE_KINDS

    assert {
        k
        for k, info in by_kind.items()
        if info.supports_direct_query and not info.direct_query_feature
    } == {"postgresql", "mysql", "oracle", "sqlserver", "clickhouse", "hive", "spark"}
    assert by_kind["impala"].direct_query_feature == "warehouse_direct"
    assert by_kind["tidb"].direct_query_feature == ""
    assert by_kind["impala"].default_port == 21050
    assert by_kind["impala"].default_params == "auth_mechanism=NOSASL"
    assert by_kind["hive"].available, by_kind["hive"].unavailable_reason


def test_direct_query_only_for_warehouse_kinds() -> None:
    assert spec(direct_query=True).direct_query
    doris = ConnectionSpec(
        id="d",
        name="d",
        kind="doris",
        dsn="mysql+pymysql://root@doris:9030/spike",
        direct_query=True,
    )
    assert doris.direct_query
    with pytest.raises(ValidationError, match="不支持语义模型直连"):
        ConnectionSpec(
            id="m",
            name="m",
            kind="tidb",
            dsn="mysql+pymysql://u@h/db",
            direct_query=True,
        )


def test_direct_query_rejects_ssh_tunnel() -> None:
    with pytest.raises(ValidationError, match="SSH"):
        spec(direct_query=True, ssh={"enabled": True, "host": "jump", "username": "u"})


def test_fingerprint_ignores_direct_query() -> None:

    from modules.governance.space_connections import _fingerprint

    s = spec()
    old_fields = {k: v for k, v in s.model_dump().items() if k not in ("direct_query", "code")}
    legacy = hashlib.sha256(json.dumps(old_fields, sort_keys=True).encode()).hexdigest()
    assert _fingerprint(s) == legacy
    assert _fingerprint(s.model_copy(update={"direct_query": True})) == legacy


def test_fingerprint_ignores_code() -> None:

    from modules.governance.space_connections import _changed, _fingerprint

    s = spec()
    before = {k: v for k, v in s.model_dump().items() if k not in ("direct_query", "code")}
    legacy = hashlib.sha256(json.dumps(before, sort_keys=True).encode()).hexdigest()
    assert _fingerprint(s) == legacy
    assert _fingerprint(s.model_copy(update={"code": "renamed"})) == legacy
    assert not _changed(s, legacy)

    assert not _changed(s, _fingerprint(s, exclude={"direct_query"}))

    assert _changed(s.model_copy(update={"dsn": s.dsn + "_other"}), legacy)


@pytest.mark.integration
def test_hive_connection_and_direct_query_survive_a_real_save() -> None:

    import uuid

    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from core.settings import get_settings
    from modules.data_platform import repository

    factory = sessionmaker(bind=create_engine(get_settings().database_url))
    connection_id = "wh_" + uuid.uuid4().hex[:12]
    with factory() as session:
        repository.save_connection(
            session, spec(id=connection_id, direct_query=True, query_timeout=600)
        )
        session.commit()
        try:
            loaded = repository.connection_spec(repository.get_connection(session, connection_id))
            assert (loaded.kind, loaded.direct_query) == ("hive", True)

            assert loaded.query_timeout == 600

            tunneled = spec(
                id=connection_id,
                ssh={"enabled": True, "host": "jump", "username": "u", "secret": "{{secret.k}}"},
                tls={"ca": "CA", "key_secret": "{{secret.tlskey}}"},
            )
            repository.save_connection(session, tunneled)
            session.commit()
            reread = repository.connection_spec(repository.get_connection(session, connection_id))
            assert (reread.ssh, reread.tls) == (tunneled.ssh, tunneled.tls)
            repository.save_connection(session, spec(id=connection_id, direct_query=False))
            session.commit()
            reloaded = repository.connection_spec(repository.get_connection(session, connection_id))
            assert reloaded.direct_query is False
        finally:
            repository.delete_connection(session, connection_id)
            session.commit()
