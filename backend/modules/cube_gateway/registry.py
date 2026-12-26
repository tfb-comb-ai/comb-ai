from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.errors import ErrorCode, InvalidQueryError, not_found
from db.models import CubeModelArtifact, CubeSnapshotSet, SemanticModel, SemanticModelRelease
from modules.cube_gateway import view_access
from modules.data_platform import member_sql, warehouse

COMPILE_FORMAT = "1.7.8"
CUBE_VERSION = COMPILE_FORMAT
MODEL_FORMAT_VERSION = 1


def digest(value: Any) -> str:
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()


def validate_parquet(data_root: Path, path: Path) -> None:
    if not path.resolve().is_relative_to(data_root.resolve()):
        raise InvalidQueryError("快照路径不在数据根目录中", code=ErrorCode.INVALID_CONFIG)
    if not path.is_file() or path.suffix != ".parquet":
        raise not_found(ErrorCode.VERSION_NOT_FOUND, "快照文件不存在或已过期")


@dataclass(frozen=True)
class Artifact:
    id: str
    semantic_revision: str
    source_id: str
    version_id: str
    definition: dict[str, Any]
    model: dict[str, Any]
    model_key: str | None = None
    snapshot_set_key: str | None = None

    @property
    def compilation_key(self) -> str:
        return self.model_key or self.id

    @property
    def snapshot_set_id(self) -> str:
        return self.snapshot_set_key or digest(self.definition.get("snapshots", {}))


def cube_context(artifact: Artifact, *, groups: list[str] | None = None) -> dict[str, Any]:

    context: dict[str, Any] = {
        "kind": "cube-query",
        "model": artifact.compilation_key,
        "artifact": artifact.id,
    }
    if isinstance(artifact.definition.get("base_model"), str):
        context["pool"] = artifact.definition["base_model"]
    snapshots = artifact.definition.get("snapshots", {})
    bound = {
        cube: binding["snapshot_id"]
        for cube, binding in snapshots.items()
        if isinstance(binding, dict) and isinstance(binding.get("snapshot_id"), str)
    }
    if bound:
        if len(bound) != len(snapshots):
            raise InvalidQueryError("模型快照集合不完整", code=ErrorCode.INVALID_CONFIG)
        context.update(snapshotRequired=True, snapshots=bound)
    if groups is not None:
        context["groups"] = groups
    elif view_access.has_policies(artifact.model):
        context["groups"] = view_access.policy_groups(artifact.model)
    return context


def persist(session: Session, artifact: Artifact) -> None:

    tenant_id = session.info.get("tenant_id", "default")
    with Session(bind=session.get_bind()) as registry:
        snapshots = artifact.definition.get("snapshots", {})
        if snapshots:
            registry.execute(
                insert(CubeSnapshotSet)
                .values(
                    id=artifact.snapshot_set_id,
                    tenant_id=tenant_id,
                    bindings=snapshots,
                )
                .on_conflict_do_nothing(index_elements=["id"])
            )
        registry.execute(
            insert(CubeModelArtifact)
            .values(
                id=artifact.id,
                model_key=artifact.compilation_key,
                snapshot_set_id=artifact.snapshot_set_id if snapshots else None,
                semantic_revision=artifact.semantic_revision,
                source_id=artifact.source_id,
                version_id=artifact.version_id,
                definition=artifact.definition,
                model=artifact.model,
            )
            .on_conflict_do_nothing(index_elements=["id"])
        )
        registry.commit()


_FETCHED: dict[str, Artifact] = {}
_FETCHED_SIZE = 256


def fetch(session: Session, artifact_id: str) -> Artifact:
    cached = _FETCHED.get(artifact_id)
    if cached is not None:
        if session.scalar(select(CubeModelArtifact.id).where(CubeModelArtifact.id == artifact_id)):
            return replace(cached, definition=dict(cached.definition), model=dict(cached.model))
        _FETCHED.pop(artifact_id, None)
    record = session.get(CubeModelArtifact, artifact_id)
    if record is None:
        raise not_found(ErrorCode.INVALID_CONFIG, "语义模型产物不存在")
    artifact = _artifact(record)
    if len(_FETCHED) >= _FETCHED_SIZE:
        _FETCHED.clear()
    _FETCHED[artifact_id] = artifact
    return replace(artifact, definition=dict(artifact.definition), model=dict(artifact.model))


def broken_sql(model: dict[str, Any]) -> str | None:

    sources = (str(cube.get("data_source") or "") for cube in model.get("cubes") or [])
    found = [match.group(1) for name in sources if (match := warehouse.DATASOURCE.fullmatch(name))]
    problems = member_sql.problems(model, found[0] if found else None)
    return member_sql.message(problems) if problems else None


_PLATFORM_KEYS = {"sql", "sqltable", "datasource", "extends", "public", "accesspolicy"}


def _misspelled(model: dict[str, Any]) -> str | None:

    for kind, label in (("cubes", "表"), ("views", "视图")):
        for item in model.get(kind) or []:
            for key in item:
                if not member_sql.is_standard_key(key) and (
                    member_sql.key_name(key) in _PLATFORM_KEYS
                ):
                    return (
                        f"{label} {item.get('name')} 的配置项 {key} 写法不对，"
                        f"请写成 {member_sql.standard_key([key])}，改好重新发布后再查询"
                    )
    return None


_BROKEN: dict[str, str | None] = {}


def require_whole_sql(artifact: Artifact) -> None:

    if artifact.id not in _BROKEN:
        if len(_BROKEN) >= 1024:
            _BROKEN.clear()
        _BROKEN[artifact.id] = _misspelled(artifact.model) or broken_sql(artifact.model)
    problem = _BROKEN[artifact.id]
    if problem:
        raise InvalidQueryError(problem, code=ErrorCode.INVALID_CONFIG)


def fetch_model(session: Session, model_key: str) -> Artifact:
    record = session.scalars(
        select(CubeModelArtifact)
        .where(CubeModelArtifact.model_key == model_key)
        .order_by(CubeModelArtifact.created_at)
        .limit(1)
    ).first()
    if record is None:
        raise not_found(ErrorCode.INVALID_CONFIG, "已编译的语义模型不存在")
    return _artifact(record)


def _artifact(record: CubeModelArtifact) -> Artifact:
    return Artifact(
        record.id,
        record.semantic_revision,
        record.source_id,
        record.version_id,
        dict(record.definition),
        dict(record.model),
        record.model_key,
        record.snapshot_set_id,
    )


def published_contexts(session: Session) -> list[tuple[str, dict[str, Any]]]:

    contexts = []
    table = SemanticModel.__table__
    tenants = session.scalars(
        select(table.c.tenant_id).where(table.c.published_release_id.is_not(None)).distinct()
    ).all()
    for tenant in tenants:
        with Session(bind=session.get_bind()) as scoped:
            scoped.info["tenant_id"] = tenant
            contexts += _published_contexts(scoped)
    return contexts


def _published_contexts(session: Session) -> list[tuple[str, dict[str, Any]]]:
    contexts = []
    models = session.scalars(
        select(SemanticModel).where(SemanticModel.published_release_id.is_not(None))
    )
    for model in models:
        release = session.scalar(
            select(SemanticModelRelease).where(
                SemanticModelRelease.id == model.published_release_id,
                SemanticModelRelease.model_id == model.id,
            )
        )
        if release is None:
            continue
        record = session.scalars(
            select(CubeModelArtifact).where(
                CubeModelArtifact.model_key == release.model_key,
                CubeModelArtifact.snapshot_set_id == model.current_snapshot_set_id,
                CubeModelArtifact.definition["semantic_model"].astext == model.id,
            )
        ).first()
        if record is None:
            continue
        artifact = fetch(session, record.id)
        groups = {
            policy["group"]
            for cube in artifact.model.get("cubes", [])
            for policy in cube.get("access_policy", [])
            if isinstance(policy.get("group"), str)
        } or {None}
        for group in sorted(groups, key=lambda value: value or ""):
            context = cube_context(artifact, groups=[] if group is None else [group])
            context.update(tenant=model.tenant_id, actor="cube-refresh")
            contexts.append((model.id, context))
    return contexts


_JOIN_COLUMN = re.compile(r'\{(\w+)\}\.("?)(\w+)\2')
_SNAPSHOT_TABLE = re.compile(r'FROM\s+"(analytics_\w+)"\."(t_\w+)"')


def join_columns(model: dict[str, Any]) -> set[tuple[str, str, str]]:

    cubes = model.get("cubes") or []
    tables = {
        cube["name"]: (found.group(1), found.group(2))
        for cube in cubes
        if (found := _SNAPSHOT_TABLE.search(str(cube.get("sql") or "")))
    }
    columns = set()
    for cube in cubes:
        for join in cube.get("joins") or []:
            for name, _, column in _JOIN_COLUMN.findall(str(join.get("sql") or "")):
                target = cube["name"] if name == "CUBE" else name
                if target in tables:
                    columns.add((*tables[target], column))
    return columns
