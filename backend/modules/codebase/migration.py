from __future__ import annotations

import hashlib
import io
import json
import re
import time
import uuid
import zipfile
from collections.abc import Collection
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Literal

import structlog
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from contracts.code import CodeLevel, CodePublishBlocker
from contracts.download import DownloadItem
from contracts.errors import (
    AppError,
    ConflictError,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
)
from contracts.factory_migration import (
    FactoryExportItem,
    FactoryExportPlanRequest,
    FactoryExportRequest,
    FactoryExportResource,
    FactoryExportTable,
    FactoryImportConfirm,
    FactoryImportItem,
    FactoryImportMatch,
    FactoryImportOptions,
    FactoryImportPreview,
    FactoryImportResult,
    FactoryImportSeedOut,
    FactoryImportTable,
    FactorySeedRef,
)
from contracts.row_policy import RowPolicyChoice
from core.settings import Settings, get_settings
from db.code_models import CodeChange, CodeDeployment, FactoryImportSeed
from db.models import (
    CollectionJob,
    DataConnection,
    DataVersion,
    ExportJobRecord,
    LandingJob,
    TableAsset,
)
from modules.codebase import deploy, instances, publishing, quota, references, service
from modules.codebase.codecs import (
    MANIFEST_OF,
    PRODUCTION,
    REPORT_KINDS,
    Resource,
    code_ok,
    discover,
    files_of,
    parse_yaml,
)
from modules.codebase.paths import normalize_content, normalize_path
from modules.data_platform import collection_jobs, downloads, job_slots, landing
from modules.data_platform.materialize import internal_asset_id
from modules.data_platform.storage import VersionLayout
from modules.governance import codes, collection_execution, report_library
from modules.governance.audit import record as audit
from modules.governance.authorization import require_resource
from modules.governance.cube_context import job_principal
from modules.governance.tokens import Principal
from modules.repository import engine

logger = structlog.get_logger(__name__)

FORMAT = "shuzi-factory/2"

FORMATS = ("shuzi-factory/1", "shuzi-factory/2")
IMPORT_TITLE = "导入迁移包："
MAX_PACKAGE_BYTES = 256 * 1024 * 1024

_KIND = {"collection": "dataset", "model": "model", "table": "table"}

_LIST_KIND: dict[str, Literal["collection", "model", "table", "report"]] = {
    "dataset": "collection",
    "model": "model",
    "table": "table",
    **dict.fromkeys(REPORT_KINDS, "report"),
}
_PACKAGE_KINDS = ("dataset", "model", "table", *REPORT_KINDS)


def fingerprint(files: dict[str, str]) -> str:

    return hashlib.sha256(
        json.dumps(sorted(files.items()), ensure_ascii=False).encode()
    ).hexdigest()


@dataclass(frozen=True)
class _Data:
    resource: Resource
    table_id: str
    asset: TableAsset
    version: DataVersion

    included: bool = True


@dataclass(frozen=True)
class _Export:
    files: dict[str, str]
    resources: list[Resource]
    data: list[_Data]

    deployment_id: str | None
    commit: str
    deployed_at: str | None


def _materialized(own: dict[str, str]) -> list[str]:

    out = []
    for name, text in sorted(own.items()):
        stem, _, ext = name.rpartition(".")
        if ext != "yaml" or name == MANIFEST_OF["dataset"] or "/" in name:
            continue
        meta = parse_yaml(text) or {}
        if isinstance(meta, dict) and meta.get("storage") == "materialized":
            out.append(stem)
    return out


@dataclass(frozen=True)
class _At:
    row: CodeDeployment | None
    commit: str
    current: bool
    files: dict[str, str]
    found: list[Resource]
    ids: dict[tuple[str, str], str]


def _at(session: Session, principal: Principal, space_id: str, deployment_id: str | None) -> _At:
    space, repo, _level = service._access(session, principal, space_id, "view")
    env = deploy.production_environment(session, repo)
    if env is None or not env.deployed_commit:
        raise ConflictError("这个空间还没有部署过，没有可以导出的线上内容")
    chosen = deployment_id or env.deployment_id
    row = session.get(CodeDeployment, chosen) if chosen else None
    if chosen and (row is None or row.environment_id != env.id or row.status != "succeeded"):
        raise ConflictError("选的版本不是这个空间线上发布成功过的版本，刷新后重新选")
    commit = row.commit_sha if row else env.deployed_commit
    files = deploy._files(service._store(repo), commit)
    found, _issues = discover(files)
    ids = instances.table(session, repo.tenant_id, PRODUCTION, space.id, found, files)
    return _At(row, commit, row is None or row.id == env.deployment_id, files, found, ids)


def _plan(
    session: Session,
    principal: Principal,
    space_id: str,
    items: list[FactoryExportItem],
    deployment_id: str | None = None,
    *,
    include_data: bool = True,
    skip: set[str] | None = None,
) -> _Export:

    at = _at(session, principal, space_id, deployment_id)
    row, commit, current, files, found, ids = (
        at.row,
        at.commit,
        at.current,
        at.files,
        at.found,
        at.ids,
    )
    by_id: dict[tuple[str, str], Resource] = {
        (r.kind, ids[(r.kind, r.code)]): r for r in found if r.kind in _LIST_KIND
    }
    picked: dict[tuple[str, str], tuple[Resource, str]] = {}
    for item in items:
        if item.kind == "report":
            hit = next((key for key in by_id if key[0] in REPORT_KINDS and key[1] == item.id), None)
            if hit is None:
                raise ConflictError(f"{item.id} 不在线上：还没发布过，发布之后才能导出")
            require_resource(session, principal, "report", item.id, "export")
            picked.setdefault((hit[0], by_id[hit].code), (by_id[hit], item.id))
            continue
        kind, target = _KIND[item.kind], item.id
        if item.kind == "table":
            asset = session.get(TableAsset, item.id)
            if asset is not None and asset.origin == "dataset_internal":
                kind, target = "dataset", asset.owner_dataset_id or ""
        resource = by_id.get((kind, target))
        if resource is None:
            raise ConflictError(f"{item.id} 不在线上：还没发布过，发布之后才能导出")
        require_resource(session, principal, _LIST_KIND[kind], target, "export")
        picked.setdefault((resource.kind, resource.code), (resource, target))

    index = references.Index(found, files)

    def bring(sources: Collection[str], wanted: Collection[str]) -> None:

        while True:
            added = False
            for ref in [ref for ref in picked if ref[0] in sources]:
                for used in sorted(index.edges.get(ref, set())):
                    if used in picked or used[0] not in wanted or used not in index.by_ref:
                        continue
                    require_resource(session, principal, _LIST_KIND[used[0]], ids[used], "export")
                    picked[used] = (index.by_ref[used], ids[used])
                    added = True
            if not added:
                return

    bring(REPORT_KINDS, (*REPORT_KINDS, "model"))
    bring(("model",), ("dataset", "table"))
    data: list[_Data] = []
    for resource, instance in picked.values():
        if resource.kind == "table":
            tables = [("", instance)]
        elif resource.kind == "dataset":
            own = files_of(resource, files)
            tables = [(t, internal_asset_id(instance, t)) for t in _materialized(own)]
        else:
            continue
        for table_id, asset_id in tables:
            included = include_data and f"{resource.kind}:{resource.code}:{table_id}" not in (
                skip or set()
            )
            asset = session.get(TableAsset, asset_id)
            if current or resource.kind != "dataset" or row is None:
                version = session.scalar(
                    select(DataVersion).where(
                        DataVersion.source_id == asset_id,
                        DataVersion.is_current.is_(True),
                        DataVersion.status == "ready",
                    )
                )
            else:
                try:
                    pinned = deploy._pinned_version(session, row, instance, table_id)
                except deploy.DeploymentFailedError:
                    pinned = None
                version = session.scalar(
                    select(DataVersion).where(
                        DataVersion.source_id == asset_id,
                        DataVersion.version_id == pinned,
                        DataVersion.status == "ready",
                    )
                )
                if version is None and included:
                    raise ConflictError(
                        f"选的这一版里 {resource.code}.{table_id} 的数据已经清理了，"
                        "请选更新一些的版本"
                    )
            if asset is None or version is None:
                continue
            data.append(_Data(resource, table_id, asset, version, included))
    return _Export(
        files,
        [r for r, _ in picked.values()],
        data,
        row.id if row else None,
        commit,
        row.finished_at.isoformat() if row and row.finished_at else None,
    )


def export_resources(
    session: Session, principal: Principal, space_id: str, deployment_id: str | None
) -> list[FactoryExportResource]:

    at = _at(session, principal, space_id, deployment_id)
    out = []
    for resource in at.found:
        kind = _LIST_KIND.get(resource.kind)
        if kind is None:
            continue
        instance = at.ids[(resource.kind, resource.code)]
        try:
            require_resource(session, principal, kind, instance, "export")
        except AppError:
            continue
        out.append(
            FactoryExportResource(
                kind=kind,
                id=instance,
                code=resource.code,
                name=_name(resource, files_of(resource, at.files)),
                directory=resource.directory,
                report_kind=resource.kind if kind == "report" else "",
            )
        )
    return out


def export_tables(
    session: Session, principal: Principal, space_id: str, body: FactoryExportPlanRequest
) -> list[FactoryExportTable]:

    plan = _plan(session, principal, space_id, body.items, body.deployment_id)
    out = []
    for item in plan.data:
        own = files_of(item.resource, plan.files)
        meta = parse_yaml(own.get(f"{item.table_id}.yaml", "")) if item.table_id else None
        out.append(
            FactoryExportTable(
                kind="table" if item.resource.kind == "table" else "dataset",
                code=item.resource.code,
                name=_name(item.resource, own),
                table_id=item.table_id,
                table_name=str(meta.get("name") or "") if isinstance(meta, dict) else "",
                rows=int((item.version.row_counts or {}).get(item.asset.table_name) or 0),
            )
        )
    return out


def submit_export(
    session: Session, principal: Principal, space_id: str, body: FactoryExportRequest
) -> DownloadItem:

    plan = _plan(
        session,
        principal,
        space_id,
        body.items,
        body.deployment_id,
        include_data=body.include_data,
        skip=set(body.skip_tables),
    )
    title = body.title.strip()
    if not title.lower().endswith(".zip"):
        title += ".zip"
    row = downloads.submit(
        session,
        owner=downloads.Owner(
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            auth_version=principal.auth_version,
        ),
        kind="factory_package",
        title=title,
        fmt="zip",
        request={
            "space_id": space_id,
            "items": [i.model_dump() for i in body.items],
            "deployment_id": plan.deployment_id,
            "include_data": body.include_data,
            "skip_tables": body.skip_tables,
        },
    )
    audit(
        session,
        actor=principal,
        action="code.factory_export",
        resource=space_id,
        detail={"items": [i.model_dump() for i in body.items]},
    )
    session.flush()
    return downloads.to_item(row, get_settings().export_ttl_hours)


def _name(resource: Resource, own: dict[str, str]) -> str:
    meta = parse_yaml(own.get(MANIFEST_OF[resource.kind], "")) or {}
    name = meta.get("name") if isinstance(meta, dict) else None
    return name if isinstance(name, str) and name else resource.code


def build_package(session: Session, record: ExportJobRecord, settings: Settings) -> bytes:

    principal = job_principal(session, record)
    session.info["tenant_id"] = record.tenant_id
    request = record.request or {}
    items = [FactoryExportItem.model_validate(i) for i in request.get("items") or []]
    plan = _plan(
        session,
        principal,
        str(request.get("space_id") or ""),
        items,
        request.get("deployment_id"),
        include_data=request.get("include_data", True),
        skip=set(request.get("skip_tables") or []),
    )
    resources = []
    for resource in plan.resources:
        own = files_of(resource, plan.files)
        resources.append(
            {
                "kind": resource.kind,
                "code": resource.code,
                "name": _name(resource, own),
                "directory": resource.directory,
                "files": own,
                "fingerprint": fingerprint(own),
            }
        )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        tables = []
        for n, item in enumerate(plan.data):
            entry: dict[str, Any] = {
                "kind": item.resource.kind,
                "code": item.resource.code,
                "table_id": item.table_id,
                "rows": int((item.version.row_counts or {}).get(item.asset.table_name) or 0),
                "columns": list(item.asset.columns or []),
                "included": item.included,
            }
            if item.included:
                entry["file"] = name = f"data/{n}.parquet"
                path = VersionLayout(settings.data_root, item.asset.id, item.version.version_id)

                archive.write(path.table_path(item.asset.table_name), name, zipfile.ZIP_STORED)
            tables.append(entry)
        manifest = {
            "format": FORMAT,
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "space_id": request.get("space_id"),
            "deployment_id": plan.deployment_id,
            "commit": plan.commit,
            "deployed_at": plan.deployed_at,
            "resources": resources,
            "tables": tables,
        }
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    return buffer.getvalue()


class _PackageResource(BaseModel):
    model_config = ConfigDict(extra="ignore")

    kind: Literal[
        "dataset", "model", "table", "chart", "dashboard", "dataapp", "graphic", "perspective"
    ]
    code: str
    name: str = ""
    directory: str
    files: dict[str, str] = Field(min_length=1)


class _PackageTable(BaseModel):
    model_config = ConfigDict(extra="ignore")

    kind: Literal["dataset", "table"]
    code: str
    table_id: str = ""
    rows: int = 0
    columns: list[dict[str, Any]] = Field(default_factory=list)

    included: bool = True
    file: str = ""


class _Package(BaseModel):
    model_config = ConfigDict(extra="ignore")

    format: str
    resources: list[_PackageResource] = Field(min_length=1)
    tables: list[_PackageTable] = Field(default_factory=list)


def _read(data: bytes) -> tuple[_Package, zipfile.ZipFile]:
    if len(data) > MAX_PACKAGE_BYTES:
        raise InvalidRequestError(
            f"迁移包超过 {MAX_PACKAGE_BYTES // 1024 // 1024}MB：请分几次导出、导入"
        )
    bad = "不是数据工厂导出的迁移包（缺 manifest.json 或内容不对）"
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))

        if sum(i.file_size for i in archive.infolist()) > 2 * MAX_PACKAGE_BYTES:
            raise InvalidRequestError(
                f"迁移包解压后超过 {2 * MAX_PACKAGE_BYTES // 1024 // 1024}MB：请分几次导出、导入"
            )
        raw = json.loads(archive.read("manifest.json"))
    except (zipfile.BadZipFile, KeyError, ValueError):
        raise InvalidRequestError(bad) from None
    if not isinstance(raw, dict) or raw.get("format") not in FORMATS:
        raise InvalidRequestError(f"{bad}：只认 {'、'.join(FORMATS)}")
    try:
        package = _Package.model_validate(raw)
    except ValidationError:
        raise InvalidRequestError(bad) from None
    names = set(archive.namelist())
    keys = set()
    for item in package.resources:
        directory = normalize_path(item.directory)

        if not code_ok(item.kind, item.code) or directory.rpartition("/")[2] != item.code:
            raise InvalidRequestError(f"迁移包里的 {item.kind} {item.code} 编码或目录不对")
        paths = [normalize_path(f"{directory}/{name}") for name in item.files]
        found, _issues = discover(paths)
        if [(r.kind, r.code) for r in found] != [(item.kind, item.code)]:
            raise InvalidRequestError(f"迁移包里的 {item.kind} {item.code} 文件不完整")
        keys.add((item.kind, item.code))
    for table in package.tables:
        if (table.kind, table.code) not in keys or (table.included and table.file not in names):
            raise InvalidRequestError(f"迁移包里 {table.code} 的数据对不上它的定义")
        if (table.kind == "dataset") != bool(table.table_id):
            raise InvalidRequestError(f"迁移包里 {table.code} 的数据对不上它的定义")
    return package, archive


def _selected(package: _Package, select: list[str] | None) -> _Package:

    if select is None:
        _no_graphic(package.resources)
        return package
    keys = set(select)
    resources = [i for i in package.resources if f"{i.kind}:{i.code}" in keys]
    if not resources:
        raise InvalidRequestError("没有勾选要导入的内容")
    _no_graphic(resources)
    kept = {(i.kind, i.code) for i in resources}
    tables = [t for t in package.tables if (t.kind, t.code) in kept]
    return package.model_copy(update={"resources": resources, "tables": tables})


def _no_graphic(resources: list[_PackageResource]) -> None:

    if any(i.kind == "graphic" for i in resources):
        raise InvalidRequestError(report_library.GRAPHIC_RETIRED)


_RANDOM_CODE = re.compile(r"^(?P<prefix>[A-Za-z][A-Za-z0-9]*)_[0-9a-f]{32}$")


@dataclass(frozen=True)
class _CodePlan:
    mapping: dict[tuple[str, str], str]

    matches: dict[tuple[str, str], FactoryImportMatch]
    choices: dict[tuple[str, str], Literal["replace", "new"]]


def _space_names(session: Session, repo: Any) -> dict[tuple[str, str], str]:

    store = service._store(repo)
    files = engine.files_at(store, service._ref(session, repo, service.MAIN).commit_sha)
    out: dict[tuple[str, str], str] = {}
    for resource in discover(files)[0]:
        if resource.kind not in _PACKAGE_KINDS:
            continue
        manifest = MANIFEST_OF[resource.kind]
        blob = files_of(resource, files).get(manifest)
        own = {manifest: engine.get_blob(store, blob).decode()} if blob else {}
        out[(resource.kind, resource.code)] = _name(resource, own)
    return out


def _fresh_code(code: str, unavailable: Any) -> str:

    if generated := codes.another(code, unavailable):
        return generated
    random_code = _RANDOM_CODE.match(code)
    if random_code:
        while True:
            candidate = f"{random_code['prefix']}_{uuid.uuid4().hex}"
            if not unavailable(candidate):
                return candidate
    n = 2
    while unavailable(f"{code}_{n}"):
        n += 1
    return f"{code}_{n}"


def _plan_codes(
    session: Session,
    repo: Any,
    package: _Package,
    resolutions: dict[str, Literal["replace", "new"]],
) -> _CodePlan:
    names = _space_names(session, repo)
    in_space = {code for _kind, code in names}
    by_name: dict[tuple[str, str], str] = {}
    for (kind, code), name in sorted(names.items()):
        by_name.setdefault((kind, name), code)
    planned: set[str] = set()
    claimed: set[tuple[str, str]] = set()
    mapping: dict[tuple[str, str], str] = {}
    matches: dict[tuple[str, str], FactoryImportMatch] = {}
    choices: dict[tuple[str, str], Literal["replace", "new"]] = {}

    def unavailable(kind: str) -> Any:

        return lambda code: code in in_space or code in planned

    for item in package.resources:
        key = (item.kind, item.code)
        target: str | None = None
        if key in names:
            target = item.code
        elif item.name and (item.kind, item.name) in by_name:
            target = by_name[(item.kind, item.name)]
        if target is not None and (item.kind, target) in claimed:
            target = None
        if target is not None:
            matches[key] = FactoryImportMatch(code=target, name=names[(item.kind, target)])

            default: Literal["replace", "new"] = "replace" if target == item.code else "new"
            choice = resolutions.get(f"{item.kind}:{item.code}", default)
            choices[key] = choice
            if choice == "replace":
                claimed.add((item.kind, target))
                if target != item.code:
                    mapping[key] = target
                planned.add(target)
                continue

        if unavailable(item.kind)(item.code):
            mapping[key] = _fresh_code(item.code, unavailable(item.kind))
        planned.add(mapping.get(key, item.code))
    return _CodePlan(mapping=mapping, matches=matches, choices=choices)


def _remap(package: _Package, mapping: dict[tuple[str, str], str]) -> _Package:

    if not mapping:
        return package
    files = {
        normalize_path(f"{item.directory}/{name}"): text
        for item in package.resources
        for name, text in item.files.items()
    }
    found: dict[tuple[str, str], Resource] = {(r.kind, r.code): r for r in discover(files)[0]}
    after = dict(files)
    moved: dict[tuple[str, str], str] = {}
    for (kind, code), new in mapping.items():
        resource = found[(kind, code)]
        parent = resource.directory.rpartition("/")[0]
        directory = f"{parent}/{new}" if parent else new
        moved[(kind, code)] = directory
        for rel, text in files_of(resource, files).items():
            after[f"{directory}/{rel}"] = text

    for (kind, code), new in mapping.items():
        current = discover(after)[0]
        index = references.Index(current, after)
        old_dirs = {found[k].directory for k in mapping}
        for resource in current:
            if resource.directory in old_dirs:
                continue
            for rel, text in references.rewrite(index, resource, (kind, code), new).items():
                after[resource.file(rel)] = text
    for key in mapping:
        for rel in files_of(found[key], files):
            del after[found[key].file(rel)]
    landed: dict[tuple[str, str], Resource] = {(r.kind, r.code): r for r in discover(after)[0]}
    resources = []
    for item in package.resources:
        key = (item.kind, item.code)
        code = mapping.get(key, item.code)
        resource = landed[(item.kind, code)]
        resources.append(
            item.model_copy(
                update={
                    "code": code,
                    "directory": resource.directory,
                    "files": files_of(resource, after),
                }
            )
        )
    tables = [
        table.model_copy(update={"code": mapping.get((table.kind, table.code), table.code)})
        for table in package.tables
    ]
    return package.model_copy(update={"resources": resources, "tables": tables})


def _write(
    session: Session,
    principal: Principal,
    repo: Any,
    change: Any,
    package: _Package,
    keep_directories: bool,
) -> dict[tuple[str, str], Literal["new", "replace", "same"]]:

    store = service._store(repo)
    committed = engine.files_at(store, service._ref(session, repo, change.branch).commit_sha)
    before = service._overlay(committed, service._work(session, change))
    existing: dict[tuple[str, str], Resource] = {(r.kind, r.code): r for r in discover(before)[0]}
    after = dict(before)
    directories: dict[tuple[str, str], str] = {}
    for item in package.resources:
        old = existing.get((item.kind, item.code))
        directory = (
            old.directory
            if old
            else normalize_path(item.directory if keep_directories else item.code)
        )
        directories[(item.kind, item.code)] = directory
        for path in [p for p in after if p.startswith(directory + "/")]:
            del after[path]
        for name, text in item.files.items():
            content = normalize_content(text)
            service._check_secrets(content.decode())
            after[normalize_path(f"{directory}/{name}")] = engine.put_blob(store, content)
    landed: dict[tuple[str, str], str] = {(r.kind, r.code): r.directory for r in discover(after)[0]}
    for key, directory in directories.items():
        if landed.get(key) != directory:
            raise InvalidRequestError(
                f"{key[1]} 放不进 {directory}：和仓库里已有的目录冲突，先在代码页挪开再导入"
            )
    quota.check_growth(session, repo, store, before, after)
    for path in sorted(set(before) | set(after)):
        blob = after.get(path)
        if before.get(path) == blob:
            continue
        if blob == committed.get(path):
            service._drop_work(session, change, path)
        else:
            service._upsert_work(session, change, path, blob, principal)
        service._resolved(change, path)
    service._contributed(change, principal)
    change.updated_at = service._now()

    def under(files: dict[str, str], directory: str) -> dict[str, str]:
        return {path: blob for path, blob in files.items() if path.startswith(directory + "/")}

    return {
        key: "new"
        if key not in existing
        else "same"
        if under(before, directory) == under(after, directory)
        else "replace"
        for key, directory in directories.items()
    }


def _store_seeds(
    session: Session,
    principal: Principal,
    repo: Any,
    package: _Package,
    archive: zipfile.ZipFile,
    import_id: str,
) -> None:

    prints = {(i.kind, i.code): fingerprint(i.files) for i in package.resources}
    for table in [t for t in package.tables if t.included]:
        session.add(
            FactoryImportSeed(
                repo_id=repo.id,
                kind=table.kind,
                code=table.code,
                table_id=table.table_id,
                tenant_id=repo.tenant_id,
                fingerprint=prints[(table.kind, table.code)],
                columns=table.columns,
                rows=table.rows,
                file=archive.read(table.file),
                created_by=principal.actor_id,
                import_id=import_id,
                staged=True,
            )
        )


def _unrestricted(
    session: Session, principal: Principal, repo: Any, resources: list[_PackageResource]
) -> list[str]:

    env = deploy.ensure_environment(session, repo)
    chosen = dict(env.row_policies)
    picked = [i for i in resources if i.kind == "model" and i.code not in chosen]
    if not picked:
        return []
    free = RowPolicyChoice(unrestricted=True).model_dump(mode="json")
    env.row_policies = chosen | {i.code: free for i in picked}
    env.revision += 1
    env.updated_at = datetime.now(timezone.utc)
    audit(
        session,
        actor=principal,
        action="code.environment.update",
        resource=env.id,
        detail={
            "before": {"row_policies": chosen},
            "after": {"row_policies": env.row_policies},
            "reason": "factory_import",
        },
    )
    return [
        f"模型「{i.name or i.code}」先按不受限上线：看得到这个模型的人能看到全部数据。"
        "要按人限制，请有「设置模型的数据权限」权限的人在「代码仓库（高级）」的「部署」里，"
        "用环境头部的「模型的数据权限」改它的行权限"
        for i in picked
    ]


def _table_name(files: dict[str, str], table_id: str) -> str:

    meta = parse_yaml(files.get(f"{table_id}.yaml", "") or "") if table_id else None
    return str(meta.get("name") or "") if isinstance(meta, dict) else ""


def _display_names(
    session: Session, repo: Any, import_id: str | None
) -> dict[tuple[str, str], tuple[str, dict[str, str]]]:

    store = service._store(repo)
    files = engine.files_at(store, service._ref(session, repo, service.MAIN).commit_sha)
    change = session.get(CodeChange, import_id) if import_id else None
    if change is not None:
        head = service._ref(session, repo, change.branch)
        if head is not None:
            files = service._overlay(
                engine.files_at(store, head.commit_sha), service._work(session, change)
            )
    out: dict[tuple[str, str], tuple[str, dict[str, str]]] = {}
    for resource in discover(files)[0]:
        if resource.kind not in ("dataset", "table"):
            continue
        own = {
            rel: engine.get_blob(store, blob).decode()
            for rel, blob in files_of(resource, files).items()
            if "/" not in rel and rel.endswith(".yaml")
        }
        tables = {rel[:-5]: _table_name(own, rel[:-5]) for rel in own}
        out[(resource.kind, resource.code)] = (_name(resource, own), tables)
    return out


def _items(
    package: _Package,
    actions: dict[tuple[str, str], Literal["new", "replace", "same"]],
    plan: _CodePlan | None = None,
    sources: dict[tuple[str, str], str] | None = None,
) -> list[FactoryImportItem]:

    out = []
    for item in package.resources:
        source = (sources or {}).get((item.kind, item.code), item.code)
        origin = (item.kind, source)
        action = actions[(item.kind, item.code)]
        carried = {
            t.table_id: t for t in package.tables if (t.kind, t.code) == (item.kind, item.code)
        }
        ids = (
            [""]
            if item.kind == "table"
            else _materialized(item.files)
            if item.kind == "dataset"
            else []
        )
        tables = []
        for table_id in ids:
            table = carried.get(table_id)
            if table is not None and table.included:
                tables.append(
                    FactoryImportTable(
                        table_id=table_id,
                        name=_table_name(item.files, table_id),
                        rows=table.rows,
                        data="imported",
                    )
                )
            else:
                data: Literal["kept", "source"] = "kept" if action == "same" else "source"
                tables.append(
                    FactoryImportTable(
                        table_id=table_id, name=_table_name(item.files, table_id), data=data
                    )
                )
        out.append(
            FactoryImportItem(
                kind=item.kind,
                code=item.code,
                name=item.name or item.code,
                action=action,
                tables=tables,
                source_code=source,
                match=plan.matches.get(origin) if plan else None,
                choice=plan.choices.get(origin) if plan else None,
            )
        )
    return out


def stage_import(
    session: Session,
    principal: Principal,
    space_id: str,
    data: bytes,
    options: FactoryImportOptions,
) -> FactoryImportPreview:

    clock = time.monotonic()
    steps: dict[str, float] = {}

    def lap(name: str) -> None:
        nonlocal clock
        now = time.monotonic()
        steps[name] = round(now - clock, 3)
        clock = now

    package, archive = _read(data)
    package = _selected(package, options.select)
    space, repo, _level = service._access(session, principal, space_id, "edit", write=True)

    for old in session.scalars(
        select(CodeChange).where(
            CodeChange.repo_id == repo.id,
            CodeChange.created_by == principal.actor_id,
            CodeChange.status == "open",
            CodeChange.title.startswith(IMPORT_TITLE),
        )
    ).all():
        _cancel(session, principal, space_id, repo, old)

    plan = _plan_codes(session, repo, package, options.resolutions)
    sources: dict[tuple[str, str], str] = {
        (i.kind, plan.mapping.get((i.kind, i.code), i.code)): i.code for i in package.resources
    }
    package = _remap(package, plan.mapping)
    title = (IMPORT_TITLE + "、".join(i.name or i.code for i in package.resources))[:200]
    change = service._new_change(session, principal, space, repo, title)
    lap("read")
    actions = _write(session, principal, repo, change, package, options.keep_directories)
    lap("write")
    _store_seeds(session, principal, repo, package, archive, change.id)
    session.flush()
    lap("seeds")
    data_only = all(a == "same" for a in actions.values()) and any(
        t.included for t in package.tables
    )
    blockers: list[CodePublishBlocker] = []
    approval: Literal["none", "self", "needed"] = "none"
    if not data_only:
        checked = publishing.preflight(session, principal, space_id, change.id)
        blockers, approval = list(checked.blockers), checked.approval
    lap("preflight")
    audit(
        session,
        actor=principal,
        action="code.factory_import",
        resource=repo.id,
        detail={
            "resources": [f"{i.kind}:{i.code}" for i in package.resources],
            "tables": sum(t.included for t in package.tables),
            "state": "staged",
            "change": change.id,
        },
    )
    warnings = _warnings(session, repo, package)
    lap("warnings")
    logger.info(
        "factory_import_staged",
        space_id=space_id,
        bytes=len(data),
        resources=len(package.resources),
        tables=sum(t.included for t in package.tables),
        seconds=steps,
    )
    return FactoryImportPreview(
        change_id=change.id,
        items=_items(package, actions, plan, sources),
        blockers=blockers,
        warnings=warnings,
        approval=approval,
        data_only=data_only,
    )


def _staged(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> tuple[Any, Any, CodeLevel, Any]:

    space, repo, level = service._access(session, principal, space_id, "edit", write=True)
    change = service._change(session, repo, change_id, lock=True)
    if (
        change.status != "open"
        or change.created_by != principal.actor_id
        or not change.title.startswith(IMPORT_TITLE)
    ):
        raise ConflictError("这次导入已经确认过、取消了，或被你之后的一次预检取代了")
    return space, repo, level, change


def _stash_import(
    session: Session, principal: Principal, space_id: str, change_id: str, kind: str, code: str
) -> None:

    from contracts.code import CodeStashSave
    from modules.codebase import resources as resources_mod
    from modules.codebase import stash

    imported = resources_mod.get_resource(session, principal, space_id, change_id, kind, code)
    if imported.definition is None:
        raise InvalidRequestError(f"{code} 解码不过，不能放进编辑暂存")
    try:
        base = resources_mod.get_resource(session, principal, space_id, None, kind, code).files
    except NotFoundError:
        base = {}
    current = stash.get(session, principal, space_id, kind, code)
    stash.save(
        session,
        principal,
        space_id,
        kind,
        code,
        CodeStashSave(
            definition=imported.definition,
            base=base,
            expected_revision=current.revision if current else None,
        ),
    )


def _touched(session: Session, repo: Any, change: Any) -> list[_PackageResource]:

    store = service._store(repo)
    head = service._ref(session, repo, change.branch).commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    files = service._overlay(engine.files_at(store, head), service._work(session, change))
    changed = [path for path, _kind in engine.diff(service._base_files(store, head, main), files)]
    found, _issues = discover(files)
    out = []
    for resource in found:
        if resource.kind not in _LIST_KIND or not any(
            path.startswith(resource.directory + "/") for path in changed
        ):
            continue
        own = {
            name: engine.get_blob(store, blob).decode()
            for name, blob in files_of(resource, files).items()
        }
        out.append(
            _PackageResource(
                kind=resource.kind,
                code=resource.code,
                name=_name(resource, own),
                directory=resource.directory,
                files=own,
            )
        )
    return out


def confirm_import(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    body: FactoryImportConfirm,
) -> FactoryImportResult:

    with job_slots.as_one(session):
        return _confirm_import(session, principal, space_id, change_id, body)


def _confirm_import(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    body: FactoryImportConfirm,
) -> FactoryImportResult:

    space, repo, level, change = _staged(session, principal, space_id, change_id)
    rows = list(
        session.scalars(
            select(FactoryImportSeed).where(
                FactoryImportSeed.repo_id == repo.id,
                FactoryImportSeed.import_id == change.id,
                FactoryImportSeed.staged.is_(True),
            )
        )
    )
    groups: dict[tuple[str, str], list[FactoryImportSeed]] = {}
    for seed in rows:
        groups.setdefault((seed.kind, seed.code), []).append(seed)
    older = _older(session, repo, change.id, set(groups))
    notes: list[str] = []
    deployment_id = None
    target = change.id
    state: Literal["published", "awaiting_approval", "draft", "building"]
    resources = _touched(session, repo, change)
    if not resources:
        if not groups:
            raise ConflictError("这次导入的定义和线上一样，也没带数据：没有要导入的")
        _drop(session, older)
        for group in groups.values():
            _use(session, principal, repo, group, exclude=change.id)
        service.set_closed(session, principal, space_id, change.id, True)
        state = "building"
    elif body.mode == "draft":
        stashable = (
            {"model", "dataset"}
            if service.apply_blocked_reason(session, repo) is None
            or service.review_required(session, repo)
            else set()
        )
        stashed = [r for r in resources if r.kind in stashable]
        for item in stashed:
            _stash_import(session, principal, space_id, change.id, item.kind, item.code)
        if stashed:
            notes.append(
                "模型 / 数据集放进了你的编辑暂存："
                + "、".join(r.name or r.code for r in stashed)
                + "。打开编辑页就是导入的内容，确认后点应用"
            )
        rest = [r for r in resources if r.kind not in stashable]
        service.set_closed(session, principal, space_id, change.id, True)
        target = change.id
        if rest:
            draft = publishing.ensure_draft(session, principal, space_id)
            mine = service._change(session, repo, draft.id, lock=True)
            _write(
                session,
                principal,
                repo,
                mine,
                _Package(format=FORMAT, resources=rest),
                keep_directories=True,
            )
            target = draft.id
        _drop(session, older)
        state = "draft"
    else:
        if (
            body.ignore_row_policy
            and any(r.kind == "model" for r in resources)
            and not deploy.can_bind_row_policies(session, principal, space, level)
        ):
            raise ForbiddenError(
                "先不设行权限要「设置模型的数据权限」权限：请空间所有者在角色里给你加上这一项，"
                "或请仓库管理员来确认"
            )

        savepoint = session.begin_nested()
        try:
            if body.ignore_row_policy:
                notes = _unrestricted(session, principal, repo, resources)
            outcome = publishing.publish(
                session, principal, space_id, change.id, change.title, ask_admin=True
            )
            blockers = outcome.blockers
        except ConflictError as error:
            blockers = [CodePublishBlocker(kind="error", message=error.message)]
        if blockers:
            savepoint.rollback()
            return FactoryImportResult(state="blocked", change_id=change_id, blockers=blockers)
        savepoint.commit()
        assert outcome.state != "blocked"
        _drop(session, older)
        state = outcome.state
        deployment_id = outcome.deployment_id if state == "published" else None
        if state == "awaiting_approval":
            notes.insert(
                0, publishing.waiting_reason(repo, level, principal, change, outcome.needs_admin)
            )
        live = _live_prints(session, repo)
        for key, group in groups.items():
            if any(s.fingerprint != live.get(key) for s in group):
                continue
            try:
                _require_use(session, principal, repo, key[0])
            except ForbiddenError as error:
                notes.append(f"{key[1]} 只更新了数据，还没用上：{error.message}")
                continue
            for seed in group:
                seed.staged = False
            _use(session, principal, repo, group)
    for seed in rows:
        seed.staged = False
    audit(
        session,
        actor=principal,
        action="code.factory_import",
        resource=repo.id,
        detail={
            "mode": body.mode,
            "state": state,
            "change": change.id,
            "ignore_row_policy": body.ignore_row_policy,
        },
    )
    session.flush()
    return FactoryImportResult(
        state=state, change_id=target, deployment_id=deployment_id, warnings=notes
    )


def cancel_import(session: Session, principal: Principal, space_id: str, change_id: str) -> None:

    _space, repo, _level, change = _staged(session, principal, space_id, change_id)
    _cancel(session, principal, space_id, repo, change)


def _cancel(session: Session, principal: Principal, space_id: str, repo: Any, change: Any) -> None:
    service.set_closed(session, principal, space_id, change.id, True)
    session.execute(
        delete(FactoryImportSeed).where(
            FactoryImportSeed.repo_id == repo.id,
            FactoryImportSeed.import_id == change.id,
            FactoryImportSeed.staged.is_(True),
        )
    )
    audit(
        session,
        actor=principal,
        action="code.factory_import.cancel",
        resource=repo.id,
        detail={"change": change.id},
    )


def _warnings(session: Session, repo: Any, package: _Package) -> list[str]:

    env = deploy.production_environment(session, repo)
    to_id, _name = instances.connections(
        session, repo.tenant_id, repo.space_id, dict(env.connections) if env is not None else {}
    )
    out = []
    for item in package.resources:
        name = item.name or item.code
        if item.kind != "dataset":
            continue
        seeded = {t.table_id for t in package.tables if (t.kind, t.code) == (item.kind, item.code)}
        missing: dict[str, list[str]] = {}
        for file, text in item.files.items():
            stem, _, ext = file.rpartition(".")
            meta = parse_yaml(text) if ext == "yaml" and "/" not in file else None
            connection = meta.get("connection") if isinstance(meta, dict) else None
            if not isinstance(connection, str) or not connection:
                continue
            if session.get(DataConnection, to_id(connection)) is None:
                missing.setdefault(connection, []).append(stem)
        for connection, tables in missing.items():
            if all(t in seeded for t in tables):
                out.append(
                    f"数据集「{name}」用的连接 {connection} 在这个环境里没有：发布时用导入的数据，"
                    f"不受影响；以后要刷新，请仓库管理员先在环境设置里把 {connection} 对应到"
                    "本环境的连接"
                )
            else:
                out.append(
                    f"数据集「{name}」的表 {'、'.join(t for t in tables if t not in seeded)} 用的"
                    f"连接 {connection} 在这个环境里没有、包里也没带它的数据：发布会失败，"
                    f"请仓库管理员先在环境设置里把 {connection} 对应到本环境的连接"
                )
    return out


MISMATCH = "定义和导出时不一样了，这份数据用不上：请重新导出、导入"

NOT_LIVE = "定义还没上线：发布后用上"
_ACTIVE = ("queued", "running")


def _live_prints(session: Session, repo: Any) -> dict[tuple[str, str], str]:

    env = deploy.production_environment(session, repo)
    if env is None or not env.deployed_commit:
        return {}
    files = deploy._files(service._store(repo), env.deployed_commit)
    found, _issues = discover(files)
    return {
        (r.kind, r.code): fingerprint(files_of(r, files))
        for r in found
        if r.kind in ("dataset", "table")
    }


def _job(session: Session, job_id: str) -> CollectionJob | LandingJob | None:
    return session.get(CollectionJob, job_id) or session.get(LandingJob, job_id)


def _out(
    session: Session,
    seed: FactoryImportSeed,
    prints: dict[tuple[str, str], str],
    pending: set[tuple[str, str, str]] | None = None,
    names: dict[tuple[str, str], tuple[str, dict[str, str]]] | None = None,
) -> FactoryImportSeedOut:
    status: Literal["staged", "running", "waiting", "used"] = "waiting"
    note = "还没用上"
    job = _job(session, seed.job_id) if seed.job_id else None
    if seed.staged:
        status, note = "staged", "预检过、还没确认导入"
    elif seed.used_at is not None:
        status, note = "used", ""
    elif job is not None and job.status in _ACTIVE:
        status, note = "running", ""
    elif job is not None and job.status == "failed":
        note = f"上次构建没成功：{job.error or '原因不明'}"
    elif prints.get((seed.kind, seed.code)) != seed.fingerprint:
        note = (
            NOT_LIVE if (seed.kind, seed.code, seed.fingerprint) in (pending or set()) else MISMATCH
        )
    applicable = status == "waiting" and note not in (NOT_LIVE, MISMATCH)
    name, tables = (names or {}).get((seed.kind, seed.code), ("", {}))
    return FactoryImportSeedOut(
        kind="table" if seed.kind == "table" else "dataset",
        code=seed.code,
        table_id=seed.table_id,
        name=name,
        table_name=tables.get(seed.table_id, ""),
        rows=seed.rows,
        import_id=seed.import_id,
        created_at=seed.created_at,
        status=status,
        version=seed.used_version,
        note=note,
        applicable=applicable,
    )


def seeds(
    session: Session, principal: Principal, space_id: str, import_id: str | None
) -> list[FactoryImportSeedOut]:

    _space, repo, level = service._peek(session, principal, space_id)
    if repo is None or level == "none":
        return []

    query = select(FactoryImportSeed).where(
        FactoryImportSeed.repo_id == repo.id, FactoryImportSeed.copy_from.is_(None)
    )
    query = (
        query.where(FactoryImportSeed.import_id == import_id)
        if import_id
        else query.where(FactoryImportSeed.used_at.is_(None))
    )
    rows = session.scalars(
        query.order_by(FactoryImportSeed.kind, FactoryImportSeed.code, FactoryImportSeed.table_id)
    ).all()
    prints = _live_prints(session, repo) if rows else {}
    waiting = {
        (s.kind, s.code)
        for s in rows
        if not s.staged and s.used_at is None and prints.get((s.kind, s.code)) != s.fingerprint
    }
    pending = _pending_prints(session, repo, waiting) if waiting else set()
    names = _display_names(session, repo, import_id) if rows else {}
    return [_out(session, seed, prints, pending, names) for seed in rows]


def _pending_prints(
    session: Session, repo: Any, keys: set[tuple[str, str]], exclude: str | None = None
) -> set[tuple[str, str, str]]:

    store = service._store(repo)
    main = service._ref(session, repo, service.MAIN).commit_sha

    trees: list[tuple[engine.Files, engine.Files | None]] = [(engine.files_at(store, main), None)]
    for change in session.scalars(
        select(CodeChange).where(
            CodeChange.repo_id == repo.id,
            CodeChange.status.in_(("open", "review")),
            CodeChange.id != (exclude or ""),
        )
    ):
        head = service._ref(session, repo, change.branch).commit_sha
        files = service._overlay(engine.files_at(store, head), service._work(session, change))
        trees.append((files, service._base_files(store, head, main)))
    out: set[tuple[str, str, str]] = set()
    for files, base in trees:
        found, _issues = discover(files)
        for resource in found:
            if (resource.kind, resource.code) not in keys:
                continue
            mine = files_of(resource, files)
            if base is not None and mine == files_of(resource, base):
                continue
            own = {name: engine.get_blob(store, blob).decode() for name, blob in mine.items()}
            out.add((resource.kind, resource.code, fingerprint(own)))
    return out


def _active(session: Session, seed: FactoryImportSeed) -> bool:

    job = _job(session, seed.job_id) if seed.job_id else None
    return job is not None and job.status in _ACTIVE


def _older(
    session: Session, repo: Any, import_id: str, keys: set[tuple[str, str]]
) -> list[FactoryImportSeed]:

    out: list[FactoryImportSeed] = []
    for kind, code in keys:
        out += session.scalars(
            select(FactoryImportSeed).where(
                FactoryImportSeed.repo_id == repo.id,
                FactoryImportSeed.kind == kind,
                FactoryImportSeed.code == code,
                FactoryImportSeed.import_id != import_id,
                FactoryImportSeed.staged.is_(False),
            )
        ).all()
    if any(_active(session, seed) for seed in out):
        raise ConflictError("这张表上一次导入的数据正在用，等那一单跑完再确认")
    return out


def _drop(session: Session, seeds: list[FactoryImportSeed]) -> None:
    for seed in seeds:
        session.delete(seed)


def _rows(session: Session, repo: Any, ref: FactorySeedRef) -> list[FactoryImportSeed]:
    return list(
        session.scalars(
            select(FactoryImportSeed).where(
                FactoryImportSeed.repo_id == repo.id,
                FactoryImportSeed.kind == ref.kind,
                FactoryImportSeed.code == ref.code,
            )
        )
    )


def _require_use(session: Session, principal: Principal, repo: Any, kind: str) -> None:

    if kind == "dataset":
        collection_execution.require_dataset_action(session, principal, repo.space_id, "publish")
    elif not principal.is_admin:
        raise ForbiddenError("用上共享表的导入数据要平台管理员（同上传）")


def _use(
    session: Session,
    principal: Principal,
    repo: Any,
    rows: list[FactoryImportSeed],
    *,
    exclude: str | None = None,
) -> None:

    kind, code = rows[0].kind, rows[0].code
    _require_use(session, principal, repo, kind)
    live = _live_prints(session, repo).get((kind, code))
    stale = [s for s in rows if s.fingerprint != live]
    if stale:
        pending = _pending_prints(session, repo, {(kind, code)}, exclude)
        waiting = all((kind, code, s.fingerprint) in pending for s in stale)
        raise ConflictError(NOT_LIVE if waiting else MISMATCH)
    if any(_active(session, s) for s in rows):
        raise ConflictError("这份数据正在用，等这一单跑完再试")
    instance = instances.resolve(session, kind, repo.tenant_id, PRODUCTION, repo.space_id, code)
    if kind == "dataset":
        job = collection_jobs.enqueue_refresh(
            session,
            collection_id=instance,
            actor_id=principal.actor_id,
            trigger="manual",
            tables=[s.table_id for s in rows],
        )
        collection_execution.record_identity(session, principal, job)
        job_id = job.id
    else:
        job_id = landing.enqueue(
            session,
            dataset_id=instance,
            source="package",
            mode="full",
            actor_id=principal.actor_id,
            file=rows[0].file,
            file_name=f"{code}.parquet",
        ).id
    for seed in rows:
        seed.job_id = job_id


def use_seeds(
    session: Session, principal: Principal, space_id: str, ref: FactorySeedRef
) -> list[FactoryImportSeedOut]:

    _space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    rows = [s for s in _rows(session, repo, ref) if not s.staged and s.used_at is None]
    if not rows:
        raise ConflictError("没有待用的导入数据")
    prints = _live_prints(session, repo)
    if all(_active(session, seed) for seed in rows):
        return [_out(session, seed, prints) for seed in rows]
    _use(session, principal, repo, rows)
    audit(
        session,
        actor=principal,
        action="code.factory_seed.use",
        resource=repo.id,
        detail={"kind": ref.kind, "code": ref.code, "tables": [s.table_id for s in rows]},
    )
    session.flush()
    return [_out(session, seed, prints) for seed in rows]


def discard_seeds(
    session: Session, principal: Principal, space_id: str, ref: FactorySeedRef
) -> None:

    _space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    if any(_active(session, seed) for seed in _rows(session, repo, ref)):
        raise ConflictError("这份数据正在用，等这一单跑完再丢弃")
    for import_id in sorted(
        {s.import_id for s in _rows(session, repo, ref) if s.staged and s.import_id}
    ):
        change = session.get(CodeChange, import_id)
        if change is not None and change.status == "open":
            service.set_closed(session, principal, space_id, import_id, True)
    session.execute(
        delete(FactoryImportSeed).where(
            FactoryImportSeed.repo_id == repo.id,
            FactoryImportSeed.kind == ref.kind,
            FactoryImportSeed.code == ref.code,
        )
    )
    audit(
        session,
        actor=principal,
        action="code.factory_seed.discard",
        resource=repo.id,
        detail={"kind": ref.kind, "code": ref.code},
    )
