from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/cube_deploy_check.py"
NOW = datetime(2026, 10, 12, 10, 0, tzinfo=timezone.utc)
SINCE = NOW - timedelta(seconds=10)
SERVICES = ("cube", "cube-refresh-worker", "cubestore")


def _load():
    assert SCRIPT.is_file(), "缺少能够发现代理失联的正式部署验收脚本"
    spec = importlib.util.spec_from_file_location("cube_deploy_check_under_test", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _snapshot():
    node = SimpleNamespace(id="local", role="primary", removed=False, last_seen_at=NOW)
    instances = [
        SimpleNamespace(
            service=service,
            reported_at=NOW,
            version="1.7.9",
            generation=2,
            running_generation=2,
            ready=service == "cube",
            drained=False,
            fallback=False,
            error="",
            target_version=None,
        )
        for service in SERVICES
    ]
    return node, instances


def test_本轮三个服务完整回报才能通过_不依赖集群默认目标() -> None:
    node, instances = _snapshot()
    assert _load().problems(node, instances, version="1.7.9", since=SINCE, now=NOW) == []


def test_滚动升级摘除期间已回报新版本和重启号即可完成部署() -> None:
    node, instances = _snapshot()
    instances[0].drained = True
    instances[0].target_version = "1.7.9"
    assert _load().problems(node, instances, version="1.7.9", since=SINCE, now=NOW) == []


@pytest.mark.parametrize("value", [None, NOW - timedelta(seconds=31), SINCE - timedelta(seconds=1)])
def test_代理没回报或本轮尚未心跳时即使Cube可查询也不能通过(value) -> None:
    node, instances = _snapshot()
    node.last_seen_at = value
    assert _load().problems(node, instances, version="1.7.9", since=SINCE, now=NOW)


@pytest.mark.parametrize("service", SERVICES)
@pytest.mark.parametrize("value", [None, NOW - timedelta(seconds=31), SINCE - timedelta(seconds=1)])
def test_每个服务都必须有本轮新鲜回报(service: str, value) -> None:
    node, instances = _snapshot()
    next(item for item in instances if item.service == service).reported_at = value
    issues = _load().problems(node, instances, version="1.7.9", since=SINCE, now=NOW)
    assert issues and any(service in issue for issue in issues)


@pytest.mark.parametrize("service", SERVICES)
@pytest.mark.parametrize(
    "field,value",
    [
        ("version", None),
        ("version", "1.7.8"),
        ("running_generation", None),
        ("running_generation", 1),
        ("fallback", True),
        ("error", "private-error-must-not-leak"),
    ],
)
def test_每个服务版本和重启号必须与本轮部署一致(service: str, field: str, value) -> None:
    node, instances = _snapshot()
    setattr(next(item for item in instances if item.service == service), field, value)
    issues = _load().problems(node, instances, version="1.7.9", since=SINCE, now=NOW)
    assert issues and any(service in issue for issue in issues)
    assert "private-error-must-not-leak" not in " ".join(issues)


@pytest.mark.parametrize("service", SERVICES)
def test_服务记录缺失不能通过(service: str) -> None:
    node, instances = _snapshot()
    issues = _load().problems(
        node,
        [item for item in instances if item.service != service],
        version="1.7.9",
        since=SINCE,
        now=NOW,
    )
    assert any(service in issue for issue in issues)


def test_Cube就绪回报为false不能通过() -> None:
    node, instances = _snapshot()
    instances[0].ready = False
    assert _load().problems(node, instances, version="1.7.9", since=SINCE, now=NOW)


@pytest.mark.parametrize("removed,role", [(True, "primary"), (False, "extension")])
def test_移除节点或错误角色不能通过(removed: bool, role: str) -> None:
    node, instances = _snapshot()
    node.removed, node.role = removed, role
    assert _load().problems(node, instances, version="1.7.9", since=SINCE, now=NOW)


def test_本机节点没注册不能通过() -> None:
    assert _load().problems(None, [], version="1.7.9", since=SINCE, now=NOW)


def _compose_version(config: dict) -> subprocess.CompletedProcess[str]:
    assert SCRIPT.is_file(), "缺少部署验收脚本"
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--compose-version"],
        input=json.dumps(config),
        capture_output=True,
        text=True,
        check=False,
    )


def test_验收版本取本次compose实际渲染值而非旧集群目标() -> None:
    config = {
        "services": {
            service: {
                "environment": {
                    "SHUZI_CUBE_VERSION": "1.7.9",
                    "CUBEJS_API_SECRET": "private-config-must-not-leak",
                }
            }
            for service in SERVICES
        }
    }
    result = _compose_version(config)
    assert result.returncode == 0
    assert result.stdout == "1.7.9\n" and result.stderr == ""


@pytest.mark.parametrize("change", ["missing", "inconsistent", "invalid"])
def test_渲染版本缺失不一致或非法时停止且不泄露配置(change: str) -> None:
    config = {
        "services": {
            service: {
                "environment": {
                    "SHUZI_CUBE_VERSION": "1.7.9",
                    "SECRET": "private-config-must-not-leak",
                }
            }
            for service in SERVICES
        }
    }
    if change == "missing":
        del config["services"]["cubestore"]
    else:
        config["services"]["cubestore"]["environment"]["SHUZI_CUBE_VERSION"] = (
            "1.7.8" if change == "inconsistent" else "private-version-must-not-leak"
        )
    result = _compose_version(config)
    assert result.returncode != 0
    assert "private-" not in result.stdout + result.stderr


def test_控制库验收只读_不会提交或修改集群(monkeypatch) -> None:
    from db import session as db_session

    commands = []
    marker = object()

    class ReadSession:
        def __init__(self, engine):
            assert engine is marker

        def __enter__(self):
            return self

        def __exit__(self, *_):
            commands.append("close")

        def execute(self, statement):
            commands.append(str(statement))

        def get(self, model, key):
            assert key == "local"
            commands.append("read-node")
            return None

        def scalars(self, statement):
            assert statement.compile().params == {"node_id_1": "local"}
            commands.append("read-instances")
            return []

    monkeypatch.setattr("sqlalchemy.orm.Session", ReadSession)
    monkeypatch.setattr(db_session, "get_engine", lambda: marker)
    assert _load().load_snapshot() == (None, [])
    assert commands == ["SET TRANSACTION READ ONLY", "read-node", "read-instances", "close"]


def test_数据库异常不把内部地址或连接密码写入日志(monkeypatch, capsys) -> None:
    module = _load()

    def fail():
        raise RuntimeError("postgresql://private-database-secret-must-not-leak")

    monkeypatch.setattr(module, "load_snapshot", fail)
    assert module.main(["--version", "1.7.9", "--since", str(SINCE.timestamp())]) == 1
    captured = capsys.readouterr()
    assert "private-" not in captured.out + captured.err
    assert "无法读取运行心跳或 readyz" in captured.err
