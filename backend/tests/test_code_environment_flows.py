from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import select, update

from contracts.flow import FlowNode, LandConfig
from contracts.outbound_policy import OutboundPolicyRules
from db.models import DataVersion, TableAsset, Workflow
from modules.data_platform import repository
from modules.flow import landing, nodes, runner
from modules.flow.frames import FrameWriter
from modules.flow.variables import VariablePool
from tests.test_flow_landing import env  # noqa: F401
from tests.test_tenant_scheduler_loops import app  # noqa: F401

pytestmark = pytest.mark.integration


def _context(factory, root, session, environment_id: str | None) -> nodes.NodeContext:
    return nodes.NodeContext(
        pool=VariablePool(),
        session=session,
        session_factory=factory,
        data_root=root,
        outbound_policy=OutboundPolicyRules(),
        client=None,  # type: ignore[arg-type]
        inputs=[],
        run=nodes.RunMeta(environment_id=environment_id),
        spool=root / "spool",
    )


def test_test_environment_landing_never_writes_production(env, monkeypatch) -> None:  # noqa: F811
    factory, _wid, spec, root = env
    with factory.begin() as s:
        repository.save_dataset(s, spec)
    written: list[str] = []
    real = landing.execute
    monkeypatch.setattr(
        landing,
        "execute",
        lambda config, **kw: written.append(config.dataset_id) or real(config, **kw),
    )
    monkeypatch.setattr(nodes, "_produced", lambda _ctx, _node: [])

    def frame():
        writer = FrameWriter(root / f"input_{uuid.uuid4().hex[:6]}", source="up")
        writer.add_rows([{"id": 1, "name": "a"}])
        return writer.finish()

    monkeypatch.setattr(nodes, "_input_frames", lambda _ctx, _node, _p: [frame()])
    node = FlowNode(
        id="land",
        kind="land",
        label="落地",
        config=LandConfig(
            dataset_id=spec.id,
            mode="incremental",
            expected_columns=spec.columns,
            expected_primary_key=spec.primary_key,
        ).model_dump(mode="json"),
    )

    with factory() as s:
        out = nodes.run_land(node, _context(factory, root, s, "env-test"))
    assert out.value["status"] == "preview" and written == []
    with factory() as s:
        assert not s.scalars(select(DataVersion).where(DataVersion.source_id == spec.id)).all()

    with factory.begin() as s:
        s.execute(
            update(TableAsset).where(TableAsset.id == spec.id).values(environment_id="env-test")
        )
    with factory() as s:
        out = nodes.run_land(node, _context(factory, root, s, "env-test"))
    assert written == [spec.id] and out.value["rows_written"] == 1


def test_test_environment_never_writes_back_to_data_sources() -> None:
    from contracts.flow import WriteConfig

    node = FlowNode(
        id="w",
        kind="write",
        label="写回",
        config=WriteConfig(connection_id="c1", table="t", mode="append").model_dump(mode="json"),
    )
    ctx = SimpleNamespace(run=nodes.RunMeta(environment_id="env-test"))

    original = nodes._gather_input
    try:
        nodes._gather_input = lambda _ctx, _node: [{"id": 1}]  # type: ignore[assignment]
        out = nodes.run_write(node, ctx)  # type: ignore[arg-type]
    finally:
        nodes._gather_input = original  # type: ignore[assignment]
    assert out.value["rows_written"] == 0 and "测试环境不写回" in out.note


def test_runs_know_their_environment_and_tests_have_no_schedules(app, env) -> None:  # noqa: F811
    factory, wid, _spec, _root = env
    with factory.begin() as s:
        s.execute(
            update(Workflow)
            .where(Workflow.id == wid)
            .values(environment_id="env-test", schedule="0 3 * * *", published_version=1)
        )
    with factory() as s:
        run = SimpleNamespace(
            id="r", workflow_id=wid, started_at=None, request={}, tenant_id="default"
        )
        assert runner._run_meta(s, run).environment_id == "env-test"  # type: ignore[arg-type]
    app.reconcile_jobs()
    assert f"workflow:{wid}" not in app.added
