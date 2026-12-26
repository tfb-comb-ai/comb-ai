from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

import pytest

from modules.flow import runner


class _Session:
    def __init__(self) -> None:
        self.info: dict[str, Any] = {}

    def __enter__(self) -> _Session:
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def commit(self) -> None:
        pass


def test_产出先进缓存再标完成(monkeypatch: pytest.MonkeyPatch) -> None:
    order: list[str] = []
    monkeypatch.setattr(runner.repository, "mark_node", lambda *_a, **_k: order.append("完成"))
    handle = runner._progress(_Session, "run-1", cache=lambda _node: order.append("缓存"))

    handle(
        {
            "type": "node_finished",
            "step": {"node_id": "n1", "label": "取数", "kind": "http", "status": "success"},
        }
    )

    assert order == ["缓存", "完成"]


@pytest.fixture
def db():
    from sqlalchemy import create_engine, delete, text
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import NullPool

    from core.settings import get_settings
    from db.models import FlowDebugCache, Workflow, WorkflowNodeRun, WorkflowRun

    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1 FROM flow_debug_cache LIMIT 0"))
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    wid = "wf_display_" + uuid.uuid4().hex[:8]
    with factory.begin() as s:
        s.add(Workflow(id=wid, name=wid))
    yield factory, wid
    with factory.begin() as s:
        runs = [r.id for r in s.query(WorkflowRun).filter(WorkflowRun.workflow_id == wid)]
        s.execute(delete(WorkflowNodeRun).where(WorkflowNodeRun.run_id.in_(runs)))
        s.execute(delete(WorkflowRun).where(WorkflowRun.workflow_id == wid))
        s.execute(delete(FlowDebugCache).where(FlowDebugCache.workflow_id == wid))
        s.execute(delete(Workflow).where(Workflow.id == wid))
    engine.dispose()


def _run(factory, wid: str, version: int, tmp_path: Path) -> list[str]:
    from sqlalchemy import select

    from contracts.flow import FlowNode, FlowSpec
    from db.models import FlowDebugCache, WorkflowRun
    from modules.flow import repository

    spec = FlowSpec(
        nodes=[
            FlowNode(id="start", kind="start", label="开始"),
            FlowNode(id="end", kind="end", label="结束"),
        ],
        edges=[{"source": "start", "target": "end"}],
    )
    with factory.begin() as s:
        run_id = repository.enqueue_run(
            s,
            workflow_id=wid,
            version=version,
            trigger_type="manual",
            actor_id="tester",
            request={"kind": "adhoc", "spec": spec.model_dump(mode="json"), "params": {}},
        ).id
    with factory() as s:
        run = s.get(WorkflowRun, run_id)
    assert runner.execute(run, session_factory=factory, data_root=tmp_path).status == "success"
    with factory() as s:
        return sorted(
            s.scalars(
                select(FlowDebugCache.node_label).where(FlowDebugCache.workflow_id == wid)
            ).all()
        )


@pytest.mark.integration
def test_草稿运行写缓存_发布版本的运行不写(db, tmp_path: Path) -> None:
    factory, wid = db
    assert _run(factory, wid, 3, tmp_path) == []
    assert _run(factory, wid, 0, tmp_path) == ["end", "start"]
