import uuid

import pytest
from sqlalchemy import create_engine, delete, select
from sqlalchemy.orm import sessionmaker

from contracts.dataset import DatasetSpec
from contracts.errors import AppError
from contracts.flow import LandConfig
from core.settings import get_settings
from db.models import DataVersion, TableAsset, Workflow, WorkflowLandBinding
from modules.flow import landing


@pytest.fixture
def env(tmp_path):
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    wid = "wf_" + uuid.uuid4().hex[:10]
    aid = "land_" + uuid.uuid4().hex[:10]
    with factory.begin() as s:
        s.add(Workflow(id=wid, name=wid))
    spec = DatasetSpec(
        id=aid,
        name=aid,
        primary_key=["id"],
        columns=[
            {"column": "id", "type": "integer", "nullable": False},
            {"column": "name", "type": "string"},
        ],
    )
    yield factory, wid, spec, tmp_path
    with engine.begin() as c:
        c.execute(delete(WorkflowLandBinding).where(WorkflowLandBinding.workflow_id == wid))
        c.execute(delete(Workflow.__table__).where(Workflow.id == wid))
        c.execute(delete(TableAsset.__table__).where(TableAsset.id == aid))
    engine.dispose()


def run(env, config, rows):
    factory, wid, _, root = env
    return landing.execute(
        config,
        workflow_id=wid,
        node_id="land",
        rows=rows,
        session_factory=factory,
        tenant_id="default",
        data_root=root,
    )


def test_initialization_reuse_and_deleted_target(env):
    factory, wid, spec, _ = env
    config = LandConfig(new_table=spec, mode="incremental")
    first = run(env, config, [{"id": 1, "name": "first"}])
    second = run(env, config, [{"id": 2, "name": "second"}])
    assert first.status == second.status == "success"
    assert second.rows_written == 2
    with factory.begin() as s:
        assert (
            len(
                list(
                    s.scalars(
                        select(WorkflowLandBinding).where(WorkflowLandBinding.workflow_id == wid)
                    )
                )
            )
            == 1
        )
        assert (
            len(list(s.scalars(select(DataVersion).where(DataVersion.source_id == spec.id)))) == 2
        )
        s.execute(delete(TableAsset).where(TableAsset.id == spec.id))
    with pytest.raises(AppError, match="删除|不可访问"):
        run(env, config, [{"id": 3, "name": "third"}])
    with factory() as s:
        assert s.get(TableAsset, spec.id) is None


def test_保存整数主键为文本后工作流增量写入发布新结构(env):
    import pyarrow as pa
    import pyarrow.parquet as pq

    from modules.data_platform import repository, versioning
    from modules.flow.frames import FrameWriter

    factory, wid, spec, root = env
    first = run(
        env,
        LandConfig(new_table=spec, mode="incremental"),
        [{"id": 21204, "name": "old"}, {"id": 21205, "name": "kept"}],
    )
    previous = root / spec.id / first.version_id / f"{spec.table}.parquet"
    original = previous.read_bytes()
    changed = DatasetSpec.model_validate(
        {
            **spec.model_dump(),
            "columns": [
                {"column": "id", "type": "string", "nullable": False},
                {"column": "name", "type": "string"},
            ],
        }
    )
    with factory.begin() as s:
        repository.save_dataset(s, changed)
    config = LandConfig(
        dataset_id=spec.id,
        mode="incremental",
        expected_columns=changed.columns,
        expected_primary_key=changed.primary_key,
    )
    writer = FrameWriter(root / "input", source="up")
    writer.add_rows([{"id": "21204", "name": "updated"}, {"id": "21204A1", "name": "new"}])
    outcome = landing.execute(
        config,
        workflow_id=wid,
        node_id="land",
        frame=writer.finish(),
        workdir=root / "mapped",
        session_factory=factory,
        tenant_id="default",
        data_root=root,
    )
    assert outcome.status == "success"
    assert outcome.rows_written == 3
    with factory() as s:
        current = versioning.current_version(s, spec.id)
        assert current.version_id == outcome.version_id
    output = root / spec.id / outcome.version_id / f"{spec.table}.parquet"
    assert pq.read_schema(output).field("id").type == pa.string()
    assert {r["id"]: r["name"] for r in pq.read_table(output).to_pylist()} == {
        "21204": "updated",
        "21205": "kept",
        "21204A1": "new",
    }
    assert previous.read_bytes() == original


def test_failed_first_write_keeps_binding_and_retry(env):
    factory, wid, spec, _ = env
    config = LandConfig(new_table=spec)
    with pytest.raises(AppError):
        run(env, config, [{"id": "bad_integer", "name": "first"}])
    with factory() as s:
        assert s.get(WorkflowLandBinding, ("default", wid, "land")).dataset_id == spec.id
    assert run(env, config, [{"id": 1, "name": "first"}]).status == "success"


def test_mapping_addition_and_validation(env):
    import pyarrow.parquet as pq

    from contracts.dataset import DatasetColumn

    factory, _, spec, root = env
    config = LandConfig(
        new_table=spec, mode="incremental", column_mapping={"id": "key", "name": "label"}
    )
    assert run(env, config, [{"key": 1, "label": "old"}]).status == "success"
    with pytest.raises(AppError, match="缺少"):
        run(env, config, [{"key": 1}])
    with pytest.raises(AppError, match="未映射"):
        run(env, config, [{"key": 1, "label": "new", "region": "east"}])
    config.add_columns = [DatasetColumn(column="region", type="string")]
    outcome = run(env, config, [{"key": 2, "label": "new", "region": "east"}])
    result = pq.read_table(
        root / spec.id / outcome.version_id / f"{spec.table}.parquet"
    ).to_pylist()
    assert sorted(result, key=lambda r: r["id"]) == [
        {"id": 1, "name": "old", "region": None},
        {"id": 2, "name": "new", "region": "east"},
    ]
    with factory() as s:
        assert [c["column"] for c in s.get(TableAsset, spec.id).columns] == ["id", "name", "region"]


def test_conflicts_keys_types_and_preview(env):
    from modules.data_platform import repository

    factory, wid, spec, _ = env
    config = LandConfig(new_table=spec)
    with factory.begin() as s:
        result = landing.preview(
            s, config, workflow_id=wid, node_id="land", input_nodes=[], actor_id="test"
        )
        assert result.issues
        assert s.get(TableAsset, spec.id) is None
        assert s.get(WorkflowLandBinding, ("default", wid, "land")) is None
        repository.save_dataset(s, spec)
    with pytest.raises(AppError, match="占用"):
        run(env, config, [{"id": 1, "name": "x"}])
    existing = LandConfig(dataset_id=spec.id)
    for rows in ([{"id": 1.2, "name": "x"}], [{"id": "01", "name": "a"}, {"id": 1, "name": "b"}]):
        with pytest.raises(AppError):
            run(env, existing, rows)
    with factory() as s:
        s.info["tenant_id"] = "other"
        with pytest.raises(AppError):
            landing.target(s, existing, wid, "land")


def test_failed_publication_does_not_commit_columns(env, monkeypatch):
    from contracts.dataset import DatasetColumn
    from modules.data_platform import sync, versioning

    factory, _, spec, _ = env
    config = LandConfig(new_table=spec, mode="incremental")
    first = run(env, config, [{"id": 1, "name": "old"}])
    config.add_columns = [DatasetColumn(column="region", type="string")]

    def fail(*args, **kwargs):
        raise ValueError("publication failed")

    monkeypatch.setattr(sync.versioning, "publish_version", fail)
    with pytest.raises(AppError, match="publication failed"):
        run(env, config, [{"id": 2, "name": "new", "region": "east"}])
    with factory() as s:
        assert len(s.get(TableAsset, spec.id).columns) == 2
        assert versioning.current_version(s, spec.id).version_id == first.version_id


def test_concurrent_initialization_binds_once(env):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    factory, wid, spec, _ = env
    config = LandConfig(new_table=spec, mode="incremental")
    barrier = Barrier(2)

    def worker(identifier):
        barrier.wait(timeout=10)
        try:
            return run(env, config, [{"id": identifier, "name": str(identifier)}]).status
        except AppError as exc:
            assert "正在写入" in exc.message
            return "conflict"

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(worker, [1, 2]))
    assert "success" in statuses
    with factory() as s:
        bindings = list(
            s.scalars(select(WorkflowLandBinding).where(WorkflowLandBinding.workflow_id == wid))
        )
        assert len(bindings) == 1
        assert bindings[0].dataset_id == spec.id
    assert run(env, config, [{"id": 3, "name": "retry"}]).status == "success"


def test_initialization_never_upserts_racing_asset(env, monkeypatch):
    from modules.data_platform import repository

    factory, _, spec, _ = env
    original = landing._require_available

    def racing_create(session, definition):
        original(session, definition)
        with factory.begin() as other:
            repository.save_dataset(other, spec.model_copy(update={"name": "other creator"}))

    monkeypatch.setattr(landing, "_require_available", racing_create)
    with pytest.raises(AppError, match="其他请求创建"):
        run(env, LandConfig(new_table=spec), [{"id": 1, "name": "x"}])
    with factory() as s:
        assert s.get(TableAsset, spec.id).name == "other creator"


def test_prepare_without_key_keeps_every_row(env):

    _, _, spec, _ = env
    keyless = spec.model_copy(update={"primary_key": []})
    rows = [{"id": 1, "name": "a"}, {"id": 1, "name": "a"}, {"id": 2, "name": "b"}]
    _, mapped, _ = landing.prepare(LandConfig(new_table=keyless), keyless, rows)
    assert len(mapped) == len(rows)


def test_table_identity_rejects_path_escape():
    from pydantic import ValidationError

    for identifier in ["../outside", "/outside", "..", "a\\b"]:
        with pytest.raises(ValidationError, match="目录"):
            DatasetSpec(
                id=identifier,
                name="bad",
                table="orders",
                primary_key=["id"],
                columns=[{"column": "id", "type": "integer", "nullable": False}],
            )


def test_preview_api_uses_own_cache_without_creating(env, monkeypatch):
    from fastapi.testclient import TestClient

    from apps.api.deps import get_session
    from apps.api.main import create_app
    from db.models import FlowDebugCache
    from modules.governance.tokens import issue_token

    factory, wid, spec, _ = env
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    app = create_app()

    def sessions():
        with factory.begin() as s:
            yield s

    app.dependency_overrides[get_session] = sessions
    with factory.begin() as s:
        s.add(
            FlowDebugCache(
                workflow_id=wid,
                actor_id="landing-test",
                node_label="input",
                rows=[{"id": 1, "name": "test"}],
                row_count=1,
            )
        )
    try:
        with TestClient(app) as client:
            token = issue_token(
                actor_type="user", actor_id="landing-test", role="admin", tenant_id="default"
            )
            body = {
                "node_id": "land",
                "input_nodes": ["input"],
                "config": LandConfig(new_table=spec).model_dump(mode="json"),
            }
            response = client.post(
                f"/api/v1/flows/{wid}/land-preview",
                json=body,
                headers={"Authorization": f"Bearer {token}"},
            )
            assert response.status_code == 200, response.text
            assert response.json()["sample_rows"] == 1
            assert response.json()["issues"] == []
            foreign = issue_token(
                actor_type="user", actor_id="landing-test", role="admin", tenant_id="other"
            )

            assert (
                client.post(
                    f"/api/v1/flows/{wid}/land-preview",
                    json=body,
                    headers={"Authorization": f"Bearer {foreign}"},
                ).status_code
                == 404
            )
        with factory() as s:
            assert s.get(TableAsset, spec.id) is None
    finally:
        with factory.begin() as s:
            s.execute(delete(FlowDebugCache).where(FlowDebugCache.workflow_id == wid))
        get_settings.cache_clear()


def test_existing_target_rejects_other_space(env):
    from db.space_models import Space
    from modules.data_platform import repository

    factory, _, spec, _ = env
    space_id = str(uuid.uuid4())
    with factory.begin() as s:
        s.add(Space(id=space_id, tenant_id="default", name="other", kind="team", owner_id="test"))
        s.flush()
        repository.save_dataset(s, spec.model_copy(update={"space_id": space_id}))
    try:
        with pytest.raises(AppError, match="空间"):
            run(env, LandConfig(dataset_id=spec.id), [{"id": 1, "name": "x"}])
    finally:
        with factory.begin() as s:
            s.get(TableAsset, spec.id).space_id = None
            s.flush()
            s.execute(delete(Space).where(Space.id == space_id))


def test_initialized_target_has_workflow_update_entry(env):
    from db.models import WorkflowVersion
    from modules.data_platform.asset_storage import overview

    factory, wid, spec, _ = env
    config = LandConfig(new_table=spec)
    run(env, config, [{"id": 1, "name": "first"}])
    with factory.begin() as s:
        s.add(
            WorkflowVersion(
                workflow_id=wid,
                version=0,
                graph={
                    "nodes": [
                        {"id": "land", "kind": "land", "config": config.model_dump(mode="json")}
                    ],
                    "edges": [],
                },
            )
        )
        s.flush()
        result = overview(s, spec.id, reachable=set())
        assert any(entry.resource_id == wid for entry in result.updates)


def test_trial_runs_in_a_change_check_landing_but_never_write(env, monkeypatch):

    from contracts.flow import FlowNode
    from contracts.outbound_policy import OutboundPolicyRules
    from modules.data_platform import repository
    from modules.flow import nodes
    from modules.flow.frames import FrameWriter
    from modules.flow.variables import VariablePool

    factory, _wid, spec, root = env
    with factory.begin() as s:
        repository.save_dataset(s, spec)

    def frame_of(rows):
        writer = FrameWriter(root / f"input_{uuid.uuid4().hex[:6]}", source="up")
        writer.add_rows(rows)
        return writer.finish()

    def fail(*_a, **_k):
        raise AssertionError("试运行不能真落地")

    monkeypatch.setattr(landing, "execute", fail)
    monkeypatch.setattr(nodes, "_produced", lambda _ctx, _node: [])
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

    def land(rows):
        monkeypatch.setattr(nodes, "_input_frames", lambda _ctx, _node, _p: [frame_of(rows)])
        with factory() as s:
            ctx = nodes.NodeContext(
                pool=VariablePool(),
                session=s,
                session_factory=factory,
                data_root=root,
                outbound_policy=OutboundPolicyRules(),
                client=None,  # type: ignore[arg-type]
                inputs=[],
                run=nodes.RunMeta(trial=True),
                spool=root / "spool",
            )
            return nodes.run_land(node, ctx)

    out = land([{"id": 1, "name": "a"}, {"id": 2, "name": "b"}])
    assert out.value["status"] == "preview" and out.value["rows"] == 2
    assert "试运行不落地" in out.note
    with factory() as s:
        assert not s.scalars(select(DataVersion).where(DataVersion.source_id == spec.id)).all()

    with pytest.raises(AppError):
        land([{"id": 1, "name": "a"}, {"id": 1, "name": "b"}])


def test_only_runs_from_a_change_are_trial_runs():

    from types import SimpleNamespace

    from modules.flow import runner

    session = SimpleNamespace(get=lambda *_a: None)

    def meta(request):
        run = SimpleNamespace(
            id="r", workflow_id="wf", started_at=None, request=request, tenant_id="default"
        )
        return runner._run_meta(session, run)  # type: ignore[arg-type]

    trial = meta({"change_id": "c1", "space_id": "s1"})
    assert trial.trial and trial.space_id == "s1"
    assert not meta({"kind": "workflow"}).trial


def test_预检_没有主键的已有表选增量_报出来(env):

    from modules.data_platform import repository
    from modules.data_platform.merge import NO_KEY_INCREMENTAL

    factory, wid, spec, _ = env
    keyless = spec.model_copy(update={"primary_key": []})
    with factory.begin() as s:
        repository.save_dataset(s, keyless)
    with factory.begin() as s:
        result = landing.preview(
            s,
            LandConfig(dataset_id=keyless.id, mode="incremental"),
            workflow_id=wid,
            node_id="land",
            input_nodes=[],
            actor_id="test",
        )
    assert NO_KEY_INCREMENTAL in result.issues, result.issues


def test_没有主键选增量_错误码和上传推送一致():

    from contracts.errors import ErrorCode, InvalidRequestError
    from modules.data_platform.merge import NO_KEY_INCREMENTAL

    keyless = DatasetSpec(
        id="nokey",
        name="nokey",
        primary_key=[],
        columns=[{"column": "id", "type": "integer"}],
    )
    with pytest.raises(InvalidRequestError) as raised:
        landing._reject_keyless_incremental(
            LandConfig(dataset_id="nokey", mode="incremental"), keyless
        )
    assert raised.value.message == NO_KEY_INCREMENTAL
    assert raised.value.code == ErrorCode.INVALID_CONFIG
