import pytest
from pydantic import ValidationError

from contracts.errors import InvalidRequestError
from contracts.semantic_server import SemanticServerSettings
from modules.cube_gateway import runtime_config, versions

Rejected = (ValidationError, InvalidRequestError)
BASE = {(p.group, p.key): p for p in versions.base_params()}


def ok(values: dict) -> dict:
    shaped = SemanticServerSettings(values=values).values
    return runtime_config.validate(shaped, versions.catalog("1.7.8"), "1.7.8")


def test_规范化与范围() -> None:
    assert ok({"cube": {"CUBEJS_CONCURRENCY": " 6 "}})["cube"]["CUBEJS_CONCURRENCY"] == "6"
    assert ok({"pg": {"enable_mergejoin": "false"}})["pg"]["enable_mergejoin"] == "off"
    assert ok({"cube": {"CUBESQL_STREAM_MODE": "on"}})["cube"]["CUBESQL_STREAM_MODE"] == "true"
    assert ok({"pg": {"work_mem": "64MB"}})["pg"]["work_mem"] == "64MB"
    for bad in (
        {"cube": {"CUBEJS_CONCURRENCY": "0"}},
        {"cube": {"CUBEJS_CONCURRENCY": "65"}},
        {"cube": {"CUBEJS_CONCURRENCY": "6.5"}},
        {"cube": {"CUBEJS_DB_QUERY_LIMIT": "500000"}},
        {"cube": {"CUBEJS_LOG_LEVEL": "loud"}},
        {"pg": {"work_mem": "2GB"}},
        {"pg": {"max_parallel_workers_per_gather": "9"}},
        {"platform": {"cube_timeout_seconds": "0"}},
    ):
        with pytest.raises(Rejected):
            ok(bad)


def test_目录外的键与分组被拒() -> None:
    for bad in (
        {"cube": {"CUBEJS_API_SECRET": "x" * 40}},
        {"cube": {"CUBEJS_DEV_MODE": "true"}},
        {"cube": {"CUBEJS_TESSERACT_SQL_PLANNER": "false"}},
        {"evil": {"A": "1"}},
        {"pg": {"shared_buffers": "1GB"}},
        {"cubestore": {"CUBEJS_CONCURRENCY": "4"}},
    ):
        with pytest.raises(Rejected):
            ok(bad)


def test_交叉校验() -> None:
    with pytest.raises(Rejected):
        ok({"cube": {"CUBEJS_CONCURRENCY": "16", "CUBEJS_DB_MAX_POOL": "8"}})

    with pytest.raises(Rejected):
        ok({"cube": {"CUBEJS_DB_MAX_POOL": "4"}})
    with pytest.raises(Rejected):
        ok({"cube": {"CUBEJS_DB_QUERY_LIMIT": "600000", "CUBEJS_DB_QUERY_DEFAULT_LIMIT": "700000"}})
    with pytest.raises(Rejected):
        ok(
            {
                "cubestore": {
                    "CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE": "64MiB",
                    "CUBESTORE_CACHE_MAX_ENTRY_SIZE": "64MiB",
                }
            }
        )
    assert ok(
        {
            "cubestore": {
                "CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE": "64MiB",
                "CUBESTORE_CACHE_MAX_ENTRY_SIZE": "63MiB",
            }
        }
    )


def test_值不能带控制字符或引号注入() -> None:
    for bad in ("6\n", "6'; rm -rf /", "$(id)", "`id`", "6 7"):
        with pytest.raises(Rejected):
            ok({"cube": {"CUBEJS_CONCURRENCY": bad}})
    with pytest.raises(Rejected):
        ok({"pg": {"work_mem": "64MB -c log_statement=all"}})


def test_目录覆盖设计文档的全部分组() -> None:
    groups = {group for group, _ in BASE}
    assert groups == {"cube", "cube-refresh-worker", "pg", "cubestore", "platform"}
    assert ("platform", "cube_timeout_seconds") in BASE
    assert BASE[("cube", "CUBEJS_CONCURRENCY")].default == "8"
    assert all(not spec.restart for (group, _), spec in BASE.items() if group == "platform")


def test_只收_Cube_读得一致的写法() -> None:

    for bad in (
        {"cube": {"CUBEJS_DB_QUERY_TIMEOUT": "10000ms"}},
        {"cube": {"CUBEJS_MAX_REQUEST_SIZE": "0.5mb"}},
        {"cube": {"CUBEJS_MAX_REQUEST_SIZE": "1.5mb"}},
        {"cubestore": {"CUBESTORE_CACHE_MAX_SIZE": "1.5GiB"}},
        {"pg": {"work_mem": "1.5MB"}},
    ):
        with pytest.raises(Rejected):
            ok(bad)
    assert (
        ok({"cube": {"CUBEJS_DB_QUERY_TIMEOUT": "90s"}})["cube"]["CUBEJS_DB_QUERY_TIMEOUT"] == "90s"
    )
    assert ok({"cube": {"CUBEJS_MAX_REQUEST_SIZE": "10mb"}})
