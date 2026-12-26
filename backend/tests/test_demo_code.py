from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
import yaml
from sqlalchemy import select

from db.code_models import CodeDeployment, CodeEnvironment, CodeRepo
from db.models import AppUser
from modules.codebase import deploy
from modules.codebase import service as code_service
from modules.codebase.codecs import Context, discover, dump_yaml, files_of
from modules.codebase.codecs import dataset as dataset_codec
from modules.codebase.codecs import model as model_codec
from modules.codebase.codecs import report as report_codec
from modules.codebase.resources import Decoded, _cross_check
from modules.demo import code as demo_code
from modules.demo import pages as demo_pages
from modules.demo import seeder
from modules.demo.scenarios import SCENARIOS
from modules.governance.tokens import Principal
from modules.repository import engine
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

TODAY = date(2026, 10, 15)


@pytest.mark.parametrize("scene", SCENARIOS, ids=lambda scene: scene.key)
def test_every_demo_scene_becomes_valid_repository_resources(scene) -> None:
    files = demo_code.files(scene, TODAY, "space-x")
    resources, issues = discover(files)
    ctx = Context(space_id="space-x")
    decoded = []
    for resource in resources:
        own = files_of(resource, files)
        if resource.kind == "dataset":
            definition, found = dataset_codec.decode(resource, own, ctx)
        elif resource.kind == "model":
            definition, found = model_codec.decode(resource, own, ctx)
        else:
            definition, found = None, report_codec.decode(resource, own, ctx)[2]
        issues += [i for i in found if i.severity == "error"]
        decoded.append(Decoded(resource, resource.code, definition, []))
    issues += _cross_check(decoded, files)
    assert issues == []
    kinds = {r.kind for r in resources}
    assert {"dataset", "model", "chart", "dashboard"} <= kinds

    assert ("dataapp" in kinds) == bool(demo_pages.PAGES.get(scene.key))
    assert set(scene.dashboard_names) <= {
        yaml.safe_load(files[r.file("dashboard.yaml")])["name"]
        for r in resources
        if r.kind == "dashboard"
    }


def test_dashboards_point_at_chart_codes_and_embedded_chart_files() -> None:
    files = demo_code.report_files(SCENARIOS[0].report_files(TODAY))
    boards = [path for path in files if path.endswith("/dashboard.yaml")]
    charts = {path.rsplit("/", 2)[-2] for path in files if path.endswith("/chart.yaml")}
    refs = [
        tile["properties"]
        for path in boards
        for tile in yaml.safe_load(files[path])["tiles"]
        if tile.get("type") == "saved_chart"
    ]
    assert refs and all("chartPath" not in p and "chartKey" not in p for p in refs)
    assert {p["chart"] for p in refs if "chart" in p} <= charts


@pytest.mark.integration
def test_seed_commits_once_and_deploys_as_the_administrator(default_env: Env) -> None:  # noqa: F811
    env = default_env
    scene = SCENARIOS[0]

    owner = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id="default")
    admin = AppUser(code=f"demo-deployer-{uuid.uuid4().hex[:8]}", role="admin", enabled=True)
    with env.factory.begin() as session:
        session.add(admin)
    try:
        _seed_and_deploy(env, scene, owner)
    finally:
        with env.factory.begin() as session:
            session.delete(session.get(AppUser, admin.id))


def _seed_and_deploy(env: Env, scene, owner: Principal) -> None:
    assert seeder._code(env.factory, env.sid, TODAY, scene, owner) == "等待：已排部署"
    with env.factory() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        head = code_service._ref(session, repo, code_service.MAIN).commit_sha
        files = engine.files_at(code_service._store(repo), head)
        assert demo_code.MARKER in files
        assert any(path.startswith(f"数据/{scene.collection_id}/") for path in files)
        production = session.scalar(
            select(CodeEnvironment).where(CodeEnvironment.repo_id == repo.id)
        )
        assert set(production.row_policies) == {m.id for m in scene.models}
        queued = session.scalar(
            select(CodeDeployment).where(CodeDeployment.environment_id == production.id)
        )
        assert queued.commit_sha == head

        assert deploy._principal(session, queued).is_admin

        assert queued.state["trigger"] == "demo"
    assert seeder._code(env.factory, env.sid, TODAY, scene, owner).startswith("等待：部署进行中")
    with env.factory.begin() as session:
        row = session.get(CodeDeployment, queued.id)
        row.status, row.error, row.finished_at = "failed", "模拟失败", datetime.now(timezone.utc)
    assert "部署失败" in seeder._code(env.factory, env.sid, TODAY, scene, owner)
    with env.factory.begin() as session:
        session.get(CodeDeployment, queued.id).finished_at -= timedelta(minutes=10)

    assert seeder._code(env.factory, env.sid, TODAY, scene, owner) == "等待：已排部署"
    with env.factory.begin() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        assert code_service._ref(session, repo, code_service.MAIN).commit_sha == head
        production = session.scalar(
            select(CodeEnvironment).where(CodeEnvironment.repo_id == repo.id)
        )
        for active in session.scalars(
            select(CodeDeployment).where(CodeDeployment.status.in_(("queued", "running")))
        ):
            active.status = "cancelled"
        production.deployed_commit = head
    assert seeder._code(env.factory, env.sid, TODAY, scene, owner) is None


LATER = date(2026, 12, 3)
NEW_PAGE = "报表/HTML 报告/新页面/dataapp.yaml"


@pytest.fixture
def deployer(default_env: Env):  # noqa: F811
    admin = AppUser(code=f"demo-deployer-{uuid.uuid4().hex[:8]}", role="admin", enabled=True)
    with default_env.factory.begin() as session:
        session.add(admin)
    yield admin
    with default_env.factory.begin() as session:
        session.delete(session.get(AppUser, admin.id))


def _two_versions(monkeypatch) -> None:

    real = demo_code.files

    def files(scene, today, space_id):
        out = real(scene, today, space_id)
        if demo_code.VERSION >= 2:
            out[NEW_PAGE] = "name: 新页面\n"
        return out

    monkeypatch.setattr(demo_code, "files", files)
    monkeypatch.setattr(demo_code, "VERSION", 1)


def _main(env: Env) -> tuple[str, dict[str, str]]:
    with env.factory() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        head = code_service._ref(session, repo, code_service.MAIN).commit_sha
        return head, engine.files_at(code_service._store(repo), head)


def _settle(env: Env, *, deployed: str | None) -> None:

    with env.factory.begin() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        production = deploy.production_environment(session, repo)
        for row in session.scalars(
            select(CodeDeployment).where(CodeDeployment.environment_id == production.id)
        ):
            if row.status in ("queued", "running"):
                row.status = "succeeded" if deployed else "failed"
                row.error = "" if deployed else "模拟失败"
                row.finished_at = datetime.now(timezone.utc) - timedelta(minutes=10)
        production.deployed_commit = deployed


def _marker(files: dict[str, str], env: Env) -> dict:
    with env.factory() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        text = engine.get_blob(code_service._store(repo), files[demo_code.MARKER]).decode()
    return yaml.safe_load(text)


def _upgrade_from_v1(env: Env, monkeypatch, owner: Principal, *, deployed: bool) -> str:
    scene = SCENARIOS[0]
    _two_versions(monkeypatch)
    assert seeder._code(env.factory, env.sid, TODAY, scene, owner) == "等待：已排部署"
    v1_head, v1_files = _main(env)
    _settle(env, deployed=v1_head if deployed else None)
    monkeypatch.setattr(demo_code, "VERSION", 2)
    assert seeder._code(env.factory, env.sid, LATER, scene, owner) == "等待：已排部署"
    head, files = _main(env)
    assert head != v1_head
    marker = _marker(files, env)

    assert marker["version"] == 2 and marker["baseline"] == TODAY.isoformat()
    assert {p: b for p, b in files.items() if p != demo_code.MARKER and p != NEW_PAGE} == {
        p: b for p, b in v1_files.items() if p != demo_code.MARKER
    }
    assert NEW_PAGE in files
    with env.factory() as session:
        queued = session.scalar(
            select(CodeDeployment)
            .where(CodeDeployment.status == "queued")
            .order_by(CodeDeployment.created_at.desc())
        )
        assert queued is not None and queued.commit_sha == head
    return head


OWNER = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id="default")


def test_never_deployed_v1_space_still_upgrades(default_env: Env, deployer, monkeypatch) -> None:  # noqa: F811

    _upgrade_from_v1(default_env, monkeypatch, OWNER, deployed=False)


def test_deployed_v1_space_upgrades(default_env: Env, deployer, monkeypatch) -> None:  # noqa: F811

    _upgrade_from_v1(default_env, monkeypatch, OWNER, deployed=True)


def test_edited_space_is_not_upgraded_and_counts_as_done(
    default_env: Env,  # noqa: F811
    deployer,
    monkeypatch,
) -> None:
    env, scene = default_env, SCENARIOS[0]
    _two_versions(monkeypatch)
    assert seeder._code(env.factory, env.sid, TODAY, scene, OWNER) == "等待：已排部署"
    _settle(env, deployed=None)

    with env.factory.begin() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        store = code_service._store(repo)
        ref = code_service._ref(session, repo, code_service.MAIN)
        tree = engine.files_at(store, ref.commit_sha)
        tree["README.md"] = engine.put_blob(store, "人写的说明\n".encode())
        sha = engine.create_commit(
            store,
            tree=engine.write_tree(store, tree),
            parents=[ref.commit_sha],
            author="someone <someone@example.com>",
            message="手工修改",
        )
        code_service._move_ref(session, repo, ref, sha, OWNER)
    monkeypatch.setattr(demo_code, "VERSION", 2)
    with env.factory() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        production = session.scalar(
            select(CodeEnvironment).where(CodeEnvironment.repo_id == repo.id)
        )
        assert seeder.version_state(session, repo) == "edited"
        assert "被人改过" in (seeder.upgrade_note(session, env.sid) or "")

    assert seeder._code(env.factory, env.sid, LATER, scene, OWNER) == "等待：已排部署"
    head, files = _main(env)
    assert head == sha and NEW_PAGE not in files
    _settle(env, deployed=sha)
    assert seeder._code(env.factory, env.sid, LATER, scene, OWNER) is None
    with env.factory() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        production = session.scalar(
            select(CodeEnvironment).where(CodeEnvironment.repo_id == repo.id)
        )

        assert seeder.code_done(session, repo, production)


def test_legacy_v1_marker_without_baseline_uses_the_seed_commit_date(
    default_env: Env,  # noqa: F811
    deployer,
    monkeypatch,
) -> None:

    env, scene = default_env, SCENARIOS[0]
    _two_versions(monkeypatch)
    two = demo_code.files

    def legacy(s, today, sid):
        out = two(s, today, sid)
        if demo_code.VERSION == 1:
            out[demo_code.MARKER] = dump_yaml({"scenario": s.key, "version": 1})
        return out

    monkeypatch.setattr(demo_code, "files", legacy)
    seeded = date.today()
    assert seeder._code(env.factory, env.sid, seeded, scene, OWNER) == "等待：已排部署"
    _, v1_files = _main(env)
    _settle(env, deployed=None)
    monkeypatch.setattr(demo_code, "VERSION", 2)
    assert seeder._code(env.factory, env.sid, LATER, scene, OWNER) == "等待：已排部署"
    _, files = _main(env)
    assert _marker(files, env)["baseline"] == seeded.isoformat()
    assert {p: b for p, b in files.items() if p not in (demo_code.MARKER, NEW_PAGE)} == {
        p: b for p, b in v1_files.items() if p != demo_code.MARKER
    }


def test_content_change_without_a_version_bump_still_reaches_untouched_spaces(
    default_env: Env,  # noqa: F811
    deployer,
    monkeypatch,
) -> None:

    env, scene = default_env, SCENARIOS[0]
    real = demo_code.files
    extra: dict[str, str] = {}
    monkeypatch.setattr(demo_code, "files", lambda s, t, sid: real(s, t, sid) | extra)
    assert seeder._code(env.factory, env.sid, TODAY, scene, OWNER) == "等待：已排部署"
    first, _ = _main(env)
    _settle(env, deployed=first)
    assert seeder._code(env.factory, env.sid, LATER, scene, OWNER) is None
    extra[NEW_PAGE] = "name: 后来补上的页面\n"
    seeder._EXPECTED.clear()
    assert seeder._code(env.factory, env.sid, LATER, scene, OWNER) == "等待：已排部署"
    head, files = _main(env)
    assert head != first and NEW_PAGE in files
    assert _marker(files, env)["baseline"] == TODAY.isoformat()


def _human_commit(env: Env, change) -> str:

    with env.factory.begin() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        store = code_service._store(repo)
        ref = code_service._ref(session, repo, code_service.MAIN)
        tree = engine.files_at(store, ref.commit_sha)
        change(tree, store)
        sha = engine.create_commit(
            store,
            tree=engine.write_tree(store, tree),
            parents=[ref.commit_sha],
            author="someone <someone@example.com>",
            message="手工修改",
        )
        code_service._move_ref(session, repo, ref, sha, OWNER)
        return sha


def _seed_live(env: Env) -> str:
    scene = SCENARIOS[0]
    assert seeder._code(env.factory, env.sid, TODAY, scene, OWNER) == "等待：已排部署"
    head, _ = _main(env)
    _settle(env, deployed=head)
    return head


def test_deleting_the_marker_does_not_reseed_over_someone_elses_work(
    default_env: Env,  # noqa: F811
    deployer,
) -> None:

    env = default_env
    _seed_live(env)
    sha = _human_commit(env, lambda tree, store: tree.pop(demo_code.MARKER))
    with env.factory() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        assert seeder.version_state(session, repo) == "edited"
    _settle(env, deployed=sha)
    assert seeder._code(env.factory, env.sid, LATER, SCENARIOS[0], OWNER) is None
    assert _main(env)[0] == sha


def test_a_broken_marker_counts_as_edited_instead_of_crashing(
    default_env: Env,  # noqa: F811
    deployer,
) -> None:

    env = default_env
    _seed_live(env)

    def broken(tree, store):
        tree[demo_code.MARKER] = engine.put_blob(store, b"- a\n- b\n")

    sha = _human_commit(env, broken)
    _settle(env, deployed=sha)
    with env.factory() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        assert seeder.version_state(session, repo) == "edited"
        assert seeder.space_code_done(session, env.sid)


def test_done_check_looks_at_production_not_a_preview_environment(
    default_env: Env,  # noqa: F811
    deployer,
) -> None:

    env = default_env
    head = _seed_live(env)
    with env.factory.begin() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        session.add(
            CodeEnvironment(
                id=str(uuid.uuid4()),
                tenant_id="default",
                repo_id=repo.id,
                name=f"preview-{uuid.uuid4().hex[:6]}",
            )
        )

    _settle(env, deployed=None)
    _settle(env, deployed=head)
    with env.factory() as session:
        assert seeder.space_code_done(session, env.sid)


def test_marker_reads_are_cached_per_commit(
    default_env: Env,  # noqa: F811
    deployer,
    monkeypatch,
) -> None:

    env = default_env
    _seed_live(env)
    reads = []
    real = engine.files_at
    monkeypatch.setattr(
        engine, "files_at", lambda store, commit: reads.append(commit) or real(store, commit)
    )
    with env.factory() as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        seeder.version_state(session, repo)
        seeder.version_state(session, repo)
    assert len(reads) <= 1
