from types import SimpleNamespace

import pytest

from contracts.errors import ForbiddenError
from modules.cube_gateway import registry as cube_registry
from modules.governance import cube_context
from modules.governance.tokens import Principal


def test_cube_context_separates_compiled_model_from_snapshot_binding() -> None:
    artifact = cube_registry.Artifact(
        id="a" * 64,
        semantic_revision="b" * 64,
        source_id="source",
        version_id="v1",
        definition={
            "snapshots": {
                "Orders": {
                    "dataset_id": "source",
                    "version": "v1",
                    "snapshot_id": "c" * 64,
                }
            }
        },
        model={"cubes": [], "views": []},
        model_key="d" * 64,
    )

    assert cube_registry.cube_context(artifact, groups=["finance"]) == {
        "kind": "cube-query",
        "model": "d" * 64,
        "artifact": artifact.id,
        "snapshotRequired": True,
        "snapshots": {"Orders": "c" * 64},
        "groups": ["finance"],
    }


def test_trusted_context_comes_only_from_bound_principal(monkeypatch) -> None:
    session = SimpleNamespace(info={})
    principal = Principal(
        actor_type="user",
        actor_id="analyst",
        role="viewer",
        tenant_id="tenant-a",
    )

    monkeypatch.setattr(cube_context, "reachable_ids", lambda current, actor: {"space-b"})
    cube_context.bind(session, principal)

    assert cube_context.identity(session) == {
        "tenant": "tenant-a",
        "actor": "analyst",
        "actor_type": "user",
        "groups": ["viewer"],
        "spaces": ["space-b"],
    }


def test_trusted_context_rejects_unbound_execution() -> None:
    with pytest.raises(ForbiddenError, match="可信身份"):
        cube_context.identity(SimpleNamespace(info={}))


def test_export_worker_rechecks_current_user_authorization(monkeypatch) -> None:
    session = SimpleNamespace(info={})
    record = SimpleNamespace(
        actor_type="user",
        requested_by="analyst",
        tenant_id="tenant-a",
        auth_version=3,
        query={"model_id": "model-a"},
    )
    monkeypatch.setattr(cube_context.users, "live_state", lambda current, actor: ("viewer", 3))
    monkeypatch.setattr(cube_context, "reachable_ids", lambda current, actor: {"space-b"})
    calls = []
    monkeypatch.setattr(
        cube_context,
        "require_resource",
        lambda current, actor, kind, rid, action: calls.append((rid, action)),
    )

    cube_context.bind_export(session, record)

    assert cube_context.identity(session)["spaces"] == ["space-b"]
    assert calls == [("model-a", "use"), ("model-a", "export")]


def test_export_worker_rejects_revoked_user(monkeypatch) -> None:
    record = SimpleNamespace(
        actor_type="user",
        requested_by="analyst",
        tenant_id="tenant-a",
        auth_version=3,
    )
    monkeypatch.setattr(cube_context.users, "live_state", lambda current, actor: ("viewer", 4))

    with pytest.raises(ForbiddenError, match="失效"):
        cube_context.bind_export(SimpleNamespace(info={}), record)


def test_background_jobs_recognise_the_dev_identity_only_in_dev_mode(monkeypatch) -> None:

    from contracts.errors import ForbiddenError
    from core.settings import get_settings
    from db.models import ExportJobRecord
    from modules.governance import cube_context
    from modules.governance.tokens import DEV_PRINCIPAL

    record = ExportJobRecord(requested_by="dev", actor_type="user", tenant_id="default")
    monkeypatch.setattr(cube_context.users, "live_state", lambda session, actor: None)
    monkeypatch.setenv("DEV_SKIP_AUTH", "true")
    get_settings.cache_clear()
    try:
        assert cube_context.job_principal(None, record) == DEV_PRINCIPAL  # type: ignore[arg-type]
        monkeypatch.setenv("DEV_SKIP_AUTH", "false")
        get_settings.cache_clear()
        with pytest.raises(ForbiddenError):
            cube_context.job_principal(None, record)  # type: ignore[arg-type]
    finally:
        get_settings.cache_clear()
