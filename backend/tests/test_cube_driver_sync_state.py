from __future__ import annotations

from types import SimpleNamespace

import pytest

from modules.cube_gateway import drivers

JAR = "impala-jdbc__" + "a" * 64 + ".jar"


@pytest.mark.parametrize("current_exists", [False, True])
@pytest.mark.parametrize("loaded", [[], [JAR]])
@pytest.mark.parametrize(
    "error,state,message",
    [
        ("JDBC_SYNC_IN_PROGRESS", "syncing", ""),
        ("manifest write failed", "sync_failed", "manifest write failed"),
    ],
)
def test_manifest_state_precedes_present_and_loaded_files(
    current_exists, loaded, error, state, message
):
    node = SimpleNamespace(id="local", jars=[JAR], jars_error=error)
    instance = SimpleNamespace(id="local:cube", service="cube", jars=loaded)
    current = SimpleNamespace(sha256="a" * 64) if current_exists else None
    result = drivers._status(node, instance, False, "impala-jdbc", current)
    if current_exists or loaded:
        assert result.state == state and result.message == message
    else:
        assert result.state == "missing"


def test_manifest_pending_keeps_offline_and_unknown_priorities():
    node = SimpleNamespace(id="local", jars=[JAR], jars_error="JDBC_SYNC_IN_PROGRESS")
    instance = SimpleNamespace(id="local:cube", service="cube", jars=None)
    current = SimpleNamespace(sha256="a" * 64)
    assert drivers._status(node, instance, True, "impala-jdbc", current).state == "offline"
    assert drivers._status(node, instance, False, "impala-jdbc", current).state == "unknown"
