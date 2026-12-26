from __future__ import annotations

import pytest

from contracts.errors import InvalidRequestError
from modules.data_platform import cube_driver as wd


def test_jdbc_config_keeps_password_out_of_url() -> None:

    cfg = wd.driver_config(
        "hive", "impala://alice:p%3Bw%3Fd%40x@hive.example:10000/sales?auth_mechanism=LDAP"
    )
    assert cfg["type"] == "jdbc"
    assert cfg["url"] == "jdbc:hive2://hive.example:10000/sales?hive.groupby.position.alias=true"
    assert cfg["properties"] == {"user": "alice", "password": "p;w?d@x"}
    assert "p;w" not in cfg["url"]
    assert cfg["readOnly"] is True and cfg["drivername"] == "org.apache.hive.jdbc.HiveDriver"


def test_jdbc_config_nosasl_and_kinds() -> None:
    nosasl = wd.driver_config("spark", "impala://sts:10001/dw?auth_mechanism=NOSASL")
    assert nosasl["url"] == "jdbc:hive2://sts:10001/dw;auth=noSasl"
    assert nosasl["properties"] == {}
    spark = wd.driver_config("spark", "impala://u:p@sts/default?auth_mechanism=PLAIN")
    assert spark["url"] == "jdbc:hive2://sts:10000/default"


@pytest.mark.parametrize(
    "kind,driver,db_type",
    [
        ("hive", "hive-jdbc", "hive"),
        ("spark", "hive-jdbc", "sparksql"),
    ],
)
def test_jdbc_declares_supported_parameter_escaping_dialect(kind, driver, db_type):
    config = wd.driver_config(kind, "impala://user:pass@host/default", driver=driver)
    assert config["dbType"] == db_type
    assert config["type"] == "jdbc"


def test_driver_config_requires_host() -> None:
    with pytest.raises(ValueError, match="主机"):
        wd.driver_config("hive", "impala:///default")


def test_driver_config_rejects_unencoded_password() -> None:

    with pytest.raises(ValueError, match="百分号编码") as info:
        wd.driver_config(
            "hive", "impala://alice:p;wd@x@hive.example:10000/sales?auth_mechanism=LDAP"
        )
    assert "p;wd" not in str(info.value)


def test_clickhouse_driver_config_uses_cube_builtin_driver() -> None:
    config = wd.driver_config(
        "clickhouse", "clickhouse+http://reader:p%40ss@10.0.0.9:18123/market_data"
    )
    assert config == {
        "type": "clickhouse",
        "host": "10.0.0.9",
        "port": 18123,
        "protocol": "http:",
        "username": "reader",
        "password": "p@ss",
        "database": "market_data",
        "readOnly": True,
        "maxPoolSize": wd.POOL_SIZE,
    }


def test_clickhouse_driver_config_defaults_and_https() -> None:
    config = wd.driver_config("clickhouse", "clickhouse+http://ck/?protocol=https", "db1")
    assert (config["port"], config["protocol"], config["database"], config["username"]) == (
        8123,
        "https:",
        "db1",
        "default",
    )


def test_clickhouse_native_protocol_rejected() -> None:
    with pytest.raises(ValueError, match="HTTP"):
        wd.driver_config("clickhouse", "clickhouse+native://u@ck:9000/db")


def test_postgresql_driver_config_sets_every_field() -> None:

    config = wd.driver_config("postgresql", "postgresql+psycopg://reader@10.0.0.5/biz", "public")
    assert config == {
        "type": "postgres",
        "host": "10.0.0.5",
        "port": 5432,
        "user": "reader",
        "password": "",
        "database": "biz",
        "ssl": False,
        "readOnly": True,
        "maxPoolSize": wd.POOL_SIZE,
    }

    config = wd.driver_config("postgresql", "postgresql+psycopg://u@h", "public")
    assert config["database"] == "postgres"


@pytest.mark.parametrize(
    ("mode", "ssl"),
    [
        ("require", {"rejectUnauthorized": False}),
        ("verify-full", {"rejectUnauthorized": True}),
        ("prefer", False),
    ],
)
def test_postgresql_sslmode(mode: str, ssl: object) -> None:
    dsn = f"postgresql+psycopg://u:p@h:6543/db?sslmode={mode}"
    config = wd.driver_config("postgresql", dsn)
    assert (config["port"], config["ssl"]) == (6543, ssl)


def test_postgresql_unknown_sslmode_rejected() -> None:
    with pytest.raises(ValueError, match="sslmode"):
        wd.driver_config("postgresql", "postgresql+psycopg://u@h/db?sslmode=bogus")


def test_mysql_driver_config_sets_every_field() -> None:
    dsn = "mysql+pymysql://reader:p%40ss@10.0.0.5/biz?charset=utf8mb4"
    assert wd.driver_config("mysql", dsn) == {
        "type": "mysql",
        "host": "10.0.0.5",
        "port": 3306,
        "user": "reader",
        "password": "p@ss",
        "database": "biz",
        "socketPath": None,
        "ssl": False,
        "readOnly": True,
        "maxPoolSize": wd.POOL_SIZE,
    }
    assert wd.driver_config("mysql", "mysql+pymysql://u@h", "dw")["database"] == "dw"


def test_mysql_tls_follows_the_pymysql_parameters() -> None:
    ssl = lambda query: wd.driver_config("mysql", f"mysql+pymysql://u@h/d?{query}")["ssl"]  # noqa: E731
    assert ssl("ssl_verify_cert=true") == {"rejectUnauthorized": True, "verifyIdentity": False}
    assert ssl("ssl_verify_identity=true") == {"rejectUnauthorized": True, "verifyIdentity": True}

    with pytest.raises(InvalidRequestError, match="证书文件"):
        ssl("ssl_ca=/etc/ca.pem")


def test_oracle_service_name_and_sid() -> None:

    config = wd.driver_config("oracle", "oracle+oracledb://u:p%40@ora/?service_name=ORCL.corp")
    assert config == {
        "type": "oracle",
        "host": "ora",
        "port": 1521,
        "db": "ORCL.corp",
        "connectionString": (
            "(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=ora)(PORT=1521))"
            "(CONNECT_DATA=(SERVICE_NAME=ORCL.corp)))"
        ),
        "user": "u",
        "password": "p@",
        "readOnly": True,
        "maxPoolSize": wd.POOL_SIZE,
    }
    sid = wd.driver_config("oracle", "oracle+oracledb://u:p@ora:1600/XE?protocol=tcps")
    assert sid["connectionString"] == (
        "(DESCRIPTION=(ADDRESS=(PROTOCOL=TCPS)(HOST=ora)(PORT=1600))(CONNECT_DATA=(SID=XE)))"
    )


@pytest.mark.parametrize(
    "target",
    ["", "X)(HOST=evil", "?service_name=A))(ADDRESS%3D(HOST%3Devil", "XE?protocol=ipc"],
)
def test_oracle_descriptor_cannot_be_rewritten(target: str) -> None:

    with pytest.raises(ValueError, match="服务名或 SID"):
        wd.driver_config("oracle", f"oracle+oracledb://u:p@ora/{target}")


def test_sqlserver_driver_config_sets_every_field() -> None:
    config = wd.driver_config("sqlserver", "mssql+pymssql://reader:p%40ss@10.0.0.7/biz")
    assert config == {
        "type": "mssql",
        "server": "10.0.0.7",
        "port": 1433,
        "database": "biz",
        "user": "reader",
        "password": "p@ss",
        "domain": None,
        "options": {"encrypt": True, "trustServerCertificate": True, "useUTC": True},
        "pool": {
            "max": wd.POOL_SIZE,
            "min": 0,
            "idleTimeoutMillis": 30000,
            "acquireTimeoutMillis": 20000,
        },
        "readOnly": True,
        "maxPoolSize": wd.POOL_SIZE,
    }


def test_sqlserver_encryption_and_domain_login() -> None:
    config = wd.driver_config("sqlserver", "mssql+pymssql://CORP%5Calice:p@h/d?encryption=off")
    assert (config["domain"], config["user"]) == ("CORP", "alice")
    assert config["options"]["encrypt"] is False
    with pytest.raises(ValueError, match="encryption"):
        wd.driver_config("sqlserver", "mssql+pymssql://u@h/d?encryption=bogus")
