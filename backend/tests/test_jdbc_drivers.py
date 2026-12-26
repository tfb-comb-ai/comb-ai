import hashlib
import io
import zipfile

import pytest

from contracts.errors import InvalidRequestError
from modules.data_platform import jdbc_drivers

THRIFT = "org/apache/hive/org/apache/thrift/TException.class"


def jar(entries: dict[str, str | bytes]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, body in entries.items():
            archive.writestr(zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0)), body)
    return buffer.getvalue()


def hive_jar(version: str = "2.3.9", **extra: str) -> bytes:
    return jar(
        {
            "META-INF/MANIFEST.MF": f"Manifest-Version: 1.0\nImplementation-Version: {version}\n",
            "META-INF/services/java.sql.Driver": "org.apache.hive.jdbc.HiveDriver\n",
            "org/apache/hive/jdbc/HiveDriver.class": b"\xca\xfe",
            THRIFT: b"\xca\xfe",
            **extra,
        }
    )


def test_hive_standalone_jar_is_recognized() -> None:
    content = hive_jar()
    info = jdbc_drivers.inspect_jar(content, "hive-jdbc-2.3.9-standalone.jar")
    assert info.driver == "hive-jdbc"
    assert info.driver_class == "org.apache.hive.jdbc.HiveDriver"
    assert info.version == "2.3.9"
    assert info.sha256 == hashlib.sha256(content).hexdigest()
    assert info.size == len(content)


def test_unshaded_thrift_also_counts_as_standalone() -> None:
    content = jar(
        {
            "META-INF/services/java.sql.Driver": "org.apache.hive.jdbc.HiveDriver\n",
            "org/apache/thrift/TException.class": b"\xca\xfe",
        }
    )
    assert jdbc_drivers.inspect_jar(content, "hive.jar").driver == "hive-jdbc"


def test_hive_jar_without_bundled_thrift_is_rejected() -> None:

    content = jar(
        {
            "META-INF/services/java.sql.Driver": "org.apache.hive.jdbc.HiveDriver\n",
            "org/apache/hive/jdbc/HiveDriver.class": b"\xca\xfe",
        }
    )
    with pytest.raises(InvalidRequestError, match="standalone"):
        jdbc_drivers.inspect_jar(content, "hive-jdbc-2.3.9.jar")


@pytest.mark.parametrize(
    ("entry", "driver_class"),
    [
        ("com/cloudera/impala/jdbc/Driver.class", "com.cloudera.impala.jdbc.Driver"),
        ("com/cloudera/impala/jdbc41/Driver.class", "com.cloudera.impala.jdbc41.Driver"),
    ],
)
def test_cloudera_impala_jar_without_services_file(entry: str, driver_class: str) -> None:
    info = jdbc_drivers.inspect_jar(jar({entry: b"\xca\xfe"}), "ImpalaJDBC42.jar")
    assert info.driver == "impala-jdbc"
    assert info.driver_class == driver_class


def test_services_file_wins_over_class_scan() -> None:
    content = jar(
        {
            "META-INF/services/java.sql.Driver": "com.cloudera.impala.jdbc.Driver\n",
            "com/cloudera/impala/jdbc/Driver.class": b"\xca\xfe",
            "com/cloudera/impala/jdbc41/Driver.class": b"\xca\xfe",
        }
    )
    assert jdbc_drivers.inspect_jar(content, "x.jar").driver_class == (
        "com.cloudera.impala.jdbc.Driver"
    )


@pytest.mark.parametrize("content", [b"", b"not a jar"])
def test_non_jar_is_rejected(content: bytes) -> None:
    with pytest.raises(InvalidRequestError):
        jdbc_drivers.inspect_jar(content, "x.jar")


def test_oversized_jar_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(jdbc_drivers, "MAX_JAR_BYTES", 10)
    with pytest.raises(InvalidRequestError, match="MB"):
        jdbc_drivers.inspect_jar(hive_jar(), "hive.jar")


def test_unknown_driver_lists_supported_ones() -> None:
    content = jar({"META-INF/services/java.sql.Driver": "org.postgresql.Driver\n"})
    with pytest.raises(InvalidRequestError, match="Hive JDBC"):
        jdbc_drivers.inspect_jar(content, "postgresql.jar")


def test_version_falls_back_to_file_name() -> None:
    content = jar(
        {
            "META-INF/services/java.sql.Driver": "org.apache.hive.jdbc.HiveDriver\n",
            THRIFT: b"\xca\xfe",
        }
    )
    assert jdbc_drivers.inspect_jar(content, "hive-jdbc-3.1.3-standalone.jar").version == "3.1.3"
    assert jdbc_drivers.inspect_jar(content, "hive.jar").version == ""


@pytest.mark.parametrize(
    ("driver_class", "pom_path", "version"),
    [
        (
            "org.apache.hive.jdbc.HiveDriver",
            "META-INF/maven/org.apache.hive/hive-jdbc/pom.properties",
            "3.1.3",
        ),
        (
            "com.cloudera.impala.jdbc.Driver",
            "META-INF/maven/Impala/ImpalaJDBC42/pom.properties",
            "2.6.42.1076",
        ),
    ],
)
def test_version_falls_back_to_driver_maven_metadata(
    driver_class: str, pom_path: str, version: str
) -> None:
    content = jar(
        {
            "META-INF/MANIFEST.MF": "Manifest-Version: 1.0\n",
            "META-INF/maven/org.apache.httpcomponents/httpclient/pom.properties": "version=4.5.14\n",
            f"{driver_class.replace('.', '/')}.class": b"\xca\xfe",
            THRIFT: b"\xca\xfe",
            pom_path: f"#Created by Apache Maven\nversion = {version}\n",
        }
    )
    info = jdbc_drivers.inspect_jar(content, "driver-1.0.0.jar")
    assert info.version == version
    assert info.sha256 == hashlib.sha256(content).hexdigest()
    assert info.size == len(content)


def test_manifest_version_wins_over_maven_metadata_and_file_name() -> None:
    content = hive_jar(
        "2.3.9",
        **{"META-INF/maven/org.apache.hive/hive-jdbc/pom.properties": "version=3.1.3\n"},
    )
    assert jdbc_drivers.inspect_jar(content, "hive-jdbc-4.0.1.jar").version == "2.3.9"


@pytest.mark.parametrize(
    ("driver_class", "other_driver_pom"),
    [
        (
            "org.apache.hive.jdbc.HiveDriver",
            "META-INF/maven/Impala/ImpalaJDBC42/pom.properties",
        ),
        (
            "com.cloudera.impala.jdbc.Driver",
            "META-INF/maven/org.apache.hive/hive-jdbc/pom.properties",
        ),
    ],
)
def test_maven_dependency_versions_do_not_override_file_name(
    driver_class: str, other_driver_pom: str
) -> None:
    content = jar(
        {
            f"{driver_class.replace('.', '/')}.class": b"\xca\xfe",
            THRIFT: b"\xca\xfe",
            "META-INF/maven/org.apache.httpcomponents/httpclient/pom.properties": "version=4.5.14\n",
            other_driver_pom: "version=9.9.9\n",
        }
    )
    assert jdbc_drivers.inspect_jar(content, "driver-3.1.3.jar").version == "3.1.3"
    assert jdbc_drivers.inspect_jar(content, "driver.jar").version == ""


@pytest.mark.parametrize(
    "properties", ["artifactId=ImpalaJDBC42\n", "version=\nartifactId=ImpalaJDBC42\n"]
)
def test_missing_maven_version_still_falls_back_to_file_name(properties: str) -> None:
    content = jar(
        {
            "com/cloudera/impala/jdbc/Driver.class": b"\xca\xfe",
            "META-INF/maven/Impala/ImpalaJDBC42/pom.properties": properties,
        }
    )
    assert jdbc_drivers.inspect_jar(content, "impala-jdbc-2.6.42.1076.jar").version == "2.6.42.1076"


def test_jar_name_round_trip() -> None:
    sha = "a" * 64
    name = jdbc_drivers.jar_name("hive-jdbc", sha)
    assert name == f"hive-jdbc__{sha}.jar"
    assert jdbc_drivers.parse_jar_name(name) == ("hive-jdbc", sha)
    for bad in (f"{name}.part", "hive-jdbc__short.jar", f"unknown__{sha}.jar", "x.jar"):
        assert jdbc_drivers.parse_jar_name(bad) is None


def test_catalog_preference_covers_every_direct_query_kind() -> None:
    from contracts.connection import WAREHOUSE_KINDS

    assert set(jdbc_drivers.PREFERENCE) == set(WAREHOUSE_KINDS)
    for kind, order in jdbc_drivers.PREFERENCE.items():
        for driver in order:
            assert kind in jdbc_drivers.CATALOG[driver].kinds
