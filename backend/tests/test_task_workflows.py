from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from sqlalchemy import delete, select, update

from contracts.task import TaskScheduleSave
from db.models import (
    AppUser,
    CollectionJob,
    CollectionSnapshot,
    DatasetCollection,
    Workflow,
    WorkflowRun,
    WorkflowVersion,
)
from db.task_models import TaskRun, TaskRunNode, TaskSchedule
from modules.tasks import executor, firing, schedules
from tests.test_code_deploy import codes
from tests.test_code_repository import default_env  # noqa: F401
from tests.test_model_follow import (
    build_queued,
    chain,  # noqa: F401  pytest
    dataset,
    env,  # noqa: F401
    live,
    model,
    publish,
    write_source,
)
from tests.test_task_executor import (
    advance,
    events_of,
    fire_own,
    jobs_of,
    plan_schedule,
    run_of,
    tasks,
    upstream_chain,
)

pytestmark = pytest.mark.integration

UTC = timezone.utc


def nodes_by_key(chain, run_id: str) -> dict[str, TaskRunNode]:  # noqa: F811
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        return {
            n.key: n
            for n in session.scalars(select(TaskRunNode).where(TaskRunNode.run_id == run_id))
        }


def origins(chain, job_id: str) -> dict[str, str]:  # noqa: F811
    with chain.env.factory() as session:
        job = session.get(CollectionJob, job_id)
        snapshot = session.get(CollectionSnapshot, job.snapshot_id)
        return {t: item["origin"] for t, item in snapshot.tables.items()}


def reads(table_id: str, upstream: str) -> dict:

    return {
        "id": table_id,
        "name": table_id,
        "source": {
            "kind": "sql",
            "sql": "select id, name, amount from up",
            "inputs": [{"alias": "up", "table_id": upstream}],
        },
        "grain": ["id"],
        "storage_mode": "materialized",
        "columns": [
            {"column": "id", "type": "integer", "nullable": False},
            {"column": "name", "type": "string"},
            {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
        ],
    }


def test_只选A_B读A_B写进预览并且重算_不相干的C沿用不列(chain) -> None:  # noqa: F811

    sales, finance = codes(chain.env)
    definition = dataset(chain, tables=("orders", "solo"))
    definition["tables"].insert(1, reads("b", "orders"))
    live(chain, [("dataset", sales, definition, {}), ("model", finance, model(chain), {})])
    preview = tasks(
        chain, "POST", "/preview", json={"collection_id": sales, "tables": ["orders"]}
    ).json()
    [node] = [n for n in preview["nodes"] if n["key"] == f"dataset:{sales}"]
    assert node["tables"] == ["orders"]
    assert node["added"] == {"b": "读了这次重算的表「订单」"}, node
    assert any("「b」" in line and "solo" not in line for line in preview["notes"]), preview
    run_id = fire_own(chain, plan_schedule(chain, tables=["orders"]))
    planned = nodes_by_key(chain, run_id)[f"dataset:{sales}"]
    assert planned.detail["added"] == {"b": "读了这次重算的表「订单」"}, "存下的图和预览一样"
    advance(chain, run_id)
    [job] = jobs_of(chain, run_id)
    assert sorted(job.requested_tables) == ["b", "orders"], job.requested_tables
    assert any("一起重算" in line and "b" in line for line in events_of(chain, run_id))
    build_queued(chain)
    assert origins(chain, job.id) == {"orders": "built", "b": "built", "solo": "reused"}
    advance(chain, run_id)
    done = nodes_by_key(chain, run_id)[f"dataset:{sales}"]
    assert done.status == "succeeded", done.error
    assert done.detail["recomputed"] == {"b": "读了这次重算的表「订单」"}, done.detail
    detail = tasks(chain, "GET", f"/runs/{run_id}").json()
    [shown] = [n for n in detail["nodes"] if n["key"] == f"dataset:{sales}"]
    assert set(shown["detail"]["recomputed"]) == {"b"}, "执行记录里看得到多重算了哪张"


def test_只选A_兄弟表读的来源已经出了新版本_预览和执行都带上它_不读它的沿用(chain) -> None:  # noqa: F811

    from contracts.dataset import DatasetSpec
    from db.models import DataVersion, TableAsset
    from db.version_references import VersionReference
    from modules.data_platform import repository

    sales, finance = codes(chain.env)
    other = "follow_solo_" + uuid4().hex[:10]
    saved_source = chain.source
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = "default"
        repository.save_dataset(
            session,
            DatasetSpec(
                id=other,
                name="不变的来源",
                primary_key=["id"],
                columns=[
                    {"column": "id", "type": "integer", "nullable": False},
                    {"column": "name", "type": "string"},
                    {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
                ],
            ),
        )
    try:
        chain.source = other
        write_source(chain, "1.00")
        chain.source = saved_source
        definition = dataset(chain, tables=("orders", "dup", "solo"))
        definition["tables"][2]["source"]["inputs"] = [{"alias": "src", "table_asset_id": other}]
        live(chain, [("dataset", sales, definition, {}), ("model", finance, model(chain), {})])
        write_source(chain, "99.00")
        preview = tasks(
            chain, "POST", "/preview", json={"collection_id": sales, "tables": ["orders"]}
        ).json()
        [node] = [n for n in preview["nodes"] if n["key"] == f"dataset:{sales}"]
        assert set(node["added"]) == {"dup"} and "新版本" in node["added"]["dup"], node
        run_id = fire_own(chain, plan_schedule(chain, tables=["orders"]))
        advance(chain, run_id)
        [job] = jobs_of(chain, run_id)
        assert sorted(job.requested_tables) == ["dup", "orders"], job.requested_tables
        build_queued(chain)
        assert origins(chain, job.id) == {"orders": "built", "dup": "built", "solo": "reused"}
        advance(chain, run_id)
        done = nodes_by_key(chain, run_id)[f"dataset:{sales}"]
        assert set(done.detail["recomputed"]) == {"dup"}, done.detail
    finally:
        chain.source = saved_source
        with chain.env.factory.begin() as session:
            session.execute(delete(VersionReference).where(VersionReference.source_id == other))
            session.execute(delete(DataVersion).where(DataVersion.source_id == other))
            session.execute(delete(TableAsset).where(TableAsset.id == other))


def test_只选D的一张表_另一张读的共享表这次会被上游刷新_一起重算(chain) -> None:  # noqa: F811

    from tests.test_code_deploy import request, run, ship

    up, down, shared = upstream_chain(chain)
    reading = dataset(chain, code=down, tables=("orders", "dup"))
    for entry in reading["tables"]:
        entry["source"]["inputs"] = [{"alias": "src", "table_asset_id": shared}]
    ship(chain.env, [("dataset", down, reading, {})])
    assert run(chain.env, request(chain.env)).status == "succeeded"
    preview = tasks(
        chain, "POST", "/preview", json={"collection_id": down, "tables": ["orders"]}
    ).json()
    [node] = [n for n in preview["nodes"] if n["key"] == f"dataset:{down}"]
    assert node["added"] == {"dup": f"读的表资产 {shared} 这次会被上游刷新"}, node
    write_source(chain, "55.00")
    run_id = fire_own(chain, plan_schedule(chain, target=down, tables=["orders"]))
    advance(chain, run_id)
    build_queued(chain)
    publish(chain, jobs_of(chain, run_id)[0].id)
    advance(chain, run_id)
    jobs = {j.collection_id: j for j in jobs_of(chain, run_id)}
    assert sorted(jobs[down].requested_tables) == ["dup", "orders"]
    build_queued(chain)
    assert origins(chain, jobs[down].id) == {"orders": "built", "dup": "built"}


@pytest.fixture
def flow(chain):  # noqa: F811

    workflow_id = "wf_" + uuid4().hex[:10]
    admin = "adm_" + uuid4().hex[:10]
    state = {"id": workflow_id, "admin": admin}
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        session.add(
            AppUser(id=admin, code=admin, tenant_id=chain.env.tenant, role="admin", auth_version=0)
        )
        session.add(
            Workflow(
                id=workflow_id,
                name="落地来源",
                tenant_id=chain.env.tenant,
                space_id=chain.env.sid,
                published_version=1,
            )
        )
        session.flush()
        graph = {
            "nodes": [{"id": "land", "kind": "land", "config": {"dataset_id": chain.source}}],
            "edges": [],
        }
        for version in (0, 1):
            session.add(WorkflowVersion(workflow_id=workflow_id, version=version, graph=graph))
    yield state
    with chain.env.factory.begin() as session:
        session.execute(delete(WorkflowRun).where(WorkflowRun.workflow_id == workflow_id))
        session.execute(delete(WorkflowVersion).where(WorkflowVersion.workflow_id == workflow_id))
        session.execute(delete(Workflow).where(Workflow.id == workflow_id))
        session.execute(delete(AppUser).where(AppUser.id == admin))


def owned_by(chain, schedule_id: str, actor: str) -> None:  # noqa: F811
    with chain.env.factory.begin() as session:
        session.execute(
            update(TaskSchedule).where(TaskSchedule.id == schedule_id).values(updated_by=actor)
        )


def flow_schedule(chain, flow, **options) -> str:  # noqa: F811

    schedule_id = plan_schedule(chain, **options)
    owned_by(chain, schedule_id, flow["admin"])
    return schedule_id


def flow_runs(chain, workflow_id: str) -> list[WorkflowRun]:  # noqa: F811
    with chain.env.factory() as session:
        return list(
            session.scalars(
                select(WorkflowRun)
                .where(WorkflowRun.workflow_id == workflow_id)
                .order_by(WorkflowRun.started_at)
            )
        )


def set_flow_run(chain, run_id: str, **values) -> None:  # noqa: F811
    with chain.env.factory.begin() as session:
        session.execute(update(WorkflowRun).where(WorkflowRun.id == run_id).values(**values))


def set_workflow(chain, workflow_id: str, **values) -> None:  # noqa: F811
    with chain.env.factory.begin() as session:
        session.execute(update(Workflow).where(Workflow.id == workflow_id).values(**values))


def finish_flow(chain, run_id: str, amount: str) -> str:  # noqa: F811

    landed = write_source(chain, amount)
    set_flow_run(chain, run_id, status="success", rows_written=1, version_id=landed)
    return landed


def test_上游工作流成为节点_触发一次运行_成功后数据集钉它这次落地的版本(chain, flow) -> None:  # noqa: F811

    sales = codes(chain.env)[0]
    live(chain)
    run_id = fire_own(chain, flow_schedule(chain, flow))
    nodes = nodes_by_key(chain, run_id)
    key = f"workflow:{flow['id']}"
    assert nodes[key].kind == "workflow" and nodes[key].detail["assets"] == [chain.source]
    assert nodes[f"dataset:{sales}"].after == [key]
    for _ in range(3):
        advance(chain, run_id)
    [started] = flow_runs(chain, flow["id"])
    assert (started.trigger_type, started.actor_id, started.version, started.status) == (
        "schedule",
        "scheduler",
        1,
        "queued",
    )
    assert jobs_of(chain, run_id) == [], "工作流没跑完，数据集不入队"
    landed = finish_flow(chain, started.id, "77.00")
    newer = write_source(chain, "88.00")
    advance(chain, run_id)
    assert nodes_by_key(chain, run_id)[key].detail["landed"] == {chain.source: landed}
    [job] = jobs_of(chain, run_id)
    assert job.input_versions[chain.source] == newer != landed, "不钉比当前版本旧的"
    build_queued(chain)
    publish(chain, job.id)
    advance(chain, run_id)
    advance(chain, run_id)
    assert run_of(chain, run_id).status == "succeeded"
    assert len(flow_runs(chain, flow["id"])) == 1


def test_上游工作流已有没结束的运行_等那一条_不排第二条(chain, flow) -> None:  # noqa: F811
    from modules.flow import repository as flow_repository

    live(chain)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        existing = flow_repository.enqueue_run(
            session,
            workflow_id=flow["id"],
            version=1,
            trigger_type="schedule",
            tenant_id=chain.env.tenant,
            actor_id="scheduler",
            request={"kind": "workflow", "draft": False, "params": {}},
        ).id
    run_id = fire_own(chain, flow_schedule(chain, flow))
    advance(chain, run_id)
    assert [r.id for r in flow_runs(chain, flow["id"])] == [existing]
    assert nodes_by_key(chain, run_id)[f"workflow:{flow['id']}"].job_id == existing


def test_上游工作流运行失败_重试用尽_下游不执行(chain, flow) -> None:  # noqa: F811
    sales = codes(chain.env)[0]
    live(chain)
    run_id = fire_own(chain, flow_schedule(chain, flow, retry_max=1, retry_interval_seconds=10))
    advance(chain, run_id)
    [first] = flow_runs(chain, flow["id"])
    set_flow_run(chain, first.id, status="failed", error="接口 500")
    advance(chain, run_id)
    node = nodes_by_key(chain, run_id)[f"workflow:{flow['id']}"]
    assert node.status == "waiting" and "接口 500" in node.error
    later = datetime.now(UTC) + timedelta(seconds=11)
    advance(chain, run_id, later)
    second = flow_runs(chain, flow["id"])[-1]
    assert second.id != first.id, "重试是新的一次运行"
    set_flow_run(chain, second.id, status="failed", error="接口 500")
    advance(chain, run_id, later + timedelta(seconds=11))
    advance(chain, run_id, later + timedelta(seconds=22))
    nodes = nodes_by_key(chain, run_id)
    assert nodes[f"workflow:{flow['id']}"].status == "failed"
    assert nodes[f"dataset:{sales}"].status == "blocked"
    assert jobs_of(chain, run_id) == []
    assert run_of(chain, run_id).status == "failed"


def test_取消执行_不停别人的工作流运行_也不再触发(chain, flow) -> None:  # noqa: F811

    live(chain)
    run_id = fire_own(chain, flow_schedule(chain, flow))
    advance(chain, run_id)
    [started] = flow_runs(chain, flow["id"])
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        executor.request_cancel(session, session.get(TaskRun, run_id))
    advance(chain, run_id)
    advance(chain, run_id)
    assert run_of(chain, run_id).status == "cancelled"
    node = nodes_by_key(chain, run_id)[f"workflow:{flow['id']}"]
    assert "照常进行" in (node.error or ""), node.error
    assert [(r.id, r.status, r.cancel_requested) for r in flow_runs(chain, flow["id"])] == [
        (started.id, "queued", False)
    ]


def test_负责人不是平台管理员_工作流只检查不替它跑(chain, flow) -> None:  # noqa: F811

    live(chain)
    schedule_id = plan_schedule(chain)
    owned_by(chain, schedule_id, "nobody_" + uuid4().hex[:8])
    run_id = fire_own(chain, schedule_id)
    nodes = nodes_by_key(chain, run_id)
    assert f"workflow:{flow['id']}" not in nodes
    assert "运行" in nodes[f"check:workflow:{flow['id']}"].detail["reason"]
    advance(chain, run_id)
    assert flow_runs(chain, flow["id"]) == []


def test_人点立即运行_他跑不了工作流_退成只检查(chain, flow) -> None:  # noqa: F811

    from tests.test_code_apply_dataset import grant_role

    live(chain)
    schedule_id = flow_schedule(chain, flow)

    grant_role(chain.env, "writer", "space_admin")
    started = tasks(chain, "POST", f"/schedules/{schedule_id}/run", "writer")
    assert started.status_code == 202, started.text
    run_id = started.json()["id"]
    advance(chain, run_id)
    node = nodes_by_key(chain, run_id)[f"workflow:{flow['id']}"]
    assert node.detail.get("demoted") and node.status == "succeeded", (node.status, node.error)
    assert flow_runs(chain, flow["id"]) == []
    assert len(jobs_of(chain, run_id)) == 1, "只检查通过，数据集照当前版本读"


@pytest.mark.parametrize("last", ["running", "failed", "success"])
def test_没发布的工作流只检查_在跑就等_最近一次失败就拦(chain, flow, last: str) -> None:  # noqa: F811

    live(chain)
    set_workflow(chain, flow["id"], published_version=None)
    with chain.env.factory.begin() as session:
        session.add(
            WorkflowRun(
                id=str(uuid4()),
                workflow_id=flow["id"],
                version=1,
                trigger_type="schedule",
                status=last,
                tenant_id=chain.env.tenant,
                actor_id="scheduler",
                request={"kind": "workflow", "draft": False, "params": {}},
                error="接口 500" if last == "failed" else None,
            )
        )
    run_id = fire_own(chain, flow_schedule(chain, flow))
    key = f"check:workflow:{flow['id']}"
    assert nodes_by_key(chain, run_id)[key].detail["reason"].startswith("工作流还没发布过")
    advance(chain, run_id)
    advance(chain, run_id)
    check = nodes_by_key(chain, run_id)[key]
    if last == "running":
        assert check.status == "waiting"
        assert jobs_of(chain, run_id) == []
    elif last == "failed":
        assert check.status == "failed" and "接口 500" in check.error
        assert jobs_of(chain, run_id) == []
    else:
        assert check.status == "succeeded"
        assert len(jobs_of(chain, run_id)) == 1
    assert flow_runs(chain, flow["id"])[-1].status == last, "只检查，不替它运行"


def test_执行记录里一起列工作流的运行_按种类筛_报表用户看不到(chain, flow) -> None:  # noqa: F811

    from tests.test_code_apply_dataset import grant_role

    live(chain)
    with chain.env.factory.begin() as session:
        for version, kind in ((1, "workflow"), (0, "workflow"), (1, "debug")):
            session.add(
                WorkflowRun(
                    id=str(uuid4()),
                    workflow_id=flow["id"],
                    version=version,
                    trigger_type="api",
                    status="success",
                    tenant_id=chain.env.tenant,
                    actor_id="owner",
                    request={"kind": kind},
                )
            )
    run_id = fire_own(chain, plan_schedule(chain))
    listed = tasks(chain, "GET", "/runs").json()["items"]
    mine = [item for item in listed if item["kind"] == "workflow"]
    assert [(m["target_id"], m["status"], m["trigger"]) for m in mine] == [
        (flow["id"], "succeeded", "manual")
    ], listed
    assert run_id in {item["id"] for item in listed}
    only = tasks(chain, "GET", "/runs", params={"kind": "workflow"}).json()["items"]
    assert [item["kind"] for item in only] == ["workflow"]
    datasets = tasks(chain, "GET", "/runs", params={"kind": "dataset"}).json()["items"]
    assert [item["id"] for item in datasets] == [run_id]
    failed = tasks(chain, "GET", "/runs", params={"kind": "workflow", "status": "failed"})
    assert failed.json()["items"] == []
    upstream = tasks(chain, "GET", "/runs", params={"trigger": "upstream"}).json()["items"]
    assert upstream == [], "工作流的运行没有「上游更新后」这种触发方式"

    first = tasks(chain, "GET", "/runs", params={"limit": 1}).json()
    second = tasks(
        chain, "GET", "/runs", params={"limit": 1, "cursor": first["next_cursor"]}
    ).json()
    assert {first["items"][0]["id"], second["items"][0]["id"]} == {mine[0]["id"], run_id}
    grant_role(chain.env, "writer", "report_viewer")
    blind = tasks(chain, "GET", "/runs", "writer").json()["items"]
    assert [item for item in blind if item["kind"] == "workflow"] == [], blind
    overview = chain.env.client.get(
        "/api/v1/tasks/runs",
        params={"kind": "workflow"},
        headers=chain.env.auth(flow["admin"], admin=True),
    )
    assert overview.status_code == 200, overview.text
    assert mine[0]["id"] in {item["id"] for item in overview.json()["items"]}


def upstream_schedule(chain, target: str | None = None, **options) -> str:  # noqa: F811
    code = target or codes(chain.env)[0]
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        collection = session.get(DatasetCollection, code)
        row = schedules.save(
            session,
            kind="dataset",
            target_id=code,
            tenant_id=collection.tenant_id,
            space_id=collection.space_id,
            body=TaskScheduleSave(trigger_mode="upstream", **options),
            actor_id="owner",
        )
        return row.id


def poll(chain, schedule_id: str, now: datetime) -> list[firing.Fired]:  # noqa: F811

    with chain.env.factory.begin() as session:
        session.execute(
            update(TaskSchedule).where(TaskSchedule.id == schedule_id).values(next_fire_at=now)
        )
    with chain.env.factory() as session:
        fired = firing.fire_due(session, now)
        session.commit()
    return [f for f in fired if f.schedule_id == schedule_id]


def start_run(chain, schedule_id: str) -> str:  # noqa: F811

    from modules.tasks import records

    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        schedule = session.get(TaskSchedule, schedule_id)
        return records.create_run(
            session,
            schedule,
            trigger="upstream",
            status="queued",
            plan={**executor.plan_for(session, schedule), "upstream_chain": [schedule_id]},
            actor_id="owner",
            now=datetime.now(UTC),
        )


def finish(chain, run_id: str, status: str = "succeeded") -> None:  # noqa: F811
    with chain.env.factory.begin() as session:
        session.execute(update(TaskRun).where(TaskRun.id == run_id).values(status=status))


def test_上游更新后_第一次只记版本_出了新版本才触发_同一批只一次_最短间隔内合成一次(chain) -> None:  # noqa: F811

    live(chain)
    schedule_id = upstream_schedule(chain, min_interval_seconds=600)
    now = datetime.now(UTC)
    assert poll(chain, schedule_id, now) == [], "第一次只记下现在的版本"
    assert poll(chain, schedule_id, now + timedelta(seconds=61)) == [], "没变不触发"
    write_source(chain, "50.00")
    [fired] = poll(chain, schedule_id, now + timedelta(seconds=122))
    assert (fired.trigger, fired.status) == ("upstream", "queued")
    run = run_of(chain, fired.run_id)
    assert chain.source in run.reason and "新版本" in run.reason
    assert run.plan["upstream_chain"] == [schedule_id]
    assert poll(chain, schedule_id, now + timedelta(seconds=183)) == [], "同一批版本只触发一次"
    finish(chain, fired.run_id)
    write_source(chain, "51.00")
    write_source(chain, "52.00")
    assert poll(chain, schedule_id, now + timedelta(seconds=244)) == [], "最短间隔内不再触发"
    with chain.env.factory() as session:
        row = session.get(TaskSchedule, schedule_id)
        assert row.next_fire_at >= now + timedelta(seconds=122 + 600) - timedelta(seconds=1)
    [again] = poll(chain, schedule_id, now + timedelta(seconds=122 + 601))
    assert again.trigger == "upstream", "防抖期过了照样触发（新版本没丢），两版合成这一次"
    assert poll(chain, schedule_id, now + timedelta(seconds=122 + 700)) == []


def test_上游更新后_上一次还在跑不叠加_结束后照样触发(chain) -> None:  # noqa: F811
    live(chain)
    schedule_id = upstream_schedule(chain, min_interval_seconds=60)
    now = datetime.now(UTC)
    poll(chain, schedule_id, now)
    write_source(chain, "50.00")
    [first] = poll(chain, schedule_id, now + timedelta(seconds=61))
    write_source(chain, "51.00")
    assert poll(chain, schedule_id, now + timedelta(seconds=200)) == [], "上一次还在跑"
    finish(chain, first.run_id, "failed")
    [second] = poll(chain, schedule_id, now + timedelta(seconds=261))
    assert second.run_id != first.run_id


def test_上游更新后_自己这次顺带刷新的上游不再触发自己(chain) -> None:  # noqa: F811

    from tests.test_model_follow import refresh

    up, down, shared = upstream_chain(chain)
    schedule_id = upstream_schedule(chain, target=down, min_interval_seconds=60)
    now = datetime.now(UTC)
    poll(chain, schedule_id, now)
    write_source(chain, "60.00")
    run_id = start_run(chain, schedule_id)
    advance(chain, run_id)
    assert [j.collection_id for j in jobs_of(chain, run_id)] == [up]
    build_queued(chain)
    publish(chain, jobs_of(chain, run_id)[0].id)
    advance(chain, run_id)
    build_queued(chain)
    assert [j.status for j in jobs_of(chain, run_id)] == ["success", "success"]
    finish(chain, run_id)
    assert poll(chain, schedule_id, now + timedelta(seconds=120)) == [], "自己顺带刷新的 U 不算"
    refresh(chain, up)
    [fired] = poll(chain, schedule_id, now + timedelta(seconds=240))
    assert fired.trigger == "upstream" and shared in run_of(chain, fired.run_id).reason


def test_上游更新后_A和B互相读_来回触发一次就停(chain) -> None:  # noqa: F811

    from modules.data_platform import repository
    from modules.data_platform.materialize import internal_asset_id
    from tests.test_code_deploy import request, run, ship

    up, down, shared = upstream_chain(chain)
    back = internal_asset_id(down, "orders")
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        repository.share_dataset(session, back)
    looping = dataset(chain, tables=("orders", "mirror"))
    looping["tables"][1]["source"]["inputs"] = [{"alias": "src", "table_asset_id": back}]
    ship(chain.env, [("dataset", up, looping, {})])
    assert run(chain.env, request(chain.env)).status == "succeeded"
    a = upstream_schedule(chain, target=up, min_interval_seconds=60, with_upstream=False)
    b = upstream_schedule(chain, target=down, min_interval_seconds=60, with_upstream=False)
    now = datetime.now(UTC)

    def both(moment: datetime) -> dict[str, list[firing.Fired]]:

        with chain.env.factory.begin() as session:
            session.execute(
                update(TaskSchedule).where(TaskSchedule.id.in_([a, b])).values(next_fire_at=moment)
            )
        with chain.env.factory() as session:
            found = firing.fire_due(session, moment)
            session.commit()
        return {s: [f for f in found if f.schedule_id == s] for s in (a, b)}

    both(now)

    def run_through(fired: firing.Fired) -> None:
        advance(chain, fired.run_id)
        build_queued(chain)
        assert [j.status for j in jobs_of(chain, fired.run_id)] == ["success"]
        finish(chain, fired.run_id)

    write_source(chain, "70.00")
    t = now + timedelta(seconds=120)
    fired = both(t)
    [to_a] = fired[a]
    assert run_of(chain, to_a.run_id).plan["upstream_chain"] == [a]
    assert fired[b] == [], "A 还没跑，B 读的表还没变"
    run_through(to_a)
    t += timedelta(seconds=120)
    fired = both(t)
    assert fired[a] == [], "A 自己出的版本不触发自己"
    [to_b] = fired[b]
    assert run_of(chain, to_b.run_id).plan["upstream_chain"] == sorted([a, b])
    run_through(to_b)
    for _ in range(3):
        t += timedelta(seconds=120)
        assert both(t) == {a: [], b: []}, "B 这次的新版本带着链 [A, B] 回到 A：停"


def test_上游更新后_保存规则_旧接口和按时间的照常(chain) -> None:  # noqa: F811

    live(chain)
    with pytest.raises(ValueError):
        TaskScheduleSave(trigger_mode="cron", cron="")
    sales = codes(chain.env)[0]
    schedule_id = upstream_schedule(chain)
    listed = tasks(chain, "GET", "/schedules").json()
    [row] = [s for s in listed if s["id"] == schedule_id]
    assert (row["trigger_mode"], row["cron"], row["min_interval_seconds"]) == ("upstream", "", 600)
    fresh = chain.env.client.get(
        f"/api/v1/dataset-collections/{sales}/freshness", headers=chain.env.auth()
    ).json()
    assert fresh.get("next_refresh_at") is None, "上游触发没有“下次刷新”"
    saved = tasks(
        chain,
        "PUT",
        f"/datasets/{sales}/schedule",
        json={"trigger_mode": "cron", "cron": "0 6 * * *"},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["trigger_mode"] == "cron"


def test_上游更新后_预览列出盯着的表(chain) -> None:  # noqa: F811
    up, down, shared = upstream_chain(chain)
    preview = tasks(chain, "POST", "/preview", json={"collection_id": down}).json()
    assert preview["watch"] == [shared]
    assert "watch" in tasks(chain, "POST", "/preview", json={"collection_id": up}).json()


def test_上游更新后_回滚到旧版本也照样触发(chain) -> None:  # noqa: F811

    from modules.data_platform import versioning

    live(chain)
    sid = upstream_schedule(chain, min_interval_seconds=60)
    now = datetime.now(UTC)
    assert poll(chain, sid, now) == []
    good = write_source(chain, "50.00")
    [first] = poll(chain, sid, now + timedelta(seconds=61))
    finish(chain, first.run_id)
    write_source(chain, "99.00")
    [second] = poll(chain, sid, now + timedelta(seconds=200))
    finish(chain, second.run_id)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = "default"
        versioning.activate_version(session, source_id=chain.source, version_id=good)
    [third] = poll(chain, sid, now + timedelta(seconds=400))
    assert third.run_id not in {first.run_id, second.run_id}
    assert good in run_of(chain, third.run_id).reason


def test_上游更新后_插不进执行记录就不记新版本(chain, monkeypatch) -> None:  # noqa: F811

    from modules.tasks import records

    live(chain)
    sid = upstream_schedule(chain, min_interval_seconds=60)
    now = datetime.now(UTC)
    poll(chain, sid, now)
    write_source(chain, "50.00")
    monkeypatch.setattr(records, "create_run", lambda *a, **k: None)
    assert poll(chain, sid, now + timedelta(seconds=61)) == []
    monkeypatch.undo()
    [fired] = poll(chain, sid, now + timedelta(seconds=122))
    assert fired.trigger == "upstream", "上一轮没插进去的那批变化下一轮照样触发"


def test_上游更新后_盯着的表第一次出版本也触发(chain) -> None:  # noqa: F811

    from db.models import DataVersion

    live(chain)
    sid = upstream_schedule(chain, min_interval_seconds=60)
    now = datetime.now(UTC)
    with chain.env.factory.begin() as session:
        session.execute(
            update(DataVersion)
            .where(DataVersion.source_id == chain.source)
            .values(is_current=False)
        )
    assert poll(chain, sid, now) == []
    write_source(chain, "50.00")
    [fired] = poll(chain, sid, now + timedelta(seconds=61))
    assert fired.trigger == "upstream"


def test_上游更新后_自己的执行刷了上游但自己没构建成功_照样触发(chain) -> None:  # noqa: F811

    up, down, shared = upstream_chain(chain)
    schedule_id = upstream_schedule(chain, target=down, min_interval_seconds=60)
    now = datetime.now(UTC)
    poll(chain, schedule_id, now)
    write_source(chain, "61.00")
    run_id = start_run(chain, schedule_id)
    advance(chain, run_id)
    build_queued(chain)
    finish(chain, run_id, "failed")
    [fired] = poll(chain, schedule_id, now + timedelta(seconds=120))
    assert shared in run_of(chain, fired.run_id).reason


def second_flow(chain, flow, workflow_id: str) -> None:  # noqa: F811

    with chain.env.factory.begin() as session:
        session.add(
            Workflow(
                id=workflow_id,
                name="也落地来源",
                tenant_id=chain.env.tenant,
                space_id=chain.env.sid,
                published_version=1,
            )
        )
        session.flush()
        graph = {
            "nodes": [{"id": "land", "kind": "land", "config": {"dataset_id": chain.source}}],
            "edges": [],
        }
        session.add(WorkflowVersion(workflow_id=workflow_id, version=1, graph=graph))


def drop_flow(chain, workflow_id: str) -> None:  # noqa: F811
    with chain.env.factory.begin() as session:
        session.execute(delete(WorkflowRun).where(WorkflowRun.workflow_id == workflow_id))
        session.execute(delete(WorkflowVersion).where(WorkflowVersion.workflow_id == workflow_id))
        session.execute(delete(Workflow).where(Workflow.id == workflow_id))


def test_两条工作流落地同一张表_下游读最新落地的那一版_不按编号顺序(chain, flow) -> None:  # noqa: F811

    early = "wf_zz_" + uuid4().hex[:6]
    second_flow(chain, flow, early)
    try:
        live(chain)
        run_id = fire_own(chain, flow_schedule(chain, flow))
        nodes = nodes_by_key(chain, run_id)
        assert {f"workflow:{flow['id']}", f"workflow:{early}"} <= set(nodes)
        advance(chain, run_id)
        runs = {r.workflow_id: r for r in flow_runs(chain, early) + flow_runs(chain, flow["id"])}
        older = finish_flow(chain, runs[early].id, "70.00")
        newest = finish_flow(chain, runs[flow["id"]].id, "71.00")
        advance(chain, run_id)
        [job] = jobs_of(chain, run_id)
        assert job.input_versions[chain.source] == newest != older
    finally:
        drop_flow(chain, early)


def test_环境级定时任务_工作流只检查不替它运行(chain, flow) -> None:  # noqa: F811

    from db.code_models import CodeEnvironment, CodeRepo
    from modules.tasks import graph

    live(chain)
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        env_row = session.scalar(
            select(CodeEnvironment)
            .join(CodeRepo, CodeRepo.id == CodeEnvironment.repo_id)
            .where(CodeRepo.space_id == chain.env.sid, CodeEnvironment.name == "production")
        )
        planned = graph.plan(
            session,
            TaskSchedule(
                kind="environment",
                target_id=env_row.id,
                tenant_id=env_row.tenant_id,
                after=[],
                updated_by=flow["admin"],
            ),
        )
    keys = {n["key"]: n for n in planned["nodes"]}
    assert f"workflow:{flow['id']}" not in keys
    assert "环境级" in keys[f"check:workflow:{flow['id']}"]["detail"]["reason"]


def test_只认已发布图里还在的落地节点的绑定(chain, flow) -> None:  # noqa: F811

    from db.models import WorkflowLandBinding
    from modules.tasks import graph

    gone = "follow_gone_" + uuid4().hex[:8]
    with chain.env.factory.begin() as session:
        session.add(
            WorkflowLandBinding(
                tenant_id=chain.env.tenant,
                workflow_id=flow["id"],
                node_id="removed_node",
                dataset_id=gone,
                asset_created_at=datetime.now(UTC),
            )
        )
        session.add(
            WorkflowLandBinding(
                tenant_id=chain.env.tenant,
                workflow_id=flow["id"],
                node_id="land",
                dataset_id=chain.source,
                asset_created_at=datetime.now(UTC),
            )
        )
    with chain.env.factory() as session:
        world = graph._world(session, chain.env.tenant)
    assert world.landed.get(chain.source) == [flow["id"]]
    assert gone not in world.landed


def test_触发工作流前先锁工作流行_两个调度器不会各触发一次(chain, flow) -> None:  # noqa: F811

    import threading

    from modules.flow import repository as flow_repository

    live(chain)
    run_id = fire_own(chain, flow_schedule(chain, flow))
    holder = chain.env.factory()
    holder.info["tenant_id"] = chain.env.tenant
    holder.execute(select(Workflow.id).where(Workflow.id == flow["id"]).with_for_update())
    done = threading.Event()
    worker = threading.Thread(target=lambda: (advance(chain, run_id), done.set()))
    worker.start()
    try:
        assert not done.wait(3), "触发前要等工作流行的锁"
        existing = flow_repository.enqueue_run(
            holder,
            workflow_id=flow["id"],
            version=1,
            trigger_type="schedule",
            tenant_id=chain.env.tenant,
            actor_id="scheduler",
            request={"kind": "workflow", "draft": False, "params": {}},
        ).id
        holder.commit()
    finally:
        holder.close()
        worker.join(30)
    assert [r.id for r in flow_runs(chain, flow["id"])] == [existing], "采用别人刚排的那一条"


def test_旧接口给上游触发的计划设cron_拒绝_不悄悄改回按时间(chain) -> None:  # noqa: F811

    live(chain)
    sales = codes(chain.env)[0]
    schedule_id = upstream_schedule(chain)
    legacy = chain.env.client.put(
        f"/api/v1/dataset-collections/{sales}/schedule",
        headers=chain.env.auth(),
        json={"cron": "0 3 * * *", "tables": []},
    )
    assert legacy.status_code == 400 and "上游更新后" in legacy.text, legacy.text
    with chain.env.factory() as session:
        assert session.get(TaskSchedule, schedule_id).trigger_mode == "upstream"


def test_在某个上游触发的计划之后运行_保存时拒绝(chain) -> None:  # noqa: F811

    up, down, _shared = upstream_chain(chain)
    other = upstream_schedule(chain, target=up)
    saved = tasks(
        chain, "PUT", f"/datasets/{down}/schedule", json={"cron": "0 2 * * *", "after": [other]}
    )
    assert saved.status_code == 400 and "上游更新后" in saved.text, saved.text
