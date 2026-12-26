from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock

from sqlalchemy import true

from apps.api.routers import jobs
from apps.api.routers.jobs import _job_of_workflow
from db.models import CollectionJob, ExportJobRecord, LandingJob, WorkflowRun
from modules.governance.tokens import Principal


def test_finished_workflow_job_keeps_history_details() -> None:
    started = datetime(2026, 9, 23, tzinfo=timezone.utc)
    run = WorkflowRun(
        id="run-1",
        workflow_id="workflow-1",
        version=3,
        trigger_type="schedule",
        status="success",
        actor_id="operator-1",
        started_at=started,
        finished_at=started,
        rows_written=12,
        version_id="output-1",
        lane="default",
    )

    job = _job_of_workflow(run, "每日同步")

    assert (job.id, job.title, job.workflow_id) == ("run-1", "每日同步", "workflow-1")
    assert (job.version, job.trigger_type, job.rows_written, job.version_id) == (
        3,
        "schedule",
        12,
        "output-1",
    )
    assert job.status == "success"
    assert job.detail_href == "/workflows/runs?run=run-1"


def test_job_list_resolves_workflow_name_without_losing_run_id(monkeypatch) -> None:
    started = datetime(2026, 9, 23, tzinfo=timezone.utc)
    run = WorkflowRun(
        id="run-1",
        workflow_id="workflow-1",
        version=3,
        trigger_type="schedule",
        status="success",
        actor_id="operator-1",
        started_at=started,
        finished_at=started + timedelta(hours=1),
        lane="default",
        rows_written=12,
    )
    long_run = WorkflowRun(
        id="run-2",
        workflow_id="workflow-1",
        version=2,
        trigger_type="manual",
        status="success",
        actor_id="operator-1",
        started_at=started - timedelta(days=1),
        finished_at=started + timedelta(hours=2),
        lane="default",
        rows_written=5,
    )
    session = MagicMock()
    session.execute.return_value.__iter__.return_value = iter([("workflow-1", "每日同步")])
    monkeypatch.setattr(jobs, "_pick", lambda *args: [run, long_run])
    monkeypatch.setattr(jobs, "_count", lambda *args: 0)

    monkeypatch.setattr(
        jobs,
        "_resource_filters",
        lambda *args: {
            model: true() for model in (WorkflowRun, LandingJob, ExportJobRecord, CollectionJob)
        },
    )

    result = jobs.list_jobs(
        session,
        Principal(actor_type="user", actor_id="operator-1", role="viewer"),
        bucket="done",
        kind="workflow",
        limit=200,
    )

    assert [(item.id, item.title) for item in result.items] == [
        ("run-1", "每日同步"),
        ("run-2", "每日同步"),
    ]
