from __future__ import annotations

import hashlib
import logging
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from contracts.errors import (
    AppError,
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
    not_found,
)
from contracts.metric_catalog import (
    LostReason,
    MetricBadge,
    MetricBinding,
    MetricCreate,
    MetricDefinitionDiff,
    MetricDimension,
    MetricDomainOut,
    MetricDomainSave,
    MetricFeature,
    MetricOwnerHandover,
    MetricPatch,
    MetricRef,
    MetricRevisionOut,
    MetricStatusChange,
    MetricSummary,
    MetricUsage,
    MetricUsageReport,
    MetricView,
    UnregisteredMeasure,
)
from contracts.space import SpacePerson
from db.models import (
    AppUser,
    Metric,
    MetricCertifier,
    MetricDomain,
    SemanticModel,
    SemanticModelRelease,
)
from db.space_models import Space, SpaceMember
from modules.codebase import impact
from modules.cube_gateway import registry
from modules.governance import codes, org_chart
from modules.governance import metric_definition as md
from modules.governance import people as directory_people
from modules.governance.authorization import has_resource, is_signup
from modules.governance.spaces import reachable_ids, require_space
from modules.governance.tokens import Principal
from modules.metric_catalog import repository

log = logging.getLogger(__name__)
STANDARD = ("certified", "review")
NULLABLE = frozenset({"domain_id", "tech_owner_id", "additivity", "base_metric_id", "value_type"})
TRANSITIONS = {
    "draft": {"certified", "deprecated"},
    "certified": {"draft", "deprecated"},
    "review": {"certified", "draft", "deprecated"},
    "deprecated": {"draft"},
}
_ANALYZED: dict[tuple[str, str], md.Model] = {}
_ANALYZED_SIZE = 256


@dataclass
class Published:
    model_id: str
    name: str
    space_id: str | None
    release_id: str
    analyzed: md.Model


def published(session: Session, tenant_id: str, model_id: str) -> Published | None:

    row = session.get(SemanticModel, model_id)
    if (
        row is None
        or row.tenant_id != tenant_id
        or row.deleted_at is not None
        or row.environment_id is not None
        or not row.published_artifact_id
        or not row.published_release_id
    ):
        return None
    key = (model_id, row.published_artifact_id)
    analyzed = _ANALYZED.get(key)
    if analyzed is None:
        definition = registry.fetch(session, row.published_artifact_id).definition
        analyzed = md.analyze(
            definition.get("native"),
            (row.draft or {}).get("lineage") or {},
            definition.get("bindings"),
        )
        if len(_ANALYZED) >= _ANALYZED_SIZE:
            _ANALYZED.clear()
        _ANALYZED[key] = analyzed
    return Published(
        model_id=model_id,
        name=str((row.draft or {}).get("name") or model_id),
        space_id=row.space_id,
        release_id=row.published_release_id,
        analyzed=analyzed,
    )


def _published_models(session: Session, tenant_id: str) -> list[str]:
    return list(
        session.scalars(
            select(SemanticModel.id)
            .where(
                SemanticModel.tenant_id == tenant_id,
                SemanticModel.environment_id.is_(None),
                SemanticModel.deleted_at.is_(None),
                SemanticModel.published_release_id.is_not(None),
            )
            .order_by(SemanticModel.id)
        )
    )


class Access:
    def __init__(self, session: Session, principal: Principal) -> None:
        self.session = session
        self.principal = principal
        self._memo: dict[tuple[str, str], bool] = {}
        self._domains: dict[str, MetricDomain] | None = None
        self._mine: set[str] | None = None
        self._spaces: set[str] | None = None
        self._accounts: dict[str, tuple[str, bool]] | None = None
        self._members: dict[str, set[str]] = {}
        self._managers: dict[str, list[str]] = {}
        self._bosses: dict[str, str | None] = {}

    @property
    def accounts(self) -> dict[str, tuple[str, bool]]:

        if self._accounts is None:
            self._accounts = {}
            self._bosses = {}
            for uid, role, enabled, boss in self.session.execute(
                select(AppUser.id, AppUser.role, AppUser.enabled, AppUser.manager_id).where(
                    AppUser.tenant_id == self.principal.tenant_id
                )
            ):
                self._accounts[uid] = (role, enabled)
                self._bosses[uid] = boss
        return self._accounts

    def members(self, space_id: str) -> set[str]:
        if space_id not in self._members:
            self._members[space_id] = _members(self.session, space_id)
        return self._members[space_id]

    def present(self, space_id: str | None, user_id: str | None) -> bool:

        if not user_id:
            return False
        role, enabled = self.accounts.get(user_id, ("viewer", space_id is not None))
        if not enabled:
            return False
        return space_id is None or user_id in self.members(space_id) or role == "admin"

    def managers(self, space_id: str) -> list[str]:

        if space_id not in self._managers:
            from modules.governance.spaces import permissions

            space = self.session.get(Space, space_id)
            found = []
            for uid in sorted(self.members(space_id)):
                role, enabled = self.accounts.get(uid, ("viewer", True))
                if space is None or not enabled:
                    continue
                who = Principal(
                    actor_type="user",
                    actor_id=uid,
                    role=role,
                    tenant_id=self.principal.tenant_id,
                )
                if "members.manage" in permissions(self.session, who, space):
                    found.append(uid)
            self._managers[space_id] = found
        return self._managers[space_id]

    def bosses(self, row: Metric) -> list[tuple[int, str]]:

        _ = self.accounts
        found = []
        for depth, uid in enumerate(org_chart.chain(self._bosses, row.owner_id), start=1):
            if not self.accounts.get(uid, ("viewer", False))[1]:
                continue
            if row.space_id is not None and uid not in self.members(row.space_id):
                continue
            found.append((depth, uid))
        return found

    def chain(self, row: Metric) -> Iterator[tuple[str, int | None, list[str]]]:

        for depth, uid in self.bosses(row):
            yield "manager", depth, [uid]
        if row.space_id is not None:
            yield "space", None, self.managers(row.space_id)
        yield (
            "admin",
            None,
            sorted(u for u, (role, on) in self.accounts.items() if on and role == "admin"),
        )

    def owner_left(self, row: Metric) -> bool:
        return not self.present(row.space_id, row.owner_id)

    def acting(self, row: Metric) -> tuple[str | None, int | None, list[str]]:

        if not self.owner_left(row):
            return None, None, [row.owner_id]
        for level, depth, users in self.chain(row):
            if users:
                return level, depth, users
        return None, None, []

    def is_owner(self, row: Metric) -> bool:

        if not self.owner_left(row):
            return row.owner_id == self.principal.actor_id
        return self.principal.actor_id in self.acting(row)[2]

    def handover(self, row: Metric) -> bool:

        if self.principal.is_admin or self.is_owner(row):
            return True
        return any(self.principal.actor_id in users for _, _, users in self.chain(row))

    @property
    def spaces(self) -> set[str]:

        if self._spaces is None:
            self._spaces = reachable_ids(self.session, self.principal)
        return self._spaces

    def reaches(self, space_id: str | None) -> bool:
        return space_id is None or space_id in self.spaces

    def scoped(self, space_id: str | None) -> None:

        if space_id is not None and space_id not in self.spaces:
            raise NotFoundError("空间不存在或不可访问")

    def model(self, model_id: str, action: str) -> bool:
        key = (model_id, action)
        if key not in self._memo:
            self._memo[key] = has_resource(
                self.session,
                self.principal,
                "model",
                model_id,
                action,  # type: ignore[arg-type]
            )
        return self._memo[key]

    def visible(self, row: Metric) -> bool:

        if not self.reaches(row.space_id):
            return False
        if row.space_id is None and is_signup(self.session, self.principal):
            return self.model(row.model_id, "view")
        return row.sensitivity != "confidential" or self.model(row.model_id, "use")

    def details(self, row: Metric) -> bool:

        return self.model(row.model_id, "view")

    @property
    def domains(self) -> dict[str, MetricDomain]:
        if self._domains is None:
            own = is_signup(self.session, self.principal)
            self._domains = {
                d.id: d
                for d in self.session.scalars(
                    select(MetricDomain).where(MetricDomain.tenant_id == self.principal.tenant_id)
                )
                if not (own and d.space_id is None)
            }
        return self._domains

    @property
    def mine(self) -> set[str]:

        if self._mine is None:
            direct = {
                domain_id
                for domain_id in self.session.scalars(
                    select(MetricCertifier.domain_id).where(
                        MetricCertifier.tenant_id == self.principal.tenant_id,
                        MetricCertifier.user_id == self.principal.actor_id,
                    )
                )
                if domain_id in self.domains and self.reaches(self.domains[domain_id].space_id)
            }
            self._mine = direct | {d.id for d in self.domains.values() if d.parent_id in direct}
        return self._mine

    def manages(self, space_id: str) -> bool:

        key = (f"space:{space_id}", "members.manage")
        if key not in self._memo:
            from modules.governance.spaces import permissions

            space = self.session.get(Space, space_id)
            self._memo[key] = (
                space is not None
                and space_id in self.spaces
                and "members.manage" in permissions(self.session, self.principal, space)
            )
        return self._memo[key]

    def certify(self, domain_id: str | None, space_id: str | None = None) -> bool:

        if self.principal.is_admin:
            return True
        if domain_id is None:
            return space_id is not None and self.manages(space_id)
        return domain_id in self.mine

    def edit(self, row: Metric) -> bool:
        if row.status in STANDARD:
            return self.is_owner(row) or self.certify(row.domain_id, row.space_id)
        return self.principal.is_admin or self.model(row.model_id, "edit")


def _names(session: Session, ids: set[str]) -> dict[str, str]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return {
        u.id: u.display_name or u.code or u.email or u.id
        for u in session.scalars(select(AppUser).where(AppUser.id.in_(ids)))
    }


def _row(session: Session, principal: Principal, metric_id: str) -> Metric:
    row = session.get(Metric, metric_id)
    if row is None or row.tenant_id != principal.tenant_id or row.deleted_at is not None:
        raise not_found(ErrorCode.METRIC_NOT_FOUND, f"指标不存在：{metric_id}")
    return row


def _visible_row(session: Session, access: Access, metric_id: str) -> Metric:
    row = _row(session, access.principal, metric_id)
    if not access.visible(row):
        raise not_found(ErrorCode.METRIC_NOT_FOUND, f"指标不存在：{metric_id}")
    return row


def _inferred_value_type(measure: md.Measure | None) -> str:

    return "percent" if measure is not None and measure.format == "percent" else "number"


def _where(pub: Published | None, row: Metric) -> tuple[md.Measure | None, str | None, str | None]:
    measure = pub.analyzed.by_lineage(row.member_lineage) if pub else None
    exposed = pub.analyzed.exposed.get(measure.path, []) if pub and measure else []
    view, field = exposed[0] if exposed else (None, None)
    return measure, view, field


def _lost_reason(pub: Published | None, measure: md.Measure | None) -> LostReason | None:

    return None if measure is not None else "model" if pub is None else "member"


class _Models:
    def __init__(self, session: Session, tenant_id: str) -> None:
        self.session = session
        self.tenant_id = tenant_id
        self._cache: dict[str, Published | None] = {}

    def get(self, model_id: str) -> Published | None:
        if model_id not in self._cache:
            self._cache[model_id] = published(self.session, self.tenant_id, model_id)
        return self._cache[model_id]


def list_metrics(
    session: Session,
    principal: Principal,
    *,
    q: str = "",
    status: str | None = None,
    kind: str | None = None,
    domain: str | None = None,
    model: str | None = None,
    compare_type: str | None = None,
    value_type: str | None = None,
    featured: bool | None = None,
    lost: bool | None = None,
    space_id: str | None = None,
) -> list[MetricSummary]:

    access = Access(session, principal)
    access.scoped(space_id)
    models = _Models(session, principal.tenant_id)
    query = select(Metric).where(
        Metric.tenant_id == principal.tenant_id, Metric.deleted_at.is_(None)
    )
    if space_id:
        query = query.where(or_(Metric.space_id.is_(None), Metric.space_id == space_id))
    if status:
        query = query.where(Metric.status == status)
    if compare_type:
        query = query.where(Metric.compare_type == compare_type)
    if featured is not None:
        query = query.where(Metric.featured.is_(featured))
    if model:
        query = query.where(Metric.model_id == model)
    if domain == "none":
        query = query.where(Metric.domain_id.is_(None))
    elif domain:
        ids = {domain} | {d.id for d in access.domains.values() if d.parent_id == domain}
        query = query.where(Metric.domain_id.in_(ids))
    rows = [r for r in session.scalars(query.order_by(Metric.name)) if access.visible(r)]
    needle = repository.name_key(q)
    if needle:
        rows = [
            r
            for r in rows
            if any(
                needle in repository.name_key(t)
                for t in [r.name, r.name_en, r.code, r.description, r.definition, *r.alias]
            )
        ]
    owners = _names(session, {r.owner_id for r in rows})
    out: list[MetricSummary] = []
    for r in rows:
        pub = models.get(r.model_id)
        measure, view, field = _where(pub, r)
        if kind and (measure is None or measure.kind != kind):
            continue
        if lost is not None and (measure is None) != lost:
            continue
        effective = r.value_type or _inferred_value_type(measure)
        if value_type and effective != value_type:
            continue
        details = access.details(r)
        out.append(
            MetricSummary(
                id=r.id,
                code=r.code,
                name=r.name,
                alias=list(r.alias or []),
                status=r.status,
                kind=measure.kind if measure else None,
                unit=r.unit,
                sensitivity=r.sensitivity,
                domain_id=r.domain_id,
                owner_id=r.owner_id,
                owner_name=owners.get(r.owner_id, ""),
                model_id=r.model_id,
                model_name=(pub.name if pub else r.model_id) if details else "",
                view=view if details else None,
                field=field if details else None,
                lost=measure is None,
                lost_reason=_lost_reason(pub, measure),
                children=len(pub.analyzed.children(measure.path))
                if details and pub and measure
                else 0,
                replaced_by=r.replaced_by,
                updated_at=r.updated_at,
                name_en=r.name_en,
                featured=r.featured,
                compare_type=r.compare_type,
                base_metric_id=r.base_metric_id,
                value_type=effective,
                code_managed=r.code_managed,
                space_id=r.space_id,
                owner_left=access.owner_left(r),
                effective_owner_ids=access.acting(r)[2],
            )
        )

    order = {"certified": 0, "review": 1, "draft": 2, "deprecated": 3}
    out.sort(key=lambda m: (order[m.status], not m.featured, m.name))
    return out


def _refs(
    pub: Published, measures: list[md.Measure], registered: dict[str, Metric], access: Access
) -> list[MetricRef]:
    out = []
    for m in measures:
        row = registered.get(m.lineage)
        visible = row is not None and access.visible(row)
        out.append(
            MetricRef(
                member_lineage=m.lineage,
                member=m.path,
                title=m.title,
                kind=m.kind,
                metric_id=row.id if visible and row else None,
                metric_code=row.code if visible and row else None,
                name=row.name if visible and row else None,
                status=row.status if visible and row else None,
            )
        )
    return out


def view(session: Session, principal: Principal, metric_id: str) -> MetricView:
    access = Access(session, principal)
    row = _visible_row(session, access, metric_id)
    return _view(session, access, row)


def _view(session: Session, access: Access, row: Metric) -> MetricView:
    pub = published(session, row.tenant_id, row.model_id)
    measure, view_name, field = _where(pub, row)
    level, depth, acting = access.acting(row)
    names = _names(
        session, {row.owner_id, row.tech_owner_id or "", row.certified_by or "", *acting}
    )
    base_metric = session.get(Metric, row.base_metric_id) if row.base_metric_id else None
    base_visible = (
        base_metric is not None
        and base_metric.tenant_id == row.tenant_id
        and base_metric.deleted_at is None
        and access.visible(base_metric)
    )
    base = MetricView(
        id=row.id,
        code=row.code,
        model_id=row.model_id,
        member_lineage=row.member_lineage,
        status=row.status,
        name=row.name,
        alias=list(row.alias or []),
        description=row.description,
        definition=row.definition,
        usage_notes=row.usage_notes,
        unit=row.unit,
        sensitivity=row.sensitivity,
        domain_id=row.domain_id,
        tags=list(row.tags or []),
        owner_id=row.owner_id,
        tech_owner_id=row.tech_owner_id,
        additivity=row.additivity,
        name_en=row.name_en,
        compare_type=row.compare_type,
        base_metric_id=row.base_metric_id if base_visible else None,
        base_metric_name=base_metric.name if base_visible and base_metric else "",
        value_type=row.value_type,
        code_managed=row.code_managed,
        featured=row.featured,
        space_id=row.space_id,
        owner_left=access.owner_left(row),
        effective_owner_ids=acting,
        effective_owner_names={u: names.get(u, u) for u in acting},
        acting_level=level,
        acting_depth=depth,
        can_handover=access.handover(row) and not row.code_managed,
        certified_by=row.certified_by,
        certified_by_name=names.get(row.certified_by or "", ""),
        certified_at=row.certified_at,
        replaced_by=row.replaced_by,
        created_by=row.created_by,
        updated_at=row.updated_at,
        owner_name=names.get(row.owner_id, ""),
        tech_owner_name=names.get(row.tech_owner_id or "", ""),
        lost=measure is None,
        lost_reason=_lost_reason(pub, measure),
        can_edit=access.edit(row),
        can_certify=access.certify(row.domain_id, row.space_id),
    )
    if pub is None or measure is None:
        base.fingerprint_changed = row.status in STANDARD
        return base
    base.kind = measure.kind  # type: ignore[assignment]
    if row.status in STANDARD:
        base.fingerprint_changed = (
            md.fingerprint(pub.analyzed, measure.path) != row.certified_fingerprint
        )
    if not access.details(row):
        return base
    registered = {
        r.member_lineage: r for r in repository.by_model(session, row.tenant_id, row.model_id)
    }
    labels = {lineage: r.name for lineage, r in registered.items() if access.visible(r)}
    cube = pub.analyzed.cubes.get(measure.cube, {})
    binding = pub.analyzed.bindings.get(measure.cube) or {}
    base.additivity_inferred = measure.additivity  # type: ignore[assignment]
    base.value_type_inferred = _inferred_value_type(measure)  # type: ignore[assignment]
    base.formula = md.formula(pub.analyzed, measure, labels)
    base.binding = MetricBinding(
        model_name=pub.name,
        space_id=pub.space_id,
        release_id=pub.release_id,
        cube=str(cube.get("title") or measure.cube),
        member=measure.path,
        view=view_name,
        field=field,
        aggregation=measure.type,
        sql=measure.sql,
        filters=measure.filters,
        qualifiers=measure.qualifiers,
        format=measure.format,
        source={
            k: v
            for k, v in (binding if isinstance(binding, dict) else {}).items()
            if k in md.BINDING_KEYS and v
        },
        source_label=_source_label(session, binding),
    )
    base.parents = _refs(
        pub, [pub.analyzed.measures[p] for p in measure.parents], registered, access
    )
    base.children = _refs(pub, pub.analyzed.children(measure.path), registered, access)
    base.dimensions = [
        MetricDimension(**vars(d)) for d in md.dimensions(pub.analyzed, measure.path)
    ]
    return base


def revisions(session: Session, principal: Principal, metric_id: str) -> list[MetricRevisionOut]:

    access = Access(session, principal)
    row = _visible_row(session, access, metric_id)
    details = access.details(row)
    out = []
    for r in repository.list_revisions(session, metric_id, tenant_id=principal.tenant_id):
        snapshot = dict(r.snapshot or {})
        if not details and isinstance(snapshot.get("definition"), dict):
            snapshot.pop("definition")
        out.append(
            MetricRevisionOut(
                id=r.id,
                action=r.action,
                actor_id=r.actor_id,
                reason=r.reason or "",
                snapshot=snapshot,
                occurred_at=r.occurred_at,
            )
        )
    return out


def _source_label(session: Session, binding: Any) -> str:

    from contracts.semantic_model import CubeBinding
    from modules.semantic_models.service import _source_label as label

    try:
        return label(session, CubeBinding.model_validate(binding))
    except Exception:
        return ""


def definition_diff(session: Session, principal: Principal, metric_id: str) -> MetricDefinitionDiff:

    access = Access(session, principal)
    row = _visible_row(session, access, metric_id)
    last = repository.last_certification(session, row.id, row.tenant_id)
    if not access.details(row):
        return MetricDefinitionDiff(certified_at=last.occurred_at if last else None)
    pub = published(session, row.tenant_id, row.model_id)
    measure = pub.analyzed.by_lineage(row.member_lineage) if pub else None
    return MetricDefinitionDiff(
        certified=(last.snapshot or {}).get("definition") if last else None,
        current=md.definition(pub.analyzed, measure.path) if pub and measure else None,
        certified_at=last.occurred_at if last else None,
    )


def unregistered(
    session: Session, principal: Principal, model: str | None = None, space_id: str | None = None
) -> list[UnregisteredMeasure]:

    access = Access(session, principal)
    access.scoped(space_id)
    out: list[UnregisteredMeasure] = []
    for model_id in [model] if model else _published_models(session, principal.tenant_id):
        if not access.model(model_id, "use"):
            continue
        pub = published(session, principal.tenant_id, model_id)
        if pub is None or not access.reaches(pub.space_id):
            continue
        if space_id and pub.space_id not in (None, space_id):
            continue
        taken = {
            r.member_lineage for r in repository.by_model(session, principal.tenant_id, model_id)
        }
        for m in pub.analyzed.measures.values():
            exposed = pub.analyzed.exposed.get(m.path)
            if m.lineage in taken or not exposed:
                continue
            out.append(
                UnregisteredMeasure(
                    model_id=model_id,
                    model_name=pub.name,
                    member_lineage=m.lineage,
                    member=m.path,
                    view=exposed[0][0],
                    field=exposed[0][1],
                    title=m.title,
                    description=m.description,
                    unit=m.unit,
                    kind=m.kind,
                )
            )
    return out


def badges(
    session: Session, tenant_id: str, model_id: str, access: Access | None = None
) -> dict[tuple[str, str], MetricBadge]:

    rows = [
        r
        for r in repository.by_model(session, tenant_id, model_id)
        if access is None or access.visible(r)
    ]
    if not rows:
        return {}
    pub = published(session, tenant_id, model_id)
    if pub is None:
        return {}
    out: dict[tuple[str, str], MetricBadge] = {}
    for row in rows:
        measure = pub.analyzed.by_lineage(row.member_lineage)
        for view_name, field in pub.analyzed.exposed.get(measure.path, []) if measure else []:
            out[(view_name, field)] = MetricBadge(
                id=row.id,
                code=row.code,
                name=row.name,
                status=row.status,
                featured=row.featured,
            )
    return out


def _clash(session: Session, row: Metric, names: list[str]) -> Metric | None:

    keys = {repository.name_key(n) for n in names if n.strip()}
    scope = (
        []
        if row.space_id is None
        else [or_(Metric.space_id.is_(None), Metric.space_id == row.space_id)]
    )
    with session.no_autoflush:
        others = list(
            session.scalars(
                select(Metric).where(
                    Metric.tenant_id == row.tenant_id,
                    *scope,
                    Metric.status.in_(STANDARD),
                    Metric.id != row.id,
                    Metric.deleted_at.is_(None),
                )
            )
        )
    for other in others:
        if keys & {
            repository.name_key(n) for n in [other.name, other.name_en, *(other.alias or [])]
        }:
            return other
    return None


def _require_unique(session: Session, row: Metric) -> None:
    other = _clash(session, row, [row.name, row.name_en, *(row.alias or [])])
    if other is None:
        return
    if other.space_id is None:
        where = "平台级"
    elif other.space_id == row.space_id:
        where = "本空间"
    else:
        with session.no_autoflush:
            space = session.get(Space, other.space_id)
        where = f"空间「{space.name if space else other.space_id}」"
    raise ConflictError(
        f"{where}已认证的指标「{other.name}」（{other.id}）用了同一个名字、英文名或别名："
        "平台级的标准口径在每个空间里都看得到，同一个空间看得到的标准口径只能有一个。"
        "改名，或废弃其中一个并指向另一个",
        params={"metric_id": other.id, "name": other.name, "space_id": other.space_id},
    )


def _domain(access: Access, domain_id: str | None, space_id: str | None) -> None:

    if domain_id is None:
        return
    found = access.domains.get(domain_id)
    if found is None or not access.reaches(found.space_id):
        raise InvalidRequestError(f"主题不存在：{domain_id}")
    if found.space_id != space_id:
        raise InvalidRequestError(
            "平台级指标只能挂平台级主题"
            if space_id is None
            else f"主题「{found.name}」不在这个空间：空间里的指标只能挂本空间的主题"
        )


def _owners_in_space(
    session: Session, space_id: str | None, owner: str | None, tech: str | None
) -> None:

    if space_id is None:
        return
    members = _members(session, space_id)
    for label, user in (("负责人", owner), ("技术负责人", tech)):
        if user and user not in members:
            raise InvalidRequestError(f"{label}不是这个空间的成员：{user}")


def _same_scope(row: Metric, other: Metric, what: str) -> None:

    if other.space_id is not None and other.space_id != row.space_id:
        raise InvalidRequestError(f"{what}「{other.name}」不在这个空间：只能选本空间或平台级的指标")


COMPARE_LABEL = {"yoy": "同比", "mom": "环比"}


def _check_compare(session: Session, access: Access, row: Metric) -> None:

    if row.compare_type == "normal":
        if row.base_metric_id:
            raise InvalidRequestError("普通指标不能关联基础指标：先把类型改成同比或环比")
        return
    label = COMPARE_LABEL[row.compare_type]
    if not row.base_metric_id:
        raise InvalidRequestError(f"{label}指标要选它的基础指标（它是谁的{label}）")
    if row.base_metric_id == row.id:
        raise InvalidRequestError("基础指标不能是它自己")
    base = _visible_row(session, access, row.base_metric_id)
    _same_scope(row, base, "基础指标")
    if base.compare_type != "normal":
        raise InvalidRequestError(
            f"基础指标「{base.name}」本身是{COMPARE_LABEL[base.compare_type]}指标：请选普通指标"
        )


def _taken(session: Session, metric_id: str) -> bool:

    table = Metric.__table__
    return session.execute(select(table.c.id).where(table.c.id == metric_id)).first() is not None


def code_holder(session: Session, tenant_id: str, space_id: str | None, code: str) -> Metric | None:

    scope = Metric.space_id.is_(None) if space_id is None else Metric.space_id == space_id
    return session.scalar(
        select(Metric).where(
            Metric.tenant_id == tenant_id, scope, Metric.code == code, Metric.deleted_at.is_(None)
        )
    )


def allocate_id(session: Session, tenant_id: str, space_id: str | None, code: str) -> str:

    if not _taken(session, code):
        return code
    digest = hashlib.sha256(f"{tenant_id}\0{space_id or ''}".encode()).hexdigest()[:8]
    base = f"{code[:54]}__{digest}"
    candidate, n = base, 2
    while _taken(session, candidate):
        candidate, n = f"{code[:50]}__{digest}_{n}", n + 1
    return candidate


def _new_code(session: Session, tenant_id: str, space_id: str | None, name: str) -> str:
    return codes.make(
        codes.METRIC_PREFIX,
        name,
        lambda code: code_holder(session, tenant_id, space_id, code) is not None,
    )


def register(
    session: Session, principal: Principal, items: list[MetricCreate], reason: str = ""
) -> list[MetricView]:
    access = Access(session, principal)
    rows: list[Metric] = []
    for item in items:
        if not (principal.is_admin or access.model(item.model_id, "edit")):
            raise ForbiddenError(f"登记指标要有模型「{item.model_id}」的编辑权限")
        if session.scalar(
            select(Metric.id).where(
                Metric.tenant_id == principal.tenant_id,
                Metric.model_id == item.model_id,
                Metric.code_managed,
            )
        ):
            raise ConflictError(
                f"模型「{item.model_id}」的指标在代码仓库里维护：到「代码编辑」里加一条",
                code=ErrorCode.METRIC_CODE_MANAGED,
                params={"model_id": item.model_id},
            )
        pub = published(session, principal.tenant_id, item.model_id)
        measure = pub.analyzed.by_lineage(item.member_lineage) if pub else None
        if pub is None or measure is None:
            raise InvalidRequestError(
                f"模型「{item.model_id}」的线上版本里没有度量「{item.member_lineage}」"
            )
        _domain(access, item.domain_id, pub.space_id)

        _owners_in_space(session, pub.space_id, item.owner_id, item.tech_owner_id)
        exists = session.scalar(
            select(Metric.id).where(
                Metric.tenant_id == principal.tenant_id,
                Metric.model_id == item.model_id,
                Metric.member_lineage == item.member_lineage,
            )
        )
        if exists:
            raise ConflictError(
                f"度量「{measure.title}」已经登记成指标 {exists}", params={"metric_id": exists}
            )
        if item.id and code_holder(session, principal.tenant_id, pub.space_id, item.id):
            raise ConflictError(
                f"指标编码已被这个空间里的指标占用：{item.id}", params={"code": item.id}
            )
        fields = item.model_dump(exclude={"id", "model_id", "member_lineage"})
        fields["name_en"] = fields["name_en"].strip()
        code = item.id or _new_code(session, principal.tenant_id, pub.space_id, item.name)
        row = Metric(
            id=allocate_id(session, principal.tenant_id, pub.space_id, code),
            code=code,
            tenant_id=principal.tenant_id,
            model_id=item.model_id,
            space_id=pub.space_id,
            member_lineage=item.member_lineage,
            status="draft",
            created_by=principal.actor_id,
            name_key=repository.name_key(item.name),
            **fields,
        )
        if not row.owner_id:
            row.owner_id = principal.actor_id
        _check_compare(session, access, row)
        session.add(row)
        session.flush()
        repository.record(session, row, action="create", actor_id=principal.actor_id, reason=reason)
        rows.append(row)
    return [_view(session, access, r) for r in rows]


def patch(session: Session, principal: Principal, metric_id: str, body: MetricPatch) -> MetricView:
    access = Access(session, principal)
    row = _visible_row(session, access, metric_id)
    if row.code_managed:
        raise ConflictError(
            "这个指标的口径在代码仓库里维护（模型目录下的 metrics.yaml）：到「代码编辑」里改",
            code=ErrorCode.METRIC_CODE_MANAGED,
            params={"model_id": row.model_id},
        )
    if not access.edit(row):
        raise ForbiddenError(
            "已认证的指标只有负责人和这个主题的认证人能改口径"
            if row.status in STANDARD
            else "改口径要有模型的编辑权限"
        )

    changes = {
        k: v
        for k, v in body.model_dump(exclude_unset=True, exclude={"reason"}).items()
        if v is not None or k in NULLABLE
    }
    if "domain_id" in changes:
        _domain(access, changes["domain_id"], row.space_id)
        if row.status in STANDARD and not access.certify(changes["domain_id"], row.space_id):
            raise ForbiddenError("已认证的指标只能挪到你能认证的主题下")
    _owners_in_space(
        session,
        row.space_id,
        changes.get("owner_id") if changes.get("owner_id") != row.owner_id else None,
        changes.get("tech_owner_id") if changes.get("tech_owner_id") != row.tech_owner_id else None,
    )
    if changes.get("compare_type") == "normal" and "base_metric_id" not in changes:
        changes["base_metric_id"] = None
    if isinstance(changes.get("name_en"), str):
        changes["name_en"] = changes["name_en"].strip()
    for key, value in changes.items():
        setattr(row, key, value)
    _check_compare(session, access, row)
    row.name_key = repository.name_key(row.name)
    if row.status in STANDARD:
        _require_unique(session, row)
    repository.record(
        session, row, action="update", actor_id=principal.actor_id, reason=body.reason
    )
    try:
        session.flush()
    except IntegrityError:
        raise ConflictError("同一个空间里已有同名的标准指标") from None
    return _view(session, access, row)


def change_status(
    session: Session, principal: Principal, metric_id: str, body: MetricStatusChange
) -> MetricView:
    access = Access(session, principal)
    row = _visible_row(session, access, metric_id)
    if not access.certify(row.domain_id, row.space_id):
        raise ForbiddenError(
            "认证、降级、废弃只有这个主题的认证人能做"
            if row.domain_id
            else "没归到主题的空间指标只有空间管理者能认证"
            if row.space_id
            else "没归到主题的平台级指标只有租户管理员能认证"
        )
    if body.to not in TRANSITIONS[row.status]:
        raise InvalidRequestError(f"不能从「{row.status}」改成「{body.to}」")
    extra: dict[str, Any] = {}
    if body.to == "certified":
        pub = published(session, row.tenant_id, row.model_id)
        measure = pub.analyzed.by_lineage(row.member_lineage) if pub else None
        if pub is None or measure is None:
            raise InvalidRequestError("模型里找不到这个度量（已失联），不能认证")
        row.status = "certified"
        _require_unique(session, row)
        row.certified_by = principal.actor_id
        row.certified_at = datetime.now(timezone.utc)
        row.certified_fingerprint = md.fingerprint(pub.analyzed, measure.path)
        row.checked_release_id = pub.release_id
        row.replaced_by = None
        extra["definition"] = md.definition(pub.analyzed, measure.path)
    elif body.to == "deprecated":
        if body.replaced_by:
            target = _visible_row(session, access, body.replaced_by)
            if target.id == row.id:
                raise InvalidRequestError("不能改用它自己")
            _same_scope(row, target, "改用的指标")
        row.status = "deprecated"
        row.replaced_by = body.replaced_by
    else:
        row.status = body.to
        row.replaced_by = None
    if body.to != "certified":
        row.certified_by = row.certified_at = row.certified_fingerprint = None
    if body.to in ("draft", "deprecated"):
        row.featured = False
    repository.record(
        session, row, action="status", actor_id=principal.actor_id, reason=body.note, extra=extra
    )
    try:
        session.flush()
    except IntegrityError:
        raise ConflictError("同一个空间里已有同名的标准指标") from None
    return _view(session, access, row)


def set_featured(
    session: Session, principal: Principal, metric_id: str, body: MetricFeature
) -> MetricView:

    access = Access(session, principal)
    row = _visible_row(session, access, metric_id)
    if not access.certify(row.domain_id, row.space_id):
        raise ForbiddenError(
            "设为常用只有这个主题的认证人能做"
            if row.domain_id
            else "没归到主题的空间指标只有空间管理者能设为常用"
            if row.space_id
            else "没归到主题的平台级指标只有租户管理员能设为常用"
        )
    if body.featured and row.status not in STANDARD:
        raise InvalidRequestError("只有已认证（或待复核）的标准指标能设为常用")
    if row.featured != body.featured:
        row.featured = body.featured
        repository.record(
            session, row, action="featured", actor_id=principal.actor_id, reason=body.note
        )
        session.flush()
    return _view(session, access, row)


def handover(
    session: Session, principal: Principal, metric_id: str, body: MetricOwnerHandover
) -> MetricView:

    access = Access(session, principal)
    row = _visible_row(session, access, metric_id)
    if row.code_managed:
        raise ConflictError(
            "这个指标的负责人写在代码仓库里（模型目录下的 metrics.yaml）：到「代码编辑」里改 owner",
            code=ErrorCode.METRIC_CODE_MANAGED,
            params={"model_id": row.model_id},
        )
    if not access.handover(row):
        raise ForbiddenError(
            "交接负责人只有负责人本人、代管的人、原负责人的上级、空间管理者和租户管理员能做"
        )
    if not access.present(row.space_id, body.owner_id) or (
        row.space_id is not None and body.owner_id not in access.members(row.space_id)
    ):
        raise InvalidRequestError(
            f"新负责人要是这个空间的成员：{body.owner_id}"
            if row.space_id
            else f"新负责人不是本租户启用的账号：{body.owner_id}"
        )
    if body.owner_id != row.owner_id:
        previous = row.owner_id
        row.owner_id = body.owner_id
        reason = f"交接负责人：{previous or '（无）'} → {body.owner_id}"
        repository.record(
            session,
            row,
            action="update",
            actor_id=principal.actor_id,
            reason=f"{reason}；{body.note}" if body.note else reason,
        )
        session.flush()
    return _view(session, Access(session, principal), row)


def domains(
    session: Session, principal: Principal, space_id: str | None = None
) -> list[MetricDomainOut]:

    access = Access(session, principal)
    access.scoped(space_id)
    shown = [
        d
        for d in access.domains.values()
        if (d.space_id in (None, space_id) if space_id else access.reaches(d.space_id))
    ]
    ids = {d.id for d in shown}
    certifiers: dict[str, list[str]] = {}
    for c in session.scalars(
        select(MetricCertifier).where(
            MetricCertifier.tenant_id == principal.tenant_id, MetricCertifier.domain_id.in_(ids)
        )
    ):
        certifiers.setdefault(c.domain_id, []).append(c.user_id)
    names = _names(session, {u for users in certifiers.values() for u in users})
    counts: dict[str, int] = {}
    for row in session.scalars(
        select(Metric).where(
            Metric.tenant_id == principal.tenant_id,
            Metric.deleted_at.is_(None),
            Metric.domain_id.in_(ids),
        )
    ):
        if row.domain_id and access.visible(row):
            counts[row.domain_id] = counts.get(row.domain_id, 0) + 1
    return [
        MetricDomainOut(
            id=d.id,
            parent_id=d.parent_id,
            name=d.name,
            position=d.position,
            space_id=d.space_id,
            certifiers=sorted(certifiers.get(d.id, [])),
            certifier_names={u: names.get(u, u) for u in certifiers.get(d.id, [])},
            count=counts.get(d.id, 0),
            mine=principal.is_admin or d.id in access.mine,
        )
        for d in sorted(shown, key=lambda d: (d.space_id or "", d.position, d.name))
    ]


def _members(session: Session, space_id: str) -> set[str]:

    space = session.get(Space, space_id)
    owner = {space.owner_id} if space is not None else set()
    return owner | set(
        session.scalars(select(SpaceMember.user_id).where(SpaceMember.space_id == space_id))
    )


def save_domains(
    session: Session, principal: Principal, body: MetricDomainSave, space_id: str | None = None
) -> list[MetricDomainOut]:

    if space_id is None:
        if not principal.is_admin:
            raise ForbiddenError("平台级主题和认证人由租户管理员维护")
    else:
        require_space(session, principal, space_id, "members.manage", write=True)
    tenant = principal.tenant_id
    existing = {
        d.id: d
        for d in session.scalars(
            select(MetricDomain).where(
                MetricDomain.tenant_id == tenant,
                MetricDomain.space_id.is_(None)
                if space_id is None
                else MetricDomain.space_id == space_id,
            )
        )
    }
    wanted = {u for d in body.domains for u in d.certifiers}
    users = set(
        session.scalars(
            select(AppUser.id).where(AppUser.tenant_id == tenant, AppUser.id.in_(wanted))
        )
    )
    if space_id is not None:
        users &= _members(session, space_id)
    kept: dict[str, MetricDomain] = {}
    for node in body.domains:
        if node.id and node.id not in existing:
            raise InvalidRequestError(f"主题不存在：{node.id}")
    ids = {node.id for node in body.domains if node.id}
    for node in body.domains:
        if node.parent_id and node.parent_id not in ids:
            raise InvalidRequestError("上级主题要在同一次保存里")

        parent = (
            next((n for n in body.domains if n.id == node.parent_id), None)
            if node.parent_id
            else None
        )
        if parent is not None and parent.parent_id:
            raise InvalidRequestError("主题最多两层")
        missing = set(node.certifiers) - users
        if missing:
            raise InvalidRequestError(
                f"认证人不是这个空间的成员：{'、'.join(sorted(missing))}"
                if space_id is not None
                else f"认证人不是本租户的账号：{'、'.join(sorted(missing))}"
            )
    for node in body.domains:
        row = existing.get(node.id) if node.id else None
        if row is None:
            row = MetricDomain(tenant_id=tenant, space_id=space_id)
            session.add(row)
        row.name, row.position, row.parent_id = node.name, node.position, node.parent_id
        session.flush()
        kept[row.id] = row
        node.id = row.id
    for gone in set(existing) - set(kept):
        session.delete(existing[gone])
    session.flush()
    session.execute(delete(MetricCertifier).where(MetricCertifier.domain_id.in_(set(kept))))
    for node in body.domains:
        for user in sorted(set(node.certifiers)):
            session.add(MetricCertifier(domain_id=node.id, user_id=user, tenant_id=tenant))
    session.flush()
    return domains(session, principal, space_id)


def people(
    session: Session, principal: Principal, q: str, space_id: str | None = None
) -> list[SpacePerson]:

    if not q.strip():
        return []
    among = directory_people.visible_to(session, principal.actor_id)
    if space_id is not None:
        require_space(session, principal, space_id)
        members = _members(session, space_id)
        among = members if among is None else among & members

    return [
        SpacePerson(user_id=p.user_id, display_name=p.display_name)
        for p in directory_people.search(session, principal.tenant_id, q, limit=20, among=among)
    ]


def usage(session: Session, principal: Principal, metric_id: str) -> MetricUsage:

    access = Access(session, principal)
    row = _visible_row(session, access, metric_id)
    pub = published(session, row.tenant_id, row.model_id)
    measure = pub.analyzed.by_lineage(row.member_lineage) if pub else None
    if pub is None or measure is None:
        return MetricUsage(reports=[])
    wanted = {f"{v}_{f}" for v, f in pub.analyzed.exposed.get(measure.path, [])}
    reports: list[MetricUsageReport] = []
    hidden = 0
    for use in impact.reports_using(session, row.tenant_id, [row.model_id]):
        if use.environment_id is not None:
            continue
        charts = 0
        for chart in use.charts:
            query = ((chart.document.get("config") or {}).get("metricQuery")) or {}
            if wanted & set(query.get("metrics") or []):
                charts += 1
        if not charts:
            continue
        if has_resource(session, principal, "report", use.id, "view"):
            reports.append(
                MetricUsageReport(
                    id=use.id, kind=use.kind, name=use.name, space_id=use.space_id, charts=charts
                )
            )
        else:
            hidden += 1
    return MetricUsage(reports=reports, hidden=hidden)


def review_changed(session: Session) -> int:

    pending = session.execute(
        select(Metric.__table__.c.id, Metric.__table__.c.tenant_id)
        .select_from(
            Metric.__table__.join(
                SemanticModel.__table__,
                SemanticModel.__table__.c.id == Metric.__table__.c.model_id,
                isouter=True,
            )
        )
        .where(
            Metric.__table__.c.status == "certified",
            Metric.__table__.c.deleted_at.is_(None),
            or_(
                SemanticModel.__table__.c.published_release_id.is_(None),
                SemanticModel.__table__.c.published_release_id
                != Metric.__table__.c.checked_release_id,
                Metric.__table__.c.checked_release_id.is_(None),
            ),
        )
    ).all()
    flagged = 0
    for metric_id, tenant_id in pending:
        session.info["tenant_id"] = tenant_id
        try:
            flagged += _review(session, metric_id, tenant_id)
            session.commit()
        except Exception:
            session.rollback()
            log.exception("指标复核失败 metric=%s", metric_id)
        finally:
            session.info.pop("tenant_id", None)
    return flagged


def _release_model(session: Session, model_id: str, release_id: str | None) -> md.Model | None:

    release = (
        session.scalar(select(SemanticModelRelease).where(SemanticModelRelease.id == release_id))
        if release_id
        else None
    )
    model = session.get(SemanticModel, model_id)
    if release is None or model is None:
        return None
    try:
        definition = registry.fetch(session, release.artifact_id).definition
    except AppError:
        return None
    return md.analyze(
        definition.get("native"),
        (model.draft or {}).get("lineage") or {},
        definition.get("bindings"),
    )


def _review(session: Session, metric_id: str, tenant_id: str) -> int:
    row = session.get(Metric, metric_id, with_for_update=True, populate_existing=True)
    if row is None or row.status != "certified":
        return 0
    pub = published(session, tenant_id, row.model_id)
    measure = pub.analyzed.by_lineage(row.member_lineage) if pub else None
    current = md.fingerprint(pub.analyzed, measure.path) if pub and measure else None
    previous = _release_model(session, row.model_id, row.checked_release_id)
    row.checked_release_id = pub.release_id if pub else None
    if current == row.certified_fingerprint:
        return 0
    flagged = 0
    queue = [(row, "模型上线后定义变了，等认证人复核" if current else "模型里找不到这个度量了")]
    seen: set[str] = set()
    while queue:
        target, reason = queue.pop()
        if target.id in seen:
            continue
        seen.add(target.id)
        target.status = "review"
        if pub:
            target.checked_release_id = pub.release_id
        repository.record(session, target, action="status", actor_id="system", reason=reason)
        flagged += 1

        children: set[str] = set()
        for tree in (pub.analyzed if pub else None, previous):
            found = tree.by_lineage(target.member_lineage) if tree else None
            if tree and found:
                children |= {m.lineage for m in tree.children(found.path)}
        if children:
            for child in repository.by_model(session, tenant_id, target.model_id):
                if child.member_lineage in children and child.status == "certified":
                    queue.append((child, f"上级指标「{target.name}」的定义变了"))
    session.flush()
    return flagged
