from __future__ import annotations

import re
from pathlib import Path

import pytest
import yaml

from contracts.errors import InvalidRequestError
from modules.cube_gateway import versions

COMPOSE = Path(__file__).resolve().parents[2] / "cube" / "compose.yml"


def test_清单含当前版本_镜像与现有_compose_一致() -> None:
    current = versions.get(versions.DEFAULT_VERSION)
    assert current.version == "1.8.31" and current.status == "stable"
    compose = COMPOSE.read_text()
    assert current.cube_image in compose
    assert current.cubestore_image in compose


def test_部署脚本和各编排的默认版本都是当前默认版本() -> None:

    root = Path(__file__).resolve().parents[2]
    current = versions.get(versions.DEFAULT_VERSION)
    files = [
        "docker-compose.yml",
        "docker-compose.prod.yml",
        "docker-compose.quickstart.yml",
        "cube/compose.yml",
        "backend/modules/cube_gateway/node/compose.yml",
    ]
    for name in files:
        text = (root / name).read_text()
        found = set(re.findall(r"_VERSION:-(\d+\.\d+\.\d+)", text))
        found |= set(re.findall(r"cubejs/cube(?:store)?:v(\d+\.\d+\.\d+)", text))
        assert found == {versions.DEFAULT_VERSION}, name
        assert current.cube_image in text and current.cubestore_image in text, name

    deploy = (root / "scripts/deploy.sh").read_text()
    assert not re.search(r'"\d+\.\d+\.\d+"', deploy)
    migration = (root / "backend/db/migrations/versions/0109_cube_cluster.py").read_text()
    assert "DEFAULT_VERSION" in migration and "1.7.8" not in migration


def test_行为开关按版本_高版本继承最近清单_未知按默认() -> None:
    assert versions.behavior("1.7.8", "tesseract_view_raw_time_double_tz") is True

    assert versions.behavior(None, "tesseract_view_raw_time_double_tz") is False
    assert versions.behavior(None, "tesseract_view_raw_time_single_tz") is True
    assert versions.behavior("1.0.0", "tesseract_view_raw_time_double_tz") is True
    assert versions.behavior("9.9.9", "tesseract_view_raw_time_double_tz") is False
    assert versions.behavior("9.9.9", "tesseract_view_raw_time_single_tz") is True
    assert versions.behavior("1.7.8", "no_such_flag") is False


def test_生产验证的1_7_50只撤一次时区_旧版仍撤两次() -> None:
    assert versions.behavior("1.7.8", "tesseract_view_raw_time_double_tz") is True
    assert versions.behavior("1.7.8", "tesseract_view_raw_time_single_tz") is False
    assert versions.behavior("1.7.50", "tesseract_view_raw_time_double_tz") is False
    assert versions.behavior("1.7.50", "tesseract_view_raw_time_single_tz") is True
    trial = versions.get("1.7.50")
    assert trial.status == "trial" and trial.params == versions.ParamDelta()
    assert trial.cube_image == (
        "cubejs/cube:v1.7.50-jdk@sha256:"
        "3de8c1c62aa7ddae795a2d32e38292894846788a03aa4401529867ddb73af96f"
    )
    assert trial.cubestore_image == (
        "cubejs/cubestore:v1.7.50@sha256:"
        "689511050c5a43854da70d93ef59620fe11534091e7d6714b3662626adf87d6f"
    )


@pytest.mark.parametrize(
    ("version", "double", "single"),
    [
        ("1.7.31", True, False),
        ("1.7.32", False, True),
        ("1.7.40", False, True),
        ("1.7.50", False, True),
        (None, False, True),
        ("1.8.31", False, True),
    ],
)
def test_官方1_7_32兼容边界后的版本只撤一次_未知仍默认(version, double, single) -> None:
    assert versions.behavior(version, "tesseract_view_raw_time_double_tz") is double
    assert versions.behavior(version, "tesseract_view_raw_time_single_tz") is single


def test_清单外的版本拒绝() -> None:
    with pytest.raises(InvalidRequestError):
        versions.get("9.9.9")


def test_镜像必须按摘要固定(tmp_path: Path) -> None:
    bad = tmp_path / "versions.yml"
    bad.write_text(
        yaml.safe_dump(
            [
                {
                    "version": "1.7.8",
                    "status": "stable",
                    "cube_image": "cubejs/cube:v1.7.8",
                    "cubestore_image": "cubejs/cubestore:v1.7.8",
                }
            ]
        )
    )
    with pytest.raises(ValueError, match="sha256"):
        versions.parse(bad)


IMAGES = {
    "cube_image": "cubejs/cube:v1@sha256:" + "0" * 64,
    "cubestore_image": "cubejs/cubestore:v1@sha256:" + "0" * 64,
}


@pytest.fixture
def manifest(monkeypatch: pytest.MonkeyPatch):

    def use(*items: dict) -> None:
        listed = tuple(versions.Version.model_validate({**IMAGES, **item}) for item in items)
        monkeypatch.setattr(versions, "load", lambda: listed)
        versions.catalog.cache_clear()

    yield use
    versions.catalog.cache_clear()


NEW = {
    "group": "cube",
    "key": "CUBEJS_NEW",
    "kind": "int",
    "minimum": 1,
    "maximum": 9,
    "default": "2",
    "description": {"zh": "新参数", "en": "New"},
}


def test_参数差异按版本累积_清单外的版本按不高于它的清单版本(manifest) -> None:
    manifest(
        {"version": "1.7.8", "status": "stable"},
        {
            "version": "1.7.32",
            "status": "trial",
            "params": {
                "add": [NEW],
                "remove": ["cube.CUBESQL_STREAM_MODE"],
                "change": {"cube.CUBEJS_CONCURRENCY": {"default": "16", "maximum": 128}},
            },
        },
        {
            "version": "1.7.50",
            "status": "trial",
            "params": {"rename": {"cube.CUBEJS_MAX_SESSIONS": "CUBEJS_SQL_SESSIONS"}},
        },
    )
    old = versions.catalog("1.7.8").specs
    assert ("cube", "CUBESQL_STREAM_MODE") in old and ("cube", "CUBEJS_NEW") not in old
    assert old[("cube", "CUBEJS_CONCURRENCY")].default == "8"
    for version in ("1.7.32", "1.7.40", "1.7.50", "9.9.9"):
        specs = versions.catalog(version).specs
        assert ("cube", "CUBESQL_STREAM_MODE") not in specs
        assert specs[("cube", "CUBEJS_NEW")].description["zh"] == "新参数"
        concurrency = specs[("cube", "CUBEJS_CONCURRENCY")]
        assert (concurrency.default, concurrency.maximum, concurrency.minimum) == ("16", 128, 1)
    renamed = versions.catalog("1.7.50")
    assert ("cube", "CUBEJS_MAX_SESSIONS") not in renamed.specs
    assert renamed.specs[("cube", "CUBEJS_SQL_SESSIONS")].default == "1024"
    assert renamed.renamed[("cube", "CUBEJS_SQL_SESSIONS")] == ("CUBEJS_MAX_SESSIONS",)
    assert ("cube", "CUBEJS_MAX_SESSIONS") in versions.catalog("1.7.32").specs

    assert (
        versions.catalog(None)
        == versions.catalog("bogus")
        == versions.catalog(versions.DEFAULT_VERSION)
    )


@pytest.mark.parametrize(
    "params",
    [
        {"remove": ["cube.CUBEJS_NOPE"]},
        {"remove": ["CUBEJS_CONCURRENCY"]},
        {"change": {"cube.CUBEJS_NOPE": {"default": "1"}}},
        {"rename": {"cube.CUBEJS_NOPE": "CUBEJS_X"}},
        {"rename": {"cube.CUBEJS_CONCURRENCY": "CUBEJS_DB_MAX_POOL"}},
        {"add": [{**NEW, "key": "CUBEJS_CONCURRENCY"}]},
        {"add": [{**NEW, "description": {"zh": "只有中文"}}]},
        {"change": {"cube.CUBEJS_CONCURRENCY": {"kind": "bool"}}},
    ],
)
def test_写错的参数差异加载时就报(tmp_path: Path, params: dict) -> None:
    bad = tmp_path / "versions.yml"
    bad.write_text(
        yaml.safe_dump([{**IMAGES, "version": "1.7.8", "status": "stable", "params": params}])
    )
    with pytest.raises(ValueError):
        versions.parse(bad)


def test_现有清单与基础清单的合成结果不变() -> None:
    base = list(versions.base_params())
    assert len(base) == 43
    for item in versions.load():
        assert list(versions.catalog(item.version).specs.values()) == base


def test_每个版本号格式合法且不重复() -> None:
    listed = [v.version for v in versions.load()]
    assert len(listed) == len(set(listed))
    assert all(re.fullmatch(r"\d+\.\d+\.\d+", v) for v in listed)


@pytest.mark.parametrize(
    ("version", "ok"),
    [("1.7.8", False), ("1.7.50", False), ("1.8.17", False), ("1.8.18", True),
     ("1.8.22", True), ("1.8.31", True)],
)  # fmt: skip
def test_视图访问策略和签名上下文快照能一起用的版本(version: str, ok: bool) -> None:

    assert versions.behavior(version, "access_policy_keeps_security_context") is ok
