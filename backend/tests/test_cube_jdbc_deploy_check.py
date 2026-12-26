from __future__ import annotations

import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/cube_jdbc_deploy_check.py"
NOW = datetime(2026, 10, 13, tzinfo=timezone.utc)
SINCE = NOW - timedelta(seconds=10)
JAR = "impala-jdbc__" + "a" * 64 + ".jar"


def _load():
    assert SCRIPT.is_file(), "部署尚未等待预置 JDBC 同步并判断必要的本机重启"
    spec = importlib.util.spec_from_file_location("cube_jdbc_deploy_check_under_test", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _snapshot():
    return SimpleNamespace(
        removed=False, role="primary", last_seen_at=NOW, jars=[JAR], jars_error=""
    ), [
        SimpleNamespace(service=service, reported_at=NOW, jars=[JAR])
        for service in ("cube", "cube-refresh-worker", "cubestore")
    ]


def _services(node, instances, expected=None):
    return _load().restart_services(
        node, instances, expected={JAR} if expected is None else expected, since=SINCE, now=NOW
    )


def test_synced_and_loaded_drivers_need_no_restart():
    assert _services(*_snapshot()) == []


@pytest.mark.parametrize("service", ["cube", "cube-refresh-worker"])
@pytest.mark.parametrize("loaded", [None, [], ["hive-jdbc__" + "b" * 64 + ".jar"]])
def test_only_consuming_service_with_different_loaded_list_is_restarted(service, loaded):
    node, instances = _snapshot()
    next(item for item in instances if item.service == service).jars = loaded
    assert _services(node, instances) == [service]


def test_no_active_drivers_still_require_a_registered_fresh_proxy():
    with pytest.raises(ValueError):
        _services(None, [], expected=set())


def test_removing_all_drivers_restarts_consumers_that_still_have_old_jars():
    node, instances = _snapshot()
    assert _services(node, instances, expected=set()) == ["cube", "cube-refresh-worker"]
    for instance in instances:
        instance.jars = []
    assert _services(node, instances, expected=set()) == []


@pytest.mark.parametrize("expected", [set(), {JAR}])
def test_a_pending_manifest_commit_cannot_be_treated_as_synced_even_when_jar_exists(expected):
    node, instances = _snapshot()
    node.jars_error = "JDBC_SYNC_IN_PROGRESS"
    with pytest.raises(ValueError):
        _services(node, instances, expected=expected)


@pytest.mark.parametrize(
    "field,value",
    [
        ("jars", []),
        ("jars", None),
        ("last_seen_at", None),
        ("last_seen_at", NOW - timedelta(seconds=31)),
        ("last_seen_at", SINCE - timedelta(seconds=1)),
        ("removed", True),
        ("role", "extension"),
        ("jars_error", "private-url-must-not-leak"),
    ],
)
def test_missing_sync_stale_heartbeat_or_agent_error_cannot_trigger_a_restart(field, value):
    node, instances = _snapshot()
    setattr(node, field, value)
    with pytest.raises(ValueError) as error:
        _services(node, instances)
    assert "private-url-must-not-leak" not in str(error.value)


def test_extra_in_use_jars_on_disk_do_not_require_a_restart():
    node, instances = _snapshot()
    node.jars.append("hive-jdbc__" + "b" * 64 + ".jar")
    assert _services(node, instances) == []


def test_missing_or_stale_consuming_instance_cannot_be_treated_as_loaded():
    node, instances = _snapshot()
    with pytest.raises(ValueError):
        _services(node, instances[1:])
    instances[0].reported_at = NOW - timedelta(seconds=40)
    with pytest.raises(ValueError):
        _services(node, instances)


def test_cli_outputs_only_controlled_service_names_and_require_loaded_fails(monkeypatch, capsys):
    module = _load()
    node, instances = _snapshot()
    instances[0].jars = []
    monkeypatch.setattr(module, "load_snapshot", lambda: (node, instances, {JAR}))
    monkeypatch.setattr(module, "current_time", lambda: NOW)
    assert module.main(["--since", str(SINCE.timestamp())]) == 0
    assert capsys.readouterr().out.strip() == "cube"
    assert module.main(["--since", str(SINCE.timestamp()), "--require-loaded"]) == 1
    assert "cube" in capsys.readouterr().err
