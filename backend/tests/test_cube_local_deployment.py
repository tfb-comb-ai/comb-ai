from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from contracts.cube_cluster import NodeHeartbeat
from core.settings import get_settings
from db.models import CubeCluster, CubeInstance, CubeNode, CubeRelease, CubeRollingJob
from tests.test_cube_cluster_api import AGENT_SECRET, SECRET, _token, client_for
from tests.test_cube_cluster_api import engine as engine  # noqa: F401

pytestmark = pytest.mark.integration
API = "/api/v1/internal/cube/local-deployment"
LOCAL = {"X-Shuzi-Agent-Secret": AGENT_SECRET}
NOW = datetime.now(timezone.utc)
TARGET = "1.8.4"
CUBE_IMAGE = "cubejs/cube:v1.8.4-jdk@sha256:" + "a" * 64
STORE_IMAGE = "cubejs/cubestore:v1.8.4@sha256:" + "b" * 64


def seed(
    engine: Engine,
    *,
    step: str = "waiting_pipeline",
    status: str = "running",
    automatic: bool = True,
) -> str:
    with Session(engine) as session:
        session.merge(
            CubeRelease(version=TARGET, cube_image=CUBE_IMAGE, cubestore_image=STORE_IMAGE)
        )
        session.add(
            CubeNode(id="local", cluster_id="default", role="primary", deployment_mode="host")
        )
        session.flush()
        for service in ("cube", "cube-refresh-worker", "cubestore"):
            session.add(
                CubeInstance(
                    id=f"local:{service}",
                    node_id="local",
                    service=service,
                    version="1.7.8",
                    target_version=TARGET,
                    drained=service == "cube",
                    reported_at=NOW - timedelta(minutes=1),
                )
            )
        job = CubeRollingJob(
            cluster_id="default",
            kind="upgrade",
            automatic=automatic,
            target_version=TARGET,
            instances=["local:cube"],
            position=0,
            step=step,
            status=status,
            step_started_at=NOW,
            updated_at=NOW,
        )
        session.add(job)
        session.commit()
        return job.id


def post(client, job_id: str, phase: str = "api", status: str = "applied", error: str = ""):
    return client.post(
        f"{API}/result",
        headers=LOCAL,
        json={"job_id": job_id, "phase": phase, "status": status, "error": error},
    )


def test_idle_has_no_deployment_command(engine: Engine) -> None:  # noqa: F811
    response = client_for(engine, None).get(API, headers=LOCAL)
    assert response.status_code == 200
    assert response.json() is None


def test_old_manual_upgrade_is_not_consumed_by_host_deployer(engine: Engine) -> None:  # noqa: F811
    job_id = seed(engine, automatic=False)
    client = client_for(engine, None)
    assert client.get(API, headers=LOCAL).json() is None
    assert post(client, job_id).status_code == 409


@pytest.mark.parametrize(
    "phase,step", [("api", "waiting_pipeline"), ("dependencies", "waiting_dependencies")]
)
def test_current_phase_gets_the_same_pinned_images(engine: Engine, phase: str, step: str) -> None:  # noqa: F811
    job_id = seed(engine, step=step)
    response = client_for(engine, None).get(API, headers=LOCAL)
    assert response.status_code == 200, response.text
    assert response.json() == {
        "job_id": job_id,
        "version": TARGET,
        "phase": phase,
        "rollback": False,
        "images": {"cube": CUBE_IMAGE, "cube-refresh-worker": CUBE_IMAGE, "cubestore": STORE_IMAGE},
    }


def test_images_follow_the_configured_mirror(engine: Engine, monkeypatch) -> None:  # noqa: F811
    seed(engine)
    monkeypatch.setenv("CUBE_IMAGE_MIRROR", "mirror.example")
    get_settings.cache_clear()
    images = client_for(engine, None).get(API, headers=LOCAL).json()["images"]
    assert images["cube"] == "mirror.example/" + CUBE_IMAGE
    assert images["cubestore"] == "mirror.example/" + STORE_IMAGE


@pytest.mark.parametrize("step", ["drain", "draining", "waiting", "dependencies_applied"])
def test_other_steps_do_not_deploy_early(engine: Engine, step: str) -> None:  # noqa: F811
    seed(engine, step=step)
    assert client_for(engine, None).get(API, headers=LOCAL).json() is None


@pytest.mark.parametrize("status", ["done", "failed"])
def test_finished_job_has_no_command(engine: Engine, status: str) -> None:  # noqa: F811
    seed(engine, status=status)
    assert client_for(engine, None).get(API, headers=LOCAL).json() is None


@pytest.mark.parametrize("step", ["waiting_pipeline", "waiting_dependencies"])
def test_waiting_on_remote_instance_does_not_deploy_local(engine: Engine, step: str) -> None:  # noqa: F811
    job_id = seed(engine, step=step)
    with Session(engine) as session:
        job = session.get(CubeRollingJob, job_id)
        job.instances = ["remote:cube", "local:cube"]
        session.commit()
    assert client_for(engine, None).get(API, headers=LOCAL).json() is None


def test_local_target_must_match_the_job_before_api_deployment(engine: Engine) -> None:  # noqa: F811
    seed(engine)
    with Session(engine) as session:
        session.get(CubeInstance, "local:cube").target_version = "1.7.8"
        session.commit()
    assert client_for(engine, None).get(API, headers=LOCAL).json() is None


@pytest.mark.parametrize(
    "headers", [{}, {"X-Shuzi-Agent-Secret": "wrong"}, {"X-Cube-Model-Secret": SECRET}]
)
def test_only_the_dedicated_local_secret_can_access_protocol(engine: Engine, headers: dict) -> None:  # noqa: F811
    client = client_for(engine, None)
    assert client.get(API, headers=headers).status_code == 401
    response = client.post(
        f"{API}/result",
        headers=headers,
        json={"job_id": "missing", "phase": "api", "status": "applied"},
    )
    assert response.status_code == 401


def test_registration_token_cannot_deploy_even_with_local_secret(engine: Engine) -> None:  # noqa: F811
    token, _ = _token(engine)
    headers = {**LOCAL, "X-Shuzi-Join-Token": token}
    client = client_for(engine, None)
    assert client.get(API, headers=headers).status_code == 403
    response = client.post(
        f"{API}/result",
        headers=headers,
        json={"job_id": "missing", "phase": "api", "status": "applied"},
    )
    assert response.status_code == 403


def test_unconfigured_agent_secret_does_not_enable_model_secret_fallback(
    engine: Engine, monkeypatch
) -> None:  # noqa: F811
    monkeypatch.setenv("CUBE_AGENT_SECRET", "")
    get_settings.cache_clear()
    response = client_for(engine, None).get(API, headers={"X-Cube-Model-Secret": SECRET})
    assert response.status_code == 401


def test_api_applied_waits_for_actual_heartbeat_and_pilot(engine: Engine) -> None:  # noqa: F811
    job_id = seed(engine)
    client = client_for(engine, None)
    assert post(client, job_id).status_code == 204
    with Session(engine) as session:
        job = session.get(CubeRollingJob, job_id)
        row = session.get(CubeInstance, "local:cube")
        assert job.status == "running" and job.step == "waiting"
        assert row.drained and row.version == "1.7.8" and row.target_version == TARGET
        accepted_at = job.step_started_at
    assert post(client, job_id).status_code == 204
    with Session(engine) as session:
        assert session.get(CubeRollingJob, job_id).step_started_at == accepted_at


def test_dependency_applied_cannot_finish_without_fresh_service_versions(engine: Engine) -> None:  # noqa: F811
    job_id = seed(engine, step="waiting_dependencies")
    client = client_for(engine, None)
    assert post(client, job_id, phase="dependencies").status_code == 204
    assert post(client, job_id, phase="dependencies").status_code == 204
    with Session(engine) as session:
        job = session.get(CubeRollingJob, job_id)
        assert job.status == "running" and job.step == "dependencies_applied"
        assert session.get(CubeInstance, "local:cubestore").version == "1.7.8"


@pytest.mark.parametrize(
    "phase,step", [("dependencies", "waiting_pipeline"), ("dependencies", "waiting")]
)
def test_future_phase_cannot_skip_api_validation(engine: Engine, phase: str, step: str) -> None:  # noqa: F811
    job_id = seed(engine, step=step)
    assert post(client_for(engine, None), job_id, phase=phase).status_code == 409
    with Session(engine) as session:
        assert session.get(CubeRollingJob, job_id).step == step


@pytest.mark.parametrize("step", ["waiting", "waiting_dependencies", "dependencies_applied"])
def test_old_api_failure_cannot_overwrite_the_accepted_phase(engine: Engine, step: str) -> None:  # noqa: F811
    job_id = seed(engine, step=step)
    assert (
        post(client_for(engine, None), job_id, status="failed", error="late result").status_code
        == 204
    )
    with Session(engine) as session:
        job = session.get(CubeRollingJob, job_id)
        assert job.status == "running" and job.step == step and job.error == ""


@pytest.mark.parametrize(
    "phase,step", [("api", "waiting_pipeline"), ("dependencies", "waiting_dependencies")]
)
def test_failure_clears_all_local_targets_and_keeps_api_drained(
    engine: Engine, phase: str, step: str
) -> None:  # noqa: F811
    job_id = seed(engine, step=step)
    error = f"pull failed password=hunter2 https://user:pwd@registry.example token=very-secret {AGENT_SECRET}"
    client = client_for(engine, None)
    assert post(client, job_id, phase=phase, status="failed", error=error).status_code == 204
    with Session(engine) as session:
        job = session.get(CubeRollingJob, job_id)
        assert job.status == "failed" and "pull failed" in job.error
        assert len(job.error) <= 2000
        for secret in ("hunter2", "user:pwd", "very-secret", AGENT_SECRET):
            assert secret not in job.error
        for service in ("cube", "cube-refresh-worker", "cubestore"):
            assert session.get(CubeInstance, f"local:{service}").target_version is None
        assert session.get(CubeInstance, "local:cube").drained
        saved_error = job.error
    assert post(client, job_id, phase=phase, status="applied").status_code == 204
    with Session(engine) as session:
        assert session.get(CubeRollingJob, job_id).error == saved_error


def test_late_finished_job_result_does_not_change_a_new_job(engine: Engine) -> None:  # noqa: F811
    old_id = seed(engine, status="done")
    with Session(engine) as session:
        new = CubeRollingJob(
            cluster_id="default",
            kind="upgrade",
            target_version=TARGET,
            automatic=True,
            instances=["local:cube"],
            step="waiting_pipeline",
            status="running",
        )
        session.add(new)
        session.commit()
        new_id = new.id
    assert post(client_for(engine, None), old_id, status="failed", error="stale").status_code == 204
    with Session(engine) as session:
        new = session.get(CubeRollingJob, new_id)
        assert new.status == "running" and new.step == "waiting_pipeline" and new.error == ""
        assert session.get(CubeInstance, "local:cube").target_version == TARGET


def test_missing_job_result_is_not_applied_to_another_job(engine: Engine) -> None:  # noqa: F811
    seed(engine)
    assert post(client_for(engine, None), "missing").status_code == 404


def test_migration_defaults_existing_nodes_to_pipeline(engine: Engine) -> None:  # noqa: F811
    with engine.begin() as connection:
        connection.execute(
            text("INSERT INTO cube_node (id,cluster_id,role) VALUES ('legacy','default','primary')")
        )
    with Session(engine) as session:
        assert session.get(CubeNode, "legacy").deployment_mode == "pipeline"


def test_heartbeat_is_backward_compatible_and_rejects_unknown_mode() -> None:
    assert NodeHeartbeat.model_validate({"services": {}}).deployment_mode == "pipeline"
    for mode in ("pipeline", "agent", "host"):
        assert NodeHeartbeat.model_validate({"deployment_mode": mode}).deployment_mode == mode
    with pytest.raises(ValidationError):
        NodeHeartbeat.model_validate({"deployment_mode": "arbitrary-command"})


def failed_upgrade(engine: Engine, *, api_version: str = TARGET) -> str:
    job_id = seed(engine, status="failed")
    with Session(engine) as session:
        session.get(CubeCluster, "default").target_version = "1.7.8"
        session.get(CubeNode, "local").last_seen_at = datetime.now(timezone.utc)
        session.get(CubeRollingJob, job_id).error = "original failure"
        for service in ("cube", "cube-refresh-worker", "cubestore"):
            row = session.get(CubeInstance, f"local:{service}")
            row.target_version = None
            row.version = api_version if service == "cube" else TARGET
            row.reported_at = datetime.now(timezone.utc)
        session.commit()
    return job_id


def test_failed_auto_upgrade_first_rolls_back_drained_api(engine: Engine) -> None:  # noqa: F811
    job_id = failed_upgrade(engine)
    client = client_for(engine, None)
    response = client.get(API, headers=LOCAL)
    assert response.status_code == 200, response.text
    plan = response.json()
    assert plan is not None, "失败自动升级必须先下发已摘除 API 的旧版本回退计划"
    assert plan["job_id"] == job_id and plan["phase"] == "api" and plan["rollback"] is True
    assert plan["version"] == "1.7.8"
    assert plan["images"]["cube"].startswith("cubejs/cube:v1.7.8-jdk@sha256:")
    assert plan["images"]["cubestore"].startswith("cubejs/cubestore:v1.7.8@sha256:")
    assert post(client, job_id).status_code == 204
    with Session(engine) as session:
        job = session.get(CubeRollingJob, job_id)
        assert job.status == "failed" and job.error == "original failure"
        assert session.get(CubeInstance, "local:cube").drained


def test_api_back_on_old_version_allows_dependency_rollback(engine: Engine) -> None:  # noqa: F811
    job_id = failed_upgrade(engine, api_version="1.7.8")
    client = client_for(engine, None)
    plan = client.get(API, headers=LOCAL).json()
    assert plan["job_id"] == job_id and plan["phase"] == "dependencies"
    assert plan["version"] == "1.7.8" and plan["rollback"] is True
    assert post(client, job_id, phase="dependencies").status_code == 204
    with Session(engine) as session:
        job = session.get(CubeRollingJob, job_id)
        assert job.status == "failed" and job.error == "original failure"


def test_rollback_stops_when_all_services_report_the_old_version(engine: Engine) -> None:  # noqa: F811
    failed_upgrade(engine, api_version="1.7.8")
    with Session(engine) as session:
        for service in ("cube-refresh-worker", "cubestore"):
            session.get(CubeInstance, f"local:{service}").version = "1.7.8"
        session.commit()
    assert client_for(engine, None).get(API, headers=LOCAL).json() is None


def test_newer_finished_job_blocks_an_old_failed_rollback(engine: Engine) -> None:  # noqa: F811
    old_id = failed_upgrade(engine)
    with Session(engine) as session:
        old = session.get(CubeRollingJob, old_id)
        old.created_at = datetime.now(timezone.utc) - timedelta(minutes=2)
        session.add(
            CubeRollingJob(
                cluster_id="default", kind="restart", instances=["local:cube"], status="done"
            )
        )
        session.commit()
    assert client_for(engine, None).get(API, headers=LOCAL).json() is None


@pytest.mark.parametrize("service", ["cube", "cube-refresh-worker", "cubestore"])
@pytest.mark.parametrize("api_version", ["1.7.8", TARGET])
def test_rollback_does_not_overwrite_new_admin_targets(
    engine: Engine, service: str, api_version: str
) -> None:  # noqa: F811
    failed_upgrade(engine, api_version=api_version)
    with Session(engine) as session:
        session.get(CubeInstance, f"local:{service}").target_version = "1.9.0"
        session.commit()
    assert client_for(engine, None).get(API, headers=LOCAL).json() is None


@pytest.mark.parametrize("part", ["node", "cube", "cube-refresh-worker", "cubestore"])
@pytest.mark.parametrize("api_version", ["1.7.8", TARGET])
def test_rollback_recovers_failed_services_but_requires_a_live_agent(
    engine: Engine, part: str, api_version: str
) -> None:  # noqa: F811
    failed_upgrade(engine, api_version=api_version)
    with Session(engine) as session:
        if part == "node":
            session.get(CubeNode, "local").last_seen_at = NOW - timedelta(minutes=2)
        else:
            session.get(CubeInstance, f"local:{part}").reported_at = NOW - timedelta(minutes=2)
        session.commit()
    plan = client_for(engine, None).get(API, headers=LOCAL).json()
    if part == "node":
        assert plan is None
    else:
        assert plan is not None and plan["rollback"]
        assert plan["phase"] == (
            "api" if part == "cube" or api_version == TARGET else "dependencies"
        )


def test_rollback_recovers_an_api_that_cannot_report_its_version(engine: Engine) -> None:  # noqa: F811
    failed_upgrade(engine)
    with Session(engine) as session:
        session.get(CubeInstance, "local:cube").version = None
        session.commit()
    plan = client_for(engine, None).get(API, headers=LOCAL).json()
    assert plan is not None and plan["phase"] == "api" and plan["rollback"]


@pytest.mark.parametrize("service", ["cube-refresh-worker", "cubestore"])
@pytest.mark.parametrize("api_version", ["1.7.8", TARGET])
def test_rollback_recovers_dependencies_that_cannot_report_versions(
    engine: Engine, service: str, api_version: str
) -> None:  # noqa: F811
    failed_upgrade(engine, api_version=api_version)
    with Session(engine) as session:
        session.get(CubeInstance, f"local:{service}").version = None
        session.commit()
    plan = client_for(engine, None).get(API, headers=LOCAL).json()
    assert plan is not None and plan["rollback"]
    assert plan["phase"] == ("api" if api_version == TARGET else "dependencies")


def test_failed_job_cannot_roll_back_an_api_restored_by_admin(engine: Engine) -> None:  # noqa: F811
    failed_upgrade(engine)
    with Session(engine) as session:
        session.get(CubeInstance, "local:cube").drained = False
        session.commit()
    assert client_for(engine, None).get(API, headers=LOCAL).json() is None


def post_log(client, job_id: str, message: str, phase: str = "api", level: str = "info"):
    return client.post(
        f"{API}/log",
        headers=LOCAL,
        json={"job_id": job_id, "phase": phase, "level": level, "message": message},
    )


def job_log(engine: Engine, job_id: str) -> list[dict]:
    with Session(engine) as session:
        return list(session.get(CubeRollingJob, job_id).log)


def test_host_deployer_progress_lands_in_the_job_log(engine: Engine) -> None:  # noqa: F811

    job_id = seed(engine)
    client = client_for(engine, None)
    assert post_log(client, job_id, "拉取镜像中，已 30 秒").status_code == 204

    secret = "https://user:hunter2@registry.example/x Authorization: Bearer abc.def"
    assert post_log(client, job_id, f"docker pull 失败 {secret}", level="error").status_code == 204
    entries = job_log(engine, job_id)
    assert [e["message"] for e in entries][:1] == ["宿主部署执行器：拉取镜像中，已 30 秒"]
    assert entries[1]["level"] == "error"
    assert "hunter2" not in entries[1]["message"] and "abc.def" not in entries[1]["message"]

    assert post(client, job_id).status_code == 204
    assert "API阶段已换上新镜像" in job_log(engine, job_id)[-1]["message"]


def test_progress_log_is_only_for_host_deployed_jobs_with_the_local_secret(
    engine: Engine,  # noqa: F811
) -> None:
    manual = seed(engine, automatic=False)
    client = client_for(engine, None)
    assert post_log(client, manual, "x").status_code == 409
    assert post_log(client, "missing", "x").status_code == 404
    other = client_for(engine, None)
    response = other.post(
        f"{API}/log",
        headers={"X-Shuzi-Agent-Secret": "wrong"},
        json={"job_id": manual, "phase": "api", "message": "x"},
    )
    assert response.status_code in (401, 403)
    assert post_log(client, manual, "").status_code == 422


def test_progress_log_is_still_accepted_while_rolling_back(engine: Engine) -> None:  # noqa: F811

    job_id = seed(engine, status="failed")
    assert post_log(client_for(engine, None), job_id, "回退：拉取旧镜像").status_code == 204
