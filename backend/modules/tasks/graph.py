from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select, tuple_
from sqlalchemy.orm import Session

from contracts.dataset_collection import DatasetCollectionDraft
from contracts.errors import AppError, InvalidRequestError
from db.code_models import CodeEnvironment, CodeRepo
from db.models import DatasetCollection

PRODUCTION = "production"


@dataclass
class _Dataset:
    id: str
    space_id: str | None
    draft: DatasetCollectionDraft

    def builds(self) -> bool:
        return any(t.storage_mode == "materialized" for t in self.draft.tables)


@dataclass
class _Workflow:
    id: str
    space_id: str | None

    blocked: str = ""


@dataclass
class _World:
    datasets: dict[str, _Dataset] = field(default_factory=dict)
    producer: dict[str, str] = field(default_factory=dict)
    workflows: dict[str, _Workflow] = field(default_factory=dict)

    landed: dict[str, list[str]] = field(default_factory=dict)


def _world(session: Session, tenant_id: str) -> _World:
    world = _World()
    table = DatasetCollection.__table__
    rows = session.execute(
        select(table.c.id, table.c.space_id, table.c.draft).where(
            table.c.tenant_id == tenant_id,
            table.c.environment_id.is_(None),
            table.c.deleted_at.is_(None),
        )
    ).all()
    for row in rows:
        try:
            draft = DatasetCollectionDraft.model_validate(row.draft)
        except ValueError:
            continue
        world.datasets[row.id] = _Dataset(row.id, row.space_id, draft)
        world.producer.update(produces(row.id, draft))
    _workflows(session, tenant_id, world)
    return world


def _workflows(session: Session, tenant_id: str, world: _World) -> None:

    from db.models import Workflow, WorkflowLandBinding, WorkflowVersion

    flows = Workflow.__table__
    rows = session.execute(
        select(flows.c.id, flows.c.space_id, flows.c.published_version, flows.c.enabled).where(
            flows.c.tenant_id == tenant_id,
            flows.c.environment_id.is_(None),
            flows.c.deleted_at.is_(None),
        )
    ).all()
    if not rows:
        return
    targets: dict[str, set[str]] = {r.id: set() for r in rows}
    versions = WorkflowVersion.__table__
    wanted = {r.id: r.published_version or 0 for r in rows}

    land_nodes: dict[str, set[str]] = {r.id: set() for r in rows}
    for version in session.execute(
        select(versions.c.workflow_id, versions.c.graph).where(
            tuple_(versions.c.workflow_id, versions.c.version).in_(list(wanted.items()))
        )
    ):
        for item in (version.graph or {}).get("nodes") or []:
            if (item or {}).get("kind") != "land":
                continue
            land_nodes[version.workflow_id].add(str(item.get("id")))
            chosen = (item.get("config") or {}).get("dataset_id")
            if chosen:
                targets[version.workflow_id].add(str(chosen))
    bindings = WorkflowLandBinding.__table__
    for binding in session.execute(
        select(bindings.c.workflow_id, bindings.c.node_id, bindings.c.dataset_id).where(
            bindings.c.tenant_id == tenant_id, bindings.c.workflow_id.in_(list(targets))
        )
    ):
        if binding.node_id in land_nodes[binding.workflow_id]:
            targets[binding.workflow_id].add(binding.dataset_id)
    for row in rows:
        if not targets[row.id]:
            continue
        if row.published_version is None:
            blocked = "工作流还没发布过"
        elif not row.enabled:
            blocked = "工作流已停用"
        else:
            blocked = ""
        world.workflows[row.id] = _Workflow(row.id, row.space_id, blocked)
        for asset in sorted(targets[row.id]):
            world.landed.setdefault(asset, []).append(row.id)


def produces(collection_id: str, draft: DatasetCollectionDraft) -> dict[str, str]:

    from modules.data_platform.materialize import internal_asset_id

    return {
        internal_asset_id(collection_id, entry.id): collection_id
        for entry in draft.tables
        if entry.storage_mode == "materialized"
    }


def among(drafts: dict[str, DatasetCollectionDraft]) -> dict[str, list[str]]:

    producer: dict[str, str] = {}
    for collection_id, draft in drafts.items():
        producer.update(produces(collection_id, draft))
    ups = {
        collection_id: _upstreams(_World(producer=producer), _Dataset(collection_id, None, d), None)
        for collection_id, d in drafts.items()
    }
    stack: list[str] = []
    done: set[str] = set()

    def visit(collection_id: str) -> None:
        if collection_id in stack:
            cycle = stack[stack.index(collection_id) :] + [collection_id]
            raise InvalidRequestError("数据集之间的依赖成环：" + " → ".join(cycle))
        if collection_id in done:
            return
        stack.append(collection_id)
        for upstream in ups[collection_id]:
            visit(upstream)
        stack.pop()
        done.add(collection_id)

    for collection_id in sorted(ups):
        visit(collection_id)
    return ups


def untangle(
    drafts: dict[str, DatasetCollectionDraft],
) -> tuple[dict[str, list[str]], list[list[str]]]:

    producer: dict[str, str] = {}
    for collection_id, draft in drafts.items():
        producer.update(produces(collection_id, draft))
    ups = {
        collection_id: _upstreams(_World(producer=producer), _Dataset(collection_id, None, d), None)
        for collection_id, d in drafts.items()
    }

    index: dict[str, int] = {}
    low: dict[str, int] = {}
    stack: list[str] = []
    on_stack: set[str] = set()
    component: dict[str, int] = {}
    groups: list[list[str]] = []

    def visit(node: str) -> None:
        index[node] = low[node] = len(index)
        stack.append(node)
        on_stack.add(node)
        for upstream in ups[node]:
            if upstream not in index:
                visit(upstream)
                low[node] = min(low[node], low[upstream])
            elif upstream in on_stack:
                low[node] = min(low[node], index[upstream])
        if low[node] == index[node]:
            group: list[str] = []
            while True:
                member = stack.pop()
                on_stack.discard(member)
                component[member] = len(groups)
                group.append(member)
                if member == node:
                    break
            groups.append(sorted(group))

    for collection_id in sorted(ups):
        if collection_id not in index:
            visit(collection_id)
    untangled = {
        collection_id: [u for u in found if component[u] != component[collection_id]]
        for collection_id, found in ups.items()
    }
    return untangled, sorted(group for group in groups if len(group) > 1)


def followers(
    building: dict[str, DatasetCollectionDraft],
    others: dict[str, DatasetCollectionDraft],
    changing: set[str] | None = None,
) -> dict[str, set[str]]:

    from modules.data_platform.collection_jobs import _pinned_assets
    from modules.data_platform.materialize import internal_asset_id
    from modules.data_platform.preparation_sql import SourceError, input_entries

    if changing is None:
        changing = set()
        for collection_id, draft in building.items():
            changing.update(produces(collection_id, draft))
    changing = set(changing)
    chosen: dict[str, set[str]] = {}

    found = True
    while found:
        found = False
        for collection_id, draft in sorted({**building, **others}.items()):
            for entry in draft.tables:
                asset = internal_asset_id(collection_id, entry.id)
                if entry.storage_mode != "materialized" or asset in changing:
                    continue
                try:
                    reads = _pinned_assets(input_entries(entry, draft))
                except SourceError:
                    reads = _pinned_assets([entry])
                if reads & changing:
                    changing.add(asset)
                    if collection_id in others:
                        chosen.setdefault(collection_id, set()).add(entry.id)
                    found = True
    return chosen


def _reads(dataset: _Dataset, tables: list[str] | None) -> set[str]:

    from modules.data_platform.collection_jobs import _pinned_assets
    from modules.data_platform.preparation_sql import input_entries

    entries = dataset.draft.tables
    if tables:
        chosen = [t for t in entries if t.id in set(tables)]
        entries = list(
            {e.id: e for t in chosen for e in [t, *input_entries(t, dataset.draft)]}.values()
        )
    return _pinned_assets(list(entries))


def reads(draft: DatasetCollectionDraft) -> set[str]:

    return _reads(_Dataset("", None, draft), None)


def _upstreams(world: _World, dataset: _Dataset, tables: list[str] | None) -> list[str]:
    found = {world.producer[a] for a in _reads(dataset, tables) if a in world.producer}
    found.discard(dataset.id)
    return sorted(found)


def _landers(world: _World, dataset: _Dataset, tables: list[str] | None) -> list[str]:

    found = {
        w
        for a in _reads(dataset, tables)
        if a not in world.producer
        for w in world.landed.get(a, [])
    }
    return sorted(found)


def watch(draft: DatasetCollectionDraft, collection_id: str, tables: list[str] | None) -> set[str]:

    return _reads(_Dataset(collection_id, None, draft), tables) - set(
        produces(collection_id, draft)
    )


def parsed(collection: Any) -> DatasetCollectionDraft | None:

    try:
        return DatasetCollectionDraft.model_validate(collection.draft or {})
    except ValueError:
        return None


def expand_tables(
    draft: DatasetCollectionDraft,
    chosen: list[str],
    updated: set[str],
    moved: dict[str, str] | None = None,
) -> tuple[list[str], dict[str, str]]:

    from modules.data_platform.collection_jobs import _pinned_assets
    from modules.data_platform.collection_plan import order, upstreams

    moved = moved or {}
    names = {t.id: t.name or t.id for t in draft.tables}
    generated = {t.id for t in draft.tables if t.storage_mode == "materialized"}
    dirty = set(chosen)

    why: dict[str, str] = {}
    for entry in order(draft, include_refs=True):
        if entry.id in dirty:
            continue
        hit = sorted(_pinned_assets([entry]) & updated)
        cause = moved.get(entry.id) or (f"读的表资产 {hit[0]} 这次会被上游刷新" if hit else "")
        if not cause:
            for upstream in upstreams(entry):
                if upstream in dirty:
                    cause = "" if upstream in generated else why.get(upstream, "")
                    cause = cause or f"读了这次重算的表「{names.get(upstream, upstream)}」"
                    break
        if not cause:
            continue
        dirty.add(entry.id)
        why[entry.id] = cause
    ordered = [t.id for t in order(draft)]
    return [t for t in ordered if t in dirty], {t: why[t] for t in ordered if t in why}


def _moved_now(session: Session, collection_id: str) -> dict[str, str]:

    from db.models import CollectionRevision
    from modules.data_platform import collection_snapshots
    from modules.data_platform.collection_jobs import _pin_inputs
    from modules.data_platform.preparation_sql import SourceError, input_entries

    table = DatasetCollection.__table__
    record = session.execute(
        select(table.c.published_revision).where(table.c.id == collection_id)
    ).first()
    if record is None or record.published_revision is None:
        return {}
    stored = session.get(CollectionRevision, (collection_id, record.published_revision))
    if stored is None:
        return {}
    draft = DatasetCollectionDraft.model_validate(stored.definition)
    base = collection_snapshots.base_for(
        session, collection_id, kind="refresh", revision=record.published_revision
    )
    if base is None:
        return {}
    try:
        deps = {i.id: i for e in draft.tables for i in input_entries(e, draft)}
    except SourceError:
        return {}
    inputs = {k: v for k, v in _pin_inputs(session, list(deps.values())).items() if v}
    return {
        t: "读的表资产已经出了新版本（和上一版构建时读的不同）"
        for t in collection_snapshots.moved_inputs(session, collection_id, base, draft, inputs)
    }


def _node(key: str, kind: str, target: str | None, after: list[str], **detail: Any) -> dict:
    return {"key": key, "kind": kind, "target_id": target, "after": sorted(after), "detail": detail}


def _build(
    world: _World,
    roots: list[tuple[str, list[str] | None]],
    *,
    space_id: str | None,
    with_upstream: bool,
    after: list[str],
    may_refresh: Callable[[str], bool] | None = None,
    may_run: Callable[[str], bool] | None = None,
    moved: Callable[[str], dict[str, str]] | None = None,
    fresh: set[str] | None = None,
    run_workflows: bool = True,
) -> dict[str, Any]:

    nodes: dict[str, dict] = {}
    order: list[str] = []
    checks: list[str] = []
    notes: list[str] = []
    stack: list[str] = []
    done: set[str] = set()
    fresh = fresh or set()

    def note(text: str) -> None:
        if text not in notes:
            notes.append(text)

    def landed_by(workflow_id: str) -> set[str]:
        return {a for a, flows in world.landed.items() if workflow_id in flows}

    def resolve(dataset: _Dataset, tables: list[str] | None) -> tuple[list[str], set[str]]:

        ups: list[str] = []
        updated: set[str] = set()
        reads = _reads(dataset, tables)
        for upstream in _upstreams(world, dataset, tables):
            producer = world.datasets[upstream]
            own = space_id is not None and producer.space_id == space_id
            just = sorted(a for a in reads & fresh if world.producer.get(a) == upstream)
            if with_upstream and own and just:
                why = f"它刚出了新版本（{just[0]}），这次是因此触发的，不再替它刷新"
                ups.append(check(upstream, why))
            elif with_upstream and own and (may_refresh is None or may_refresh(upstream)):
                ups.append(visit(upstream, None))
                updated |= set(produces(upstream, producer.draft))
            elif with_upstream and own:
                why = "计划的负责人没有这个数据集的「定时」权限，不替它刷新"
                ups.append(check(upstream, why))
                note(f"上游数据集 {upstream} 只检查：{why}")
            else:
                why = "没开「连同上游一起刷新」" if own else "别的空间或平台级的上游，不替它刷新"
                ups.append(check(upstream, why))
        for workflow_id in _landers(world, dataset, tables):
            flow = world.workflows[workflow_id]
            own = space_id is not None and flow.space_id == space_id
            lands = landed_by(workflow_id)
            if not run_workflows:
                why = "环境级定时任务不替工作流运行（工作流按它自己的定时跑），只检查"
            elif with_upstream and own and lands & reads & fresh:
                why = "它刚落地了新版本，这次是因此触发的，不再替它运行"
            elif with_upstream and own and not flow.blocked:
                if may_run is None or may_run(workflow_id):
                    key = f"workflow:{workflow_id}"
                    if key not in nodes:
                        nodes[key] = _node(
                            key, "workflow", workflow_id, [], assets=sorted(lands & reads)
                        )
                        order.append(key)
                    elif nodes[key]["kind"] == "workflow":
                        merged = set(nodes[key]["detail"].get("assets") or []) | (lands & reads)
                        nodes[key]["detail"]["assets"] = sorted(merged)
                    ups.append(key)
                    updated |= lands
                    continue
                why = "计划的负责人不能运行这条工作流（要平台管理员和它的「运行」权限），不替它运行"
                note(f"上游工作流 {workflow_id} 只检查：{why}")
            elif with_upstream and own:
                why = f"{flow.blocked}，不替它运行"
                note(f"上游工作流 {workflow_id} 只检查：{why}")
            elif own:
                why = "没开「连同上游一起刷新」"
            else:
                why = "别的空间的工作流，不替它运行"
            ups.append(check(workflow_id, why, workflow=True))
        return ups, updated

    def visit(collection_id: str, tables: list[str] | None) -> str:
        key = f"dataset:{collection_id}"
        if collection_id in stack:
            cycle = stack[stack.index(collection_id) :] + [collection_id]
            raise InvalidRequestError("数据集之间的依赖成环：" + " → ".join(cycle))
        if collection_id in done:
            return key
        stack.append(collection_id)
        dataset = world.datasets[collection_id]
        current = list(tables) if tables else None
        added: dict[str, str] = {}
        already = moved(collection_id) if (moved is not None and current) else {}
        while True:
            ups, updated = resolve(dataset, current)
            if current is None:
                break

            grown, why = expand_tables(dataset.draft, list(tables or []), updated, already)
            added = why
            if set(grown) == set(current):
                break
            current = grown
        stack.pop()
        done.add(collection_id)
        detail: dict[str, Any] = {"tables": list(tables or [])}
        if added:
            detail["added"] = added
            names = {t.id: t.name or t.id for t in dataset.draft.tables}
            note(
                f"数据集 {collection_id} 只选了部分表，为保证同一版数据一致，会一起重算："
                + "；".join(f"「{names.get(t, t)}」（{r}）" for t, r in added.items())
            )
        nodes[key] = _node(key, "dataset", collection_id, ups, **detail)
        order.append(key)
        return key

    def check(target: str, why: str, *, workflow: bool = False) -> str:
        key = f"check:workflow:{target}" if workflow else f"check:{target}"
        if key not in nodes:
            extra: dict[str, Any] = {"workflow": True} if workflow else {}
            nodes[key] = _node(key, "check", target, [], reason=why, **extra)
            order.append(key)
            checks.append(f"workflow:{target}" if workflow else target)
        return key

    for collection_id, tables in roots:
        visit(collection_id, tables)
    waits = []
    for schedule_id in after:
        key = f"check:schedule:{schedule_id}"
        nodes[key] = _node(key, "check", schedule_id, [], schedule=True)
        order.insert(0, key)
        waits.append(key)

    for key in order:
        node = nodes[key]
        if node["kind"] != "dataset" or not waits:
            continue
        if not any(nodes[a]["kind"] == "dataset" for a in node["after"]):
            node["after"] = sorted({*node["after"], *waits})
    datasets = [k for k in order if nodes[k]["kind"] == "dataset"]
    nodes["models"] = _node(
        "models", "models", None, datasets, collections=[nodes[k]["target_id"] for k in datasets]
    )
    order.append("models")
    planned = [nodes[k] for k in order]
    return {
        "nodes": planned,
        "edges": [[up, n["key"]] for n in planned for up in n["after"]],
        "notes": notes,
        "unchecked_upstreams": checks,
    }


def for_dataset(
    session: Session,
    *,
    tenant_id: str,
    space_id: str | None,
    collection_id: str,
    tables: list[str],
    with_upstream: bool,
    after: list[str],
    may_refresh: Callable[[str], bool] | None = None,
    may_run: Callable[[str], bool] | None = None,
    fresh: set[str] | None = None,
) -> dict[str, Any]:

    world = _world(session, tenant_id)
    if collection_id not in world.datasets:
        return _single(collection_id, tables)
    return _build(
        world,
        [(collection_id, tables or None)],
        space_id=space_id,
        with_upstream=with_upstream,
        after=after,
        may_refresh=may_refresh,
        may_run=may_run,
        moved=lambda collection_id: _moved_now(session, collection_id),
        fresh=fresh,
    )


def _single(collection_id: str, tables: list[str]) -> dict[str, Any]:
    key = f"dataset:{collection_id}"
    nodes = [
        _node(key, "dataset", collection_id, [], tables=list(tables)),
        _node("models", "models", None, [key], collections=[collection_id]),
    ]
    return {"nodes": nodes, "edges": [[key, "models"]], "notes": [], "unchecked_upstreams": []}


def for_environment(
    session: Session, schedule: Any, may_run: Callable[[str], bool] | None = None
) -> dict[str, Any]:

    envs, repos = CodeEnvironment.__table__, CodeRepo.__table__
    env = session.execute(
        select(envs.c.repo_id, envs.c.name, envs.c.change_id).where(envs.c.id == schedule.target_id)
    ).first()
    repo = (
        session.execute(
            select(repos.c.space_id).where(
                repos.c.id == env.repo_id, repos.c.tenant_id == schedule.tenant_id
            )
        ).first()
        if env is not None
        else None
    )
    if env is None or repo is None or env.name != PRODUCTION or env.change_id is not None:
        key = f"environment:{schedule.target_id}"
        node = _node(key, "environment", schedule.target_id, [])
        return {"nodes": [node], "edges": [], "notes": [], "unchecked_upstreams": []}
    world = _world(session, schedule.tenant_id)
    roots = sorted(
        d.id for d in world.datasets.values() if d.space_id == repo.space_id and d.builds()
    )
    if not roots:
        raise NothingToRefreshError("这个环境里没有要生成数据的数据集")
    return _build(
        world,
        [(r, None) for r in roots],
        space_id=repo.space_id,
        with_upstream=True,
        after=list(schedule.after or []),
        may_run=may_run,
        run_workflows=False,
    )


class NothingToRefreshError(InvalidRequestError): ...


def actor_principal(session: Session, tenant_id: str, actor_id: str | None) -> Any:

    from db.models import AppUser
    from modules.governance.tokens import Principal
    from modules.governance.users import live_state

    if not actor_id:
        return None
    users = AppUser.__table__
    account = session.execute(select(users.c.tenant_id).where(users.c.id == actor_id)).first()
    if account is not None and account.tenant_id != tenant_id:
        return None
    try:
        state = live_state(session, actor_id)
    except AppError:
        return None
    role, version = state if state is not None else ("viewer", 0)
    return Principal(
        actor_type="user", actor_id=actor_id, role=role, tenant_id=tenant_id, auth_version=version
    )


def refresher(session: Session, principal: Any) -> Callable[[str], bool]:

    from modules.governance.authorization import has_resource

    seen: dict[str, bool] = {}

    def allowed(collection_id: str) -> bool:
        if principal is None:
            return False
        if collection_id not in seen:
            seen[collection_id] = has_resource(
                session, principal, "collection", collection_id, "schedule"
            )
        return seen[collection_id]

    return allowed


def runner(session: Session, principal: Any) -> Callable[[str], bool]:

    from modules.governance.authorization import has_resource

    seen: dict[str, bool] = {}

    def allowed(workflow_id: str) -> bool:
        if principal is None or not principal.is_admin:
            return False
        if workflow_id not in seen:
            seen[workflow_id] = has_resource(session, principal, "workflow", workflow_id, "run")
        return seen[workflow_id]

    return allowed


def plan(session: Session, schedule: Any, fresh: set[str] | None = None) -> dict[str, Any]:

    missing = object()
    previous = session.info.get("tenant_id", missing)
    session.info["tenant_id"] = schedule.tenant_id
    try:
        actor = actor_principal(
            session, schedule.tenant_id, schedule.updated_by or schedule.created_by
        )
        if schedule.kind == "environment":
            return for_environment(session, schedule, may_run=runner(session, actor))
        return for_dataset(
            session,
            tenant_id=schedule.tenant_id,
            space_id=schedule.space_id,
            collection_id=schedule.target_id,
            tables=list(schedule.tables or []),
            with_upstream=bool(schedule.with_upstream),
            after=list(schedule.after or []),
            may_refresh=refresher(session, actor),
            may_run=runner(session, actor),
            fresh=fresh,
        )
    finally:
        if previous is missing:
            session.info.pop("tenant_id", None)
        else:
            session.info["tenant_id"] = previous
