from __future__ import annotations

import copy
import hashlib
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from typing import Any, NoReturn

import jwt
from sqlalchemy import select
from sqlalchemy.orm import Session, defer, load_only

from contracts.errors import (
    ErrorCode,
    ForbiddenError,
    InvalidQueryError,
    InvalidRequestError,
    UpstreamError,
)
from contracts.query import (
    UNGROUPED_MAX_ROWS,
    Column,
    CompiledQuery,
    NativeQueryRequest,
    NativeQueryResult,
    QueryResult,
)
from contracts.semantic_model import PublishedSemanticModel, SemanticModelMetadata
from db.models import (
    CubeModelArtifact,
    CubeSnapshotSet,
    SemanticModel,
    SemanticModelRelease,
    TableAsset,
)
from modules.cube_gateway import (
    cluster,
    engine_log,
    joining,
    overlay,
    perf_monitor,
    postprocess,
    query_log,
    registry,
    runtime_config,
    view_access,
)
from modules.cube_gateway.client import (
    CubeClient,
    CubeEngineTimeoutError,
    CubeResultTooLargeError,
    CubeTimeoutError,
)
from modules.cube_gateway.query import closest, validated_query
from modules.cube_gateway.time_values import normalize_plain_times, shifted_by_cube
from modules.cube_gateway.timing import stage
from modules.data_platform import version_references, warehouse

_VIEW_AS = re.compile(r"[A-Za-z0-9_-]{1,36}")


UNAVAILABLE = {"reason": "source_unavailable"}


def _fingerprint(request: NativeQueryRequest) -> str:

    payload = request.model_dump(
        mode="json",
        by_alias=True,
        exclude={
            "cursor": True,
            "release_id": True,
            "snapshot_set_id": True,
            "query": {"response_format"},
        },
    )
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def _decode_cursor(token: str, request: NativeQueryRequest, secret: str) -> dict[str, Any]:
    try:
        page = jwt.decode(token, secret, algorithms=["HS256"], options={"require": ["exp"]})
        if page.get("kind") != "cube-native-page" or page.get("query") != _fingerprint(request):
            raise ValueError("query mismatch")
        if type(page.get("offset")) is not int or page["offset"] < 0:
            raise ValueError("invalid offset")
        if not all(isinstance(page.get(key), str) for key in ("release", "snapshot_set")):
            raise ValueError("invalid identity")
        return dict(page)
    except (jwt.PyJWTError, KeyError, TypeError, ValueError) as exc:
        raise InvalidRequestError(
            "游标已过期、被修改或不属于当前查询", code=ErrorCode.INVALID_CURSOR
        ) from exc


def _encode_cursor(
    request: NativeQueryRequest,
    *,
    release_id: str,
    snapshot_set_id: str,
    offset: int,
    secret: str,
) -> str:
    return jwt.encode(
        {
            "kind": "cube-native-page",
            "query": _fingerprint(request),
            "release": release_id,
            "snapshot_set": snapshot_set_id,
            "offset": offset,
            "exp": int(time.time()) + 86400,
        },
        secret,
        algorithm="HS256",
    )


def _resolve_publication(
    session: Session,
    model_id: str,
    *,
    release_id: str | None,
) -> tuple[SemanticModel, SemanticModelRelease]:

    model = session.get(
        SemanticModel, model_id, populate_existing=True, options=[defer(SemanticModel.draft)]
    )
    tenant_id = session.info.get("tenant_id", "default")
    if model is None or model.tenant_id != tenant_id or model.published_release_id is None:
        raise InvalidQueryError("该语义模型尚未发布或不可访问", params=dict(UNAVAILABLE))
    if model.space_id and model.space_id not in _identity(session)["spaces"]:
        raise InvalidQueryError("该语义模型尚未发布或不可访问", params=dict(UNAVAILABLE))
    _authorize_model(session, model)

    release_id = release_id or model.published_release_id
    release = session.scalar(
        select(SemanticModelRelease).where(
            SemanticModelRelease.id == release_id,
            SemanticModelRelease.model_id == model_id,
        )
    )
    if release is None:
        raise InvalidQueryError("指定的发布版本不存在或不属于该模型")
    return model, release


def _resolve_snapshot_artifact(
    session: Session,
    model_id: str,
    release: SemanticModelRelease,
    snapshot_set_id: str | None,
) -> tuple[registry.Artifact, str]:

    if snapshot_set_id is None:
        raise InvalidQueryError("发布缺少可查询的快照集合")
    record_id = _snapshot_artifact_id(session, model_id, release, snapshot_set_id)
    if record_id is None:
        raise InvalidQueryError("发布与快照集合的结构不兼容")
    artifact = registry.fetch(session, record_id)
    _authorize_sources(session, artifact)
    return artifact, snapshot_set_id


def _snapshot_artifact_id(
    session: Session, model_id: str, release: SemanticModelRelease, snapshot_set_id: str
) -> str | None:

    snapshot_set = session.get(CubeSnapshotSet, snapshot_set_id)
    if snapshot_set is None or snapshot_set.tenant_id != session.info.get("tenant_id", "default"):
        raise InvalidQueryError("指定的快照集合不存在或不可访问")

    model_key = release.model_key or registry.fetch(session, release.artifact_id).compilation_key

    return session.scalar(
        select(CubeModelArtifact.id)
        .where(
            CubeModelArtifact.model_key == model_key,
            CubeModelArtifact.snapshot_set_id == snapshot_set_id,
            CubeModelArtifact.definition["semantic_model"].astext == model_id,
            CubeModelArtifact.definition["snapshots"] == snapshot_set.bindings,
        )
        .limit(1)
    )


def served_artifacts(session: Session, model: SemanticModel) -> dict[str, registry.Artifact | None]:

    release = session.scalar(
        select(SemanticModelRelease).where(
            SemanticModelRelease.id == model.published_release_id,
            SemanticModelRelease.model_id == model.id,
        )
    )
    found: dict[str, registry.Artifact | None] = {}
    for label, pinned in (("不带发布编号", False), ("带当前发布编号", True)):
        snapshot_set_id = (
            _snapshot_set_for(model, release, pinned=pinned) if release is not None else None
        )
        record_id = None
        if release is not None and snapshot_set_id is not None:
            try:
                record_id = _snapshot_artifact_id(session, model.id, release, snapshot_set_id)
            except InvalidQueryError:
                record_id = None
        found[label] = registry.fetch(session, record_id) if record_id else None
    return found


def _snapshot_set_for(
    model: SemanticModel, release: SemanticModelRelease, *, pinned: bool
) -> str | None:

    if pinned and release.id != model.published_release_id:
        return release.snapshot_set_id
    return model.current_snapshot_set_id or (release.snapshot_set_id if pinned else None)


def _resolve_identity(
    session: Session,
    model_id: str,
    *,
    release_id: str | None,
    snapshot_set_id: str | None,
    release_pinned: bool,
) -> tuple[registry.Artifact, SemanticModel, SemanticModelRelease, str]:
    model, release = _resolve_publication(session, model_id, release_id=release_id)
    if snapshot_set_id is None:
        snapshot_set_id = _snapshot_set_for(model, release, pinned=release_pinned)
    artifact, snapshot_set_id = _resolve_snapshot_artifact(
        session, model_id, release, snapshot_set_id
    )
    return artifact, model, release, snapshot_set_id


def _resolve_preview(
    session: Session,
    request: NativeQueryRequest,
    page: dict[str, Any] | None,
    preview: dict[str, Any],
) -> tuple[registry.Artifact, dict[str, Any], str, str, str]:

    artifact: registry.Artifact = preview["artifact"]
    if artifact.definition.get("semantic_model") != request.model_id:
        raise InvalidRequestError("预览产物与请求的模型不一致")
    release_id = f"preview-{artifact.id[:56]}"
    snapshot_set_id = artifact.snapshot_set_id
    if page and (page["release"] != release_id or page["snapshot_set"] != snapshot_set_id):
        raise InvalidRequestError("翻页期间不能切换预览", code=ErrorCode.INVALID_CURSOR)
    _authorize_sources(session, artifact)
    visible = _visible_views(session, artifact)
    if request.view not in visible:
        _deny_view(artifact, request.view, visible)
    return artifact, {}, release_id, snapshot_set_id, str(preview.get("timezone") or "UTC")


def resolve(
    session: Session, request: NativeQueryRequest, page: dict[str, Any] | None
) -> tuple[registry.Artifact, dict[str, Any], str, str, str]:
    page_release = page["release"] if page else None
    page_snapshot = page["snapshot_set"] if page else None
    if page and (
        (request.release_id and request.release_id != page_release)
        or (request.snapshot_set_id and request.snapshot_set_id != page_snapshot)
    ):
        raise InvalidRequestError("翻页期间不能切换发布或快照", code=ErrorCode.INVALID_CURSOR)

    preview = session.info.get("code_preview")
    if preview is not None:
        return _resolve_preview(session, request, page, preview)
    artifact, _, release, snapshot_set_id = _resolve_identity(
        session,
        request.model_id,
        release_id=page_release or request.release_id,
        snapshot_set_id=page_snapshot or request.snapshot_set_id,
        release_pinned=request.release_id is not None,
    )

    visible = _visible_views(session, artifact)
    if request.view not in visible:
        _deny_view(artifact, request.view, visible)

    timezone = release.timezone or "UTC"
    return artifact, dict(release.cube_metadata), release.id, snapshot_set_id, timezone


def overlay_sources(session: Session, model_id: str, view: str) -> tuple[str, set[str], set[str]]:

    _, release = _resolve_publication(session, model_id, release_id=None)
    return overlay.overlay_sources(registry.fetch(session, release.artifact_id).model, view)


def ratio_measures(
    session: Session, model_id: str, view: str, numerator: str, denominator: str
) -> list[str]:

    _, release = _resolve_publication(session, model_id, release_id=None)
    model = registry.fetch(session, release.artifact_id).model
    return overlay.ratio_measures(model, view, numerator, denominator)


def _public_views(artifact: registry.Artifact) -> list[str]:
    return [view["name"] for view in artifact.model["views"] if view.get("public", True)]


VIEW_CANDIDATES = 10


def _deny_view(artifact: registry.Artifact, view: str, visible: list[str]) -> NoReturn:

    target = next((v for v in artifact.model.get("views") or [] if v.get("name") == view), None)
    if target is None or not target.get("public", True) or not target.get("access_policy"):
        near = closest(view, visible)
        candidates = (near + sorted(set(visible) - set(near)))[:VIEW_CANDIDATES]
        raise InvalidQueryError(
            "指定的语义视图不存在或不可访问"
            + (f"：{view}；你能用的视图：{'、'.join(candidates)}" if candidates else ""),
            params={**UNAVAILABLE, **({"candidates": candidates} if candidates else {})},
        )
    nobody = all(policy.get("group") == view_access.NOBODY for policy in target["access_policy"])
    raise ForbiddenError(
        f"视图 {view} 开了视图与字段权限（按访问组控制），"
        + (
            "但目前没有任何访问组包含它，所以谁都用不了：请空间管理员把它加进访问组，"
            "或在模型的数据权限里关掉视图与字段权限"
            if nobody
            else "你还没有被加进能用它的访问组：请找空间管理员"
        ),
        params={"reason": "view_not_granted", "view": view, "no_group": nobody},
    )


def _hidden_count(artifact: registry.Artifact, visible: list[str]) -> int:

    return len(set(_public_views(artifact)) - set(visible))


def access_report(
    session: Session, model_id: str
) -> tuple[dict[str, Any], dict[str, Any], registry.Artifact]:

    _, release = _resolve_publication(session, model_id, release_id=None)
    artifact = registry.fetch(session, release.artifact_id)
    choice = dict(artifact.definition.get("row_policy") or {})
    enabled = view_access.has_policies(artifact.model)
    if not enabled:
        views = [
            {"view": v, "visible": True, "fields": "all", "masked": 0}
            for v in _public_views(artifact)
        ]
        return choice, {"enabled": False, "views": views}, artifact
    trusted = _identity(session)
    mine = {*trusted["groups"], *_access_groups(session, artifact, trusted)}
    views = []
    for view in artifact.model.get("views") or []:
        if not view.get("public", True):
            continue
        grants = [
            {
                "includes": (p.get("member_level") or {}).get("includes", "*"),
                "excludes": (p.get("member_level") or {}).get("excludes") or [],
                "masked": (p.get("member_masking") or {}).get("includes") or [],
            }
            for p in view.get("access_policy") or []
            if p.get("group") in mine
        ]
        if not view.get("access_policy"):
            views.append({"view": view["name"], "visible": True, "fields": "all", "masked": 0})
            continue
        grant = view_access.union(grants)
        if grant is None:
            views.append({"view": view["name"], "visible": False, "fields": "none", "masked": 0})
            continue
        full = grant["includes"] == "*" and not grant.get("excludes")
        views.append(
            {
                "view": view["name"],
                "visible": True,
                "fields": "all" if full else "partial",
                "masked": len(grant.get("masked") or []),
            }
        )
    return choice, {"enabled": True, "views": views}, artifact


def _visible_views(session: Session, artifact: registry.Artifact) -> list[str]:

    views = _public_views(artifact)
    if not view_access.has_policies(artifact.model):
        return views
    trusted = _identity(session)
    mine = [*trusted["groups"], *_access_groups(session, artifact, trusted)]
    allowed = view_access.visible(artifact.model, mine)
    return [view for view in views if view in allowed]


def _snapshots(artifact: registry.Artifact) -> list[tuple[str, str]]:

    return warehouse.data_snapshots(artifact.definition["snapshots"])


def _identity(session: Session) -> dict[str, Any]:
    trusted = session.info.get("cube_identity")
    if not isinstance(trusted, dict):
        raise InvalidQueryError("查询缺少服务端可信身份")
    tenant, actor = trusted.get("tenant"), trusted.get("actor")
    groups, spaces = trusted.get("groups"), trusted.get("spaces")
    if not isinstance(tenant, str) or not isinstance(actor, str) or not isinstance(groups, list):
        raise InvalidQueryError("查询缺少服务端可信身份")
    if (
        not groups
        or not all(isinstance(group, str) for group in groups)
        or not isinstance(spaces, list)
        or not all(isinstance(space, str) for space in spaces)
    ):
        raise InvalidQueryError("查询缺少服务端可信身份")
    actor_type = trusted.get("actor_type", "user")
    if actor_type not in ("user", "client"):
        raise InvalidQueryError("查询缺少服务端可信身份")
    identity: dict[str, Any] = {
        "tenant": tenant,
        "actor": actor,
        "actor_type": actor_type,
        "groups": groups,
        "spaces": spaces,
    }

    view_as = trusted.get("view_as")
    if isinstance(view_as, str) and _VIEW_AS.fullmatch(view_as) and actor_type == "user":
        identity["view_as"] = view_as
    return identity


def tenant_of(session: Session) -> str:

    tenant: str = _identity(session)["tenant"]
    return tenant


def _authorize_sources(session: Session, artifact: registry.Artifact) -> None:

    trusted = _identity(session)
    allowed = set(trusted["spaces"])
    bindings = artifact.definition.get("snapshots", {})
    for dataset_id in {
        binding.get("dataset_id")
        for binding in bindings.values()
        if isinstance(binding, dict) and not warehouse.is_live(binding)
    }:
        if not isinstance(dataset_id, str):
            raise InvalidQueryError("模型数据绑定不可访问")

        asset = session.get(
            TableAsset, dataset_id, options=[load_only(TableAsset.tenant_id, TableAsset.space_id)]
        )
        if (
            asset is None
            or asset.tenant_id != trusted["tenant"]
            or (asset.space_id is not None and asset.space_id not in allowed)
        ):
            raise InvalidQueryError("模型数据绑定不存在或不可访问")


def _access_groups(
    session: Session, artifact: registry.Artifact, trusted: dict[str, Any]
) -> list[str]:

    if not view_access.has_policies(artifact.model) or trusted["actor_type"] != "user":
        return []
    model = session.get(SemanticModel, artifact.definition.get("semantic_model"))
    space_id = model.space_id if model is not None else None
    actor = trusted.get("view_as") or trusted["actor"]
    return view_access.groups_for(
        session,
        trusted["tenant"],
        space_id,
        actor,
        model=model.id if model is not None else None,
        compiled=artifact.model,
    )


def _context(session: Session, artifact: registry.Artifact) -> dict[str, Any]:
    trusted = _identity(session)
    groups = [*trusted["groups"], *_access_groups(session, artifact, trusted)]
    context = {
        **registry.cube_context(artifact, groups=groups),
        "tenant": trusted["tenant"],
        "actor": trusted["actor"],
        "actorType": trusted["actor_type"],
    }
    if "view_as" in trusted:
        context["viewAs"] = trusted["view_as"]
    return context


def sql_connection_context(session: Session, model_id: str) -> tuple[dict[str, Any], str]:

    artifact, _, _, _ = _resolve_identity(
        session, model_id, release_id=None, snapshot_set_id=None, release_pinned=False
    )
    registry.require_whole_sql(artifact)
    return _context(session, artifact), artifact.id


def pin_sql_snapshots(session: Session, artifact_id: str) -> None:

    artifact = registry.fetch(session, artifact_id)
    version_references.renew(
        session, _snapshots(artifact), kind="query", owner_id=artifact.id, ttl_seconds=86400
    )


def _raise_if_result_too_large(
    session: Session,
    exc: CubeTimeoutError,
) -> None:

    if isinstance(exc, CubeEngineTimeoutError):
        return
    exc.queue_size_checked = True
    if engine_log.has_queue_size_error(session):
        max_size = runtime_config.cubestore_max_message_size(session)
        raise CubeResultTooLargeError(
            engine_log.result_too_large_message(max_size),
            params={"reason": "result_too_large", "max_message_size": max_size},
        ) from exc


def run_sql(service: Any, session: Session, model_id: str, sql: str) -> list[dict[str, Any]]:

    trusted = _identity(session)
    if trusted["tenant"] != "default" or trusted["actor_type"] != "user":
        raise ForbiddenError("SQL 查询暂时只对默认租户的个人账号开放（同 PG 端口）")
    with query_log.logged(session, "sql", model_id=model_id) as record:
        with stage("resolve"):
            context, artifact_id = sql_connection_context(session, model_id)
        version_references.renew(
            session,
            _snapshots(registry.fetch(session, artifact_id)),
            kind="query",
            owner_id=artifact_id,
            ttl_seconds=86400,
        )
        context = {**context, "channel": "sql", "artifact": artifact_id}
        with _client(service, session) as client:
            record.client = client
            with stage("cube_load"):
                try:
                    rows = client.sql(sql, context, detail=True)
                except CubeTimeoutError as exc:
                    _raise_if_result_too_large(session, exc)
                    raise
            record.instance = getattr(client, "instance", None)
        record.row_count = len(rows)
        return rows


def _check_pin(service: Any, session: Session, pin: str | None) -> None:

    if pin is not None and pin.rstrip("/") not in _urls(service, session):
        raise InvalidRequestError("只能指定在线的查询实例")


def _urls(service: Any, session: Session) -> list[str]:
    return cluster.query_urls(session, service.settings.cube_urls)


def _client(service: Any, session: Session, pin: str | None = None) -> CubeClient:

    return CubeClient(
        _urls(service, session),
        service.settings.cube_api_secret,
        timeout=runtime_config.platform_timeout(session, service.settings.cube_timeout_seconds),
        pin=pin,
    )


def _with_overlay(
    session: Session, artifact: registry.Artifact, request: NativeQueryRequest
) -> registry.Artifact:

    if request.overlay is None:
        return artifact
    derived = overlay.overlay_artifact(artifact, request.view, request.overlay)
    registry.persist(session, derived)
    return derived


def _members(request: NativeQueryRequest) -> tuple[list[str], list[str]]:

    dimensions = [*request.query.dimensions]
    dimensions.extend(item.dimension for item in request.query.time_dimensions)
    return [*request.query.measures], dimensions


def run(
    service: Any, session: Session, request: NativeQueryRequest, *, pin: str | None = None
) -> NativeQueryResult:
    _check_pin(service, session, pin)
    with query_log.logged(session, "query", model_id=request.model_id) as record:
        record.metrics, record.dimensions = _members(request)

        with perf_monitor.watching(session, request, record):
            return _run(service, session, request, record, pin)


def _start(request: NativeQueryRequest, page: dict[str, Any] | None) -> int:
    return page["offset"] if page else (request.query.offset or 0)


def page_limit(request: NativeQueryRequest, page: dict[str, Any] | None) -> int:

    if not request.query.ungrouped:
        return request.query.limit
    start = _start(request, page)
    if start >= UNGROUPED_MAX_ROWS:
        raise InvalidQueryError(
            f"明细查询（ungrouped）最多取前 {UNGROUPED_MAX_ROWS} 行；要更多请加筛选，"
            "或在有导出权限时走导出"
        )
    return min(request.query.limit, UNGROUPED_MAX_ROWS - start)


def require_detail_export(session: Session, request: NativeQueryRequest) -> None:

    if not request.query.ungrouped:
        return
    authorize = session.info.get("authorize_model_use")
    if not callable(authorize):
        raise ForbiddenError("明细查询缺少服务端资源授权上下文")
    previous = session.info.get("cube_resource_action")
    session.info["cube_resource_action"] = "export"
    try:
        authorize(session, request.model_id)
    except ForbiddenError as exc:
        raise ForbiddenError(
            "明细查询（ungrouped）要这个模型的「导出」权限（和报表导出同一道），你没有；"
            "去掉 ungrouped 按聚合查，或请空间管理员加导出权限"
        ) from exc
    finally:
        if previous is None:
            session.info.pop("cube_resource_action", None)
        else:
            session.info["cube_resource_action"] = previous


def _as_executed(
    query: dict[str, Any],
    request: NativeQueryRequest,
    page: dict[str, Any] | None,
    timezone: str,
    masked: set[str] | frozenset[str] = frozenset(),
) -> None:

    order = list(query.get("order", []))
    seen = {item[0] for item in order} | set(masked)
    dimensions = [*query.get("dimensions", [])]
    dimensions.extend(item["dimension"] for item in query.get("timeDimensions", []))
    for member in dimensions:
        if member not in seen:
            seen.add(member)
            order.append([member, "asc"])
    query.update(
        order=order,
        limit=page_limit(request, page) + 1,
        offset=_start(request, page),
        timezone=effective_timezone(request, timezone),
    )


def _masked(artifact: registry.Artifact, context: dict[str, Any]) -> set[str]:
    return view_access.masked_members(artifact.model, context.get("groups") or [])


def effective_timezone(request: NativeQueryRequest, model_timezone: str) -> str:

    return request.query.timezone or model_timezone


def _run(
    service: Any,
    session: Session,
    request: NativeQueryRequest,
    record: query_log.Record,
    pin: str | None,
) -> NativeQueryResult:
    secret = service.settings.cube_api_secret
    page = _decode_cursor(request.cursor, request, secret) if request.cursor else None
    with stage("resolve"):
        artifact, _, release_id, snapshot_set_id, timezone = resolve(session, request, page)
    record.version_id = release_id
    limit = page_limit(request, page)
    with stage("authorize"):
        require_detail_export(session, request)
        artifact = _with_overlay(session, artifact, request)
        version_references.renew(
            session,
            _snapshots(artifact),
            kind="query",
            owner_id=artifact.id,
            ttl_seconds=86400,
        )
        registry.require_whole_sql(artifact)
        context = _context(session, artifact)
    with _client(service, session, pin) as client:
        record.client = client
        with stage("cube_meta"):
            meta = client.meta(context)
            query = validated_query(request, meta)
        _as_executed(query, request, page, timezone, _masked(artifact, context))
        with stage("cube_load"):
            try:
                payload = client.load_response(query, context)
            except CubeTimeoutError as exc:
                _raise_if_result_too_large(session, exc)
                raise
        record.instance = getattr(client, "instance", None)
    data = payload["data"]
    annotation = payload.get("annotation")
    if not isinstance(annotation, dict):
        raise UpstreamError("查询引擎响应缺少有效的 annotation 对象")

    measures, dimensions = _members(request)
    selected = set(measures) | set(dimensions)
    from modules.cube_gateway.metadata import member_localizations

    translations = member_localizations(artifact.definition, request.view)
    annotation = {
        group: {
            name: {**item, "localizations": translations[name]}
            if name in selected and name in translations and isinstance(item, dict)
            else item
            for name, item in members.items()
        }
        if isinstance(members, dict)
        else members
        for group, members in annotation.items()
    }
    if len(data) > limit + 1:
        raise UpstreamError("查询引擎未遵守分页上限")
    plain_times = [
        member
        for member in request.query.dimensions
        if annotation.get("dimensions", {}).get(member, {}).get("type") == "time"
    ]

    timezone = effective_timezone(request, timezone)
    if plain_times and timezone != "UTC" and shifted_by_cube(payload):
        normalize_plain_times(
            data,
            dimensions=plain_times,
            timezone=timezone,
            version=cluster.instance_version(session, record.instance or ""),
        )
    page_rows = data[:limit]
    rows = page_rows
    if request.post is not None:
        with stage("postprocess"):
            rows = postprocess.apply(
                page_rows,
                annotation,
                request.post,
                truncated=len(data) > limit,
                timeout=min(service.settings.cube_timeout_seconds, 30),
            )
    join_stats = None
    if request.join is not None:
        with stage("postprocess"):
            rows, annotation, join_stats = joining.apply(
                session,
                rows,
                annotation,
                request.join,
                model=artifact.model,
                view=request.view,
                post_columns={c.name for c in request.post.calculations} if request.post else set(),
                order=list(request.query.order),
                partial=len(data) > limit or _start(request, page) > 0,
                timeout=min(service.settings.cube_timeout_seconds, 30),
            )
    record.row_count = len(rows)
    next_cursor = None
    following = _start(request, page) + len(page_rows)

    if len(data) > limit and not (request.query.ungrouped and following >= UNGROUPED_MAX_ROWS):
        next_cursor = _encode_cursor(
            request,
            release_id=release_id,
            snapshot_set_id=snapshot_set_id,
            offset=following,
            secret=secret,
        )
    return NativeQueryResult(
        data=rows,
        annotation=annotation,
        release_id=release_id,
        snapshot_set_id=snapshot_set_id,
        next_cursor=next_cursor,
        total=payload["total"]
        if isinstance(payload.get("total"), int) and request.join is None
        else None,
        join_stats=join_stats,
    )


def compile(
    service: Any, session: Session, request: NativeQueryRequest, *, pin: str | None = None
) -> CompiledQuery:
    return inspect(service, session, request, pin=pin)[0]


def inspect(
    service: Any,
    session: Session,
    request: NativeQueryRequest,
    *,
    pin: str | None = None,
    executed: bool = False,
) -> tuple[CompiledQuery, dict[str, Any], str | None]:

    _check_pin(service, session, pin)
    with query_log.logged(session, "compile", model_id=request.model_id) as record:
        record.metrics, record.dimensions = _members(request)
        secret = service.settings.cube_api_secret
        page = _decode_cursor(request.cursor, request, secret) if request.cursor else None
        with stage("resolve"):
            artifact, _, record.version_id, _, timezone = resolve(session, request, page)
        with stage("authorize"):
            require_detail_export(session, request)
            artifact = _with_overlay(session, artifact, request)
            registry.require_whole_sql(artifact)
            context = _context(session, artifact)
        with _client(service, session, pin) as client:
            record.client = client
            with stage("cube_meta"):
                query = validated_query(request, client.meta(context))
                if executed:
                    _as_executed(query, request, page, timezone, _masked(artifact, context))
                else:
                    query["timezone"] = effective_timezone(request, timezone)
                sql, params = client.compile_sql(query, context)
            record.instance = getattr(client, "instance", None)
        return CompiledQuery(sql=sql, params=params), query, record.instance


def freeze(service: Any, session: Session, request: NativeQueryRequest) -> NativeQueryRequest:
    secret = service.settings.cube_api_secret
    page = _decode_cursor(request.cursor, request, secret) if request.cursor else None
    _, _, release_id, snapshot_set_id, _ = resolve(session, request, page)
    return request.model_copy(
        update={
            "release_id": release_id,
            "snapshot_set_id": snapshot_set_id,
            "cursor": None,
        }
    )


def published_models(service: Any, session: Session) -> list[PublishedSemanticModel]:
    with query_log.logged(session, "metadata") as record:
        return _published_models(service, session, record)


def _authorize_model(session: Session, model: SemanticModel) -> None:
    authorize = session.info.get("authorize_model_use")
    if callable(authorize):
        authorize(session, model.id)
    elif model.space_id:
        raise ForbiddenError("空间语义查询缺少服务端资源授权上下文")


def _published_models(
    service: Any, session: Session, record: query_log.Record
) -> list[PublishedSemanticModel]:
    from modules.cube_gateway.metadata import published_members

    trusted = _identity(session)
    tenant_id = trusted["tenant"]
    allowed_spaces = set(trusted["spaces"])
    from db.space_models import Space

    names: dict[str, str] = (
        {
            str(sid): str(name)
            for sid, name in session.execute(
                select(Space.id, Space.name).where(Space.id.in_(allowed_spaces))
            )
        }
        if allowed_spaces
        else {}
    )
    picked = []
    for model in session.scalars(
        select(SemanticModel)
        .where(
            SemanticModel.tenant_id == tenant_id,
            SemanticModel.published_release_id.is_not(None),
        )
        .order_by(SemanticModel.id)
    ):
        release = session.scalar(
            select(SemanticModelRelease).where(
                SemanticModelRelease.id == model.published_release_id
            )
        )
        if release is None:
            continue
        if model.space_id and model.space_id not in allowed_spaces:
            continue
        artifact = registry.fetch(session, release.artifact_id)
        try:
            _authorize_model(session, model)
            _authorize_sources(session, artifact)
        except (InvalidQueryError, ForbiddenError):
            continue
        picked.append(
            (
                model,
                release,
                artifact,
                _visible_views(session, artifact),
                _context(session, artifact),
            )
        )
    if not picked:
        return []

    def fetch(client: CubeClient, context: dict[str, Any]) -> tuple[dict[str, Any], str | None]:
        own = copy.copy(client)
        try:
            return own.meta(context), getattr(own, "instance", None)
        except Exception:
            record.instance = getattr(own, "instance", None)
            raise

    with _client(service, session) as client:
        record.client = client
        pool = ThreadPoolExecutor(max_workers=min(4, len(picked)))
        try:
            futures = [pool.submit(copy_context().run, fetch, client, item[4]) for item in picked]
            fetched = [future.result() for future in futures]
        finally:
            pool.shutdown(wait=False, cancel_futures=True)
    record.instance = fetched[-1][1]
    metadata_list = [metadata for metadata, _ in fetched]
    result = []
    for (model, release, artifact, views, _), metadata in zip(picked, metadata_list, strict=True):
        members = published_members(metadata, views, artifact.definition)
        result.append(
            PublishedSemanticModel(
                id=model.id,
                name=artifact.definition.get("name", model.draft["name"]),
                description=artifact.definition.get("description", ""),
                localizations=artifact.definition.get("localizations", {}),
                semantic_revision=release.semantic_revision,
                views=[item.name for item in members],
                release_id=release.id,
                artifact_id=artifact.id,
                members=members,
                timezone=release.timezone or "UTC",
                space_id=model.space_id,
                space_name=names.get(model.space_id) if model.space_id else None,
                hidden_views=_hidden_count(artifact, views),
            )
        )
    return result


def model_metadata(
    service: Any,
    session: Session,
    model_id: str,
    *,
    release_id: str | None = None,
    snapshot_set_id: str | None = None,
    view: str | None = None,
) -> SemanticModelMetadata:
    with query_log.logged(session, "metadata", model_id=model_id) as record:
        return _model_metadata(
            service,
            session,
            model_id,
            record,
            release_id=release_id,
            snapshot_set_id=snapshot_set_id,
            view=view,
        )


def _model_metadata(
    service: Any,
    session: Session,
    model_id: str,
    record: query_log.Record,
    *,
    release_id: str | None,
    snapshot_set_id: str | None,
    view: str | None,
) -> SemanticModelMetadata:
    from modules.cube_gateway.metadata import published_members

    model, release = _resolve_publication(session, model_id, release_id=release_id)
    if snapshot_set_id is None:
        snapshot_set_id = _snapshot_set_for(model, release, pinned=release_id is not None)
    if snapshot_set_id is None:
        artifact = registry.fetch(session, release.artifact_id)
        _authorize_sources(session, artifact)
    else:
        artifact, snapshot_set_id = _resolve_snapshot_artifact(
            session, model_id, release, snapshot_set_id
        )
    views = _visible_views(session, artifact)
    hidden = 0 if view is not None else _hidden_count(artifact, views)
    if view is not None:
        if view not in views:
            _deny_view(artifact, view, views)
        views = [view]
    record.version_id = release.id
    with _client(service, session) as client:
        record.client = client
        members = published_members(
            client.meta(_context(session, artifact)), views, artifact.definition
        )
        record.instance = getattr(client, "instance", None)

    members = overlay.with_member_sql(members, artifact.definition.get("native") or {})
    if view is not None and not members:
        raise InvalidQueryError("指定的语义视图不存在或不可访问")
    return SemanticModelMetadata(
        id=model.id,
        name=artifact.definition.get("name", model.draft["name"]),
        description=artifact.definition.get("description", ""),
        localizations=artifact.definition.get("localizations", {}),
        semantic_revision=release.semantic_revision,
        views=[item.name for item in members],
        release_id=release.id,
        artifact_id=artifact.id,
        snapshot_set_id=snapshot_set_id,
        members=members,
        timezone=release.timezone or "UTC",
        space_id=model.space_id,
        hidden_views=hidden,
    )


def table_result(result: NativeQueryResult, request: NativeQueryRequest) -> QueryResult:
    names = [*request.query.dimensions]
    names.extend(item.dimension for item in request.query.time_dimensions)
    names.extend(request.query.measures)
    groups = [
        result.annotation.get("dimensions", {}),
        result.annotation.get("timeDimensions", {}),
        result.annotation.get("measures", {}),
    ]

    def meta(name: str) -> dict[str, Any]:
        return next(
            (dict(group[name]) for group in groups if isinstance(group, dict) and name in group), {}
        )

    columns = []
    for name in names:
        item = meta(name)
        kind = str(item.get("type", "string"))
        columns.append(
            Column(
                name=name.removeprefix(request.view + "."),
                label=str(item.get("shortTitle") or item.get("title") or name),
                localizations=item.get("localizations") or {},
                type={"number": "string", "time": "timestamp"}.get(kind, kind),
                role="metric" if name in request.query.measures else "dimension",
            )
        )
    return QueryResult(
        columns=columns,
        rows=[[row.get(name) for name in names] for row in result.data],
        next_cursor=result.next_cursor,
        version=result.snapshot_set_id,
        semantic_revision=result.release_id,
        engine_version=f"cube-core/{registry.COMPILE_FORMAT}",
        execution_time_ms=0,
    )


__all__ = ["compile", "freeze", "resolve", "run", "table_result"]
