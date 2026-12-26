from __future__ import annotations

import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer

from contracts.errors import ConflictError, ForbiddenError, InvalidRequestError, NotFoundError
from contracts.portal import (
    MAX_PINS,
    MAX_SECTION_DEPTH,
    AudienceEntry,
    PortalAudienceCheck,
    PortalAudienceCheckIn,
    PortalAudienceOptions,
    PortalBlockedReport,
    PortalForest,
    PortalFromFolders,
    PortalHit,
    PortalHome,
    PortalItemView,
    PortalMarkSave,
    PortalMove,
    PortalNode,
    PortalNodeCreate,
    PortalNodePatch,
    PortalOption,
    PortalPerson,
    PortalReportInfo,
    PortalReportRef,
    PortalSearch,
    PortalTree,
)
from core import edition
from db.authorization_models import (
    ResourceGrant,
    ResourcePolicy,
    SpaceGroup,
    SpaceGroupMember,
    SpaceGroupRole,
    SpaceMemberRole,
    SpaceRole,
)
from db.models import SemanticModel
from db.portal_models import PortalNode as Node
from db.portal_models import UserReportMark
from db.report_access_models import ReportAccessLog
from db.report_models import LibraryEntry
from db.space_models import Space, SpaceMember, SpacePerson
from modules.codebase.codecs import report_id
from modules.governance import authorization as authz
from modules.governance.audit import record
from modules.governance.spaces import permissions, reachable_ids, require_space
from modules.governance.tokens import Principal

CAPABILITY = "portal.edit"
FEATURE = "portal_pro"
RECENT = 20
NEW_DAYS = 7


GroupResolver = Callable[[Session, str, str], set[str]]
_group_resolver: GroupResolver | None = None


def set_group_resolver(resolver: GroupResolver | None) -> None:
    global _group_resolver
    _group_resolver = resolver


@dataclass
class Roster:
    space: Space
    members: set[str]
    roles: dict[str, set[str]]
    names: dict[str, str]
    groups: dict[str, set[str]] = field(default_factory=dict)

    @classmethod
    def load(cls, session: Session, space: Space) -> Roster:
        members = set(
            session.scalars(select(SpaceMember.user_id).where(SpaceMember.space_id == space.id))
        ) | {space.owner_id}
        roles: dict[str, set[str]] = {}
        for uid, rid in session.execute(
            select(SpaceMemberRole.user_id, SpaceMemberRole.role_id).where(
                SpaceMemberRole.space_id == space.id
            )
        ):
            roles.setdefault(uid, set()).add(rid)
        group_roles: dict[str, set[str]] = {}
        for gid, rid in session.execute(
            select(SpaceGroupRole.group_id, SpaceGroupRole.role_id).where(
                SpaceGroupRole.space_id == space.id
            )
        ):
            group_roles.setdefault(gid, set()).add(rid)
        for uid, gid in session.execute(
            select(SpaceGroupMember.user_id, SpaceGroupMember.group_id).where(
                SpaceGroupMember.space_id == space.id
            )
        ):
            roles.setdefault(uid, set()).update(group_roles.get(gid, set()))
        names: dict[str, str] = dict(
            session.execute(  # type: ignore[arg-type]
                select(SpacePerson.user_id, SpacePerson.display_name).where(
                    SpacePerson.tenant_id == space.tenant_id, SpacePerson.user_id.in_(members)
                )
            ).all()
        )
        return cls(space, members, roles, names)

    def name(self, uid: str) -> str:
        return self.names.get(uid) or uid

    def group(self, session: Session, gid: str) -> set[str]:
        if gid not in self.groups:
            resolver = _group_resolver
            self.groups[gid] = resolver(session, self.space.id, gid) if resolver else set()
        return self.groups[gid]

    def expand(self, session: Session, audience: Iterable[dict[str, Any]]) -> set[str]:
        people: set[str] = set()
        for entry in audience:
            kind, sid = entry.get("type"), entry.get("id", "")
            if kind == "everyone":
                people |= self.members
            elif kind == "role":
                people |= {uid for uid, rids in self.roles.items() if sid in rids}
            elif kind == "user":
                people |= {sid} & self.members
            elif kind == "group":
                people |= self.group(session, sid) & self.members
        return people & self.members


def _path(node: Node, by_id: dict[str, Node]) -> list[Node]:

    chain: list[Node] = []
    current: Node | None = node
    while current is not None and len(chain) <= MAX_SECTION_DEPTH + 1:
        chain.append(current)
        current = by_id.get(current.parent_id) if current.parent_id else None
    return list(reversed(chain))


def _people(session: Session, roster: Roster, chain: list[Node]) -> set[str]:

    people = set(roster.members)
    for node in chain:
        if node.audience is not None:
            people &= roster.expand(session, node.audience)
    return people


@dataclass
class Space_Tree:  # noqa: N801
    space: Space
    roster: Roster
    nodes: list[Node]
    by_id: dict[str, Node]
    reports: dict[str, LibraryEntry]
    owner_names: dict[str, str]
    maintain: bool
    sees_all: bool

    def visible(self, session: Session, uid: str, node: Node) -> bool:
        if self.sees_all:
            return True
        chain = _path(node, self.by_id)
        if chain[0].parent_id is not None:
            return False
        if uid not in _people(session, self.roster, chain):
            return False
        return node.kind == "section" or self.live(node)

    def live(self, node: Node) -> bool:
        row = self.reports.get((node.ref or {}).get("file_id", ""))
        return row is not None and row.deleted_at is None and row.environment_id is None


def _load(session: Session, principal: Principal, space: Space, *, all_nodes: bool) -> Space_Tree:
    nodes = list(
        session.scalars(
            select(Node)
            .where(Node.space_id == space.id)
            .order_by(Node.parent_id.nulls_first(), Node.position, Node.created_at)
        )
    )
    files = [n.ref["file_id"] for n in nodes if n.kind == "item" and n.ref]
    reports = {
        row.id: row
        for row in session.scalars(
            select(LibraryEntry)
            .options(defer(LibraryEntry.document))
            .where(LibraryEntry.id.in_(files), LibraryEntry.space_id == space.id)
        )
    }
    owners = {r.created_by for r in reports.values()}
    owner_names: dict[str, str] = dict(
        session.execute(  # type: ignore[arg-type]
            select(SpacePerson.user_id, SpacePerson.display_name).where(
                SpacePerson.tenant_id == space.tenant_id, SpacePerson.user_id.in_(owners)
            )
        ).all()
    )
    maintain = CAPABILITY in permissions(session, principal, space)
    return Space_Tree(
        space,
        Roster.load(session, space),
        nodes,
        {n.id: n for n in nodes},
        reports,
        owner_names,
        maintain,
        sees_all=authz.acts_as_owner(principal, space) or (all_nodes and maintain),
    )


def _marks(session: Session, principal: Principal) -> dict[str, set[str]]:
    out: dict[str, set[str]] = {}
    for node_id, kind in session.execute(
        select(UserReportMark.node_id, UserReportMark.kind).where(
            UserReportMark.user_id == principal.actor_id
        )
    ):
        out.setdefault(node_id, set()).add(kind)
    return out


def _out(tree: Space_Tree, node: Node, marks: dict[str, set[str]]) -> PortalNode:
    report = None
    title = node.title
    if node.kind == "item" and node.ref:
        row = tree.reports.get(node.ref.get("file_id", ""))
        report = PortalReportInfo(
            file_id=node.ref.get("file_id", ""),
            kind=row.kind if row else "",
            name=row.name if row else "",
            owner_id=row.created_by if row else "",
            owner_name=(tree.owner_names.get(row.created_by) or row.created_by) if row else "",
            updated_at=row.updated_at if row else None,
            live=tree.live(node),
            shared=bool(row and row.source_file_id),
        )
        title = node.title or report.name or node.ref.get("file_id", "")
    mine = marks.get(node.id, set())
    return PortalNode(
        id=node.id,
        space_id=node.space_id,
        parent_id=node.parent_id,
        kind=node.kind,
        position=node.position,
        title=title,
        note=node.note,
        own_title=node.title,
        ref=PortalReportRef.model_validate(node.ref) if node.ref else None,
        audience=[AudienceEntry.model_validate(a) for a in node.audience]
        if node.audience is not None
        else None,
        revision=node.revision,
        report=report,
        unreachable=node.unreachable if tree.maintain else 0,
        created_at=node.created_at,
        favorite="favorite" in mine,
        pinned="pinned" in mine,
    )


def _tree_out(
    session: Session, principal: Principal, tree: Space_Tree, marks: dict[str, set[str]]
) -> PortalTree:
    return PortalTree(
        space_id=tree.space.id,
        space_name=tree.space.name,
        can_maintain=tree.maintain and not tree.space.archived,
        nodes=[
            _out(tree, n, marks) for n in tree.nodes if tree.visible(session, principal.actor_id, n)
        ],
    )


def tree(
    session: Session, principal: Principal, sid: str, *, all_nodes: bool = False
) -> PortalTree:
    space = require_space(session, principal, sid)
    loaded = _load(session, principal, space, all_nodes=all_nodes)
    return _tree_out(session, principal, loaded, _marks(session, principal))


def _my_trees(
    session: Session,
    principal: Principal,
    *,
    all_nodes: bool = False,
    space_id: str | None = None,
) -> list[Space_Tree]:

    ids = reachable_ids(session, principal)
    if space_id is not None:
        ids &= {space_id}
    with_nodes = set(
        session.scalars(select(Node.space_id).where(Node.space_id.in_(ids)).distinct())
    )
    spaces = session.scalars(
        select(Space)
        .where(Space.id.in_(with_nodes), Space.tenant_id == principal.tenant_id)
        .order_by(Space.kind, Space.name, Space.id)
    )
    return [_load(session, principal, s, all_nodes=all_nodes) for s in spaces]


def forest(session: Session, principal: Principal, space_id: str | None = None) -> PortalForest:

    marks = _marks(session, principal)
    trees = [
        _tree_out(session, principal, t, marks)
        for t in _my_trees(session, principal, space_id=space_id)
    ]
    return PortalForest(spaces=[t for t in trees if t.nodes])


def _hit(tree: Space_Tree, node: Node, marks: dict[str, set[str]]) -> PortalHit:
    chain = _path(node, tree.by_id)
    return PortalHit(
        node=_out(tree, node, marks),
        space_name=tree.space.name,
        path=[n.title for n in chain[:-1]],
    )


def _visible_items(
    session: Session, principal: Principal, trees: list[Space_Tree]
) -> list[tuple[Space_Tree, Node]]:
    return [
        (t, n)
        for t in trees
        for n in t.nodes
        if n.kind == "item" and t.live(n) and t.visible(session, principal.actor_id, n)
    ]


def home(session: Session, principal: Principal, space_id: str | None = None) -> PortalHome:
    trees = _my_trees(session, principal, space_id=space_id)
    marks = _marks(session, principal)
    items = _visible_items(session, principal, trees)
    by_file: dict[str, tuple[Space_Tree, Node]] = {}
    for t, n in items:
        by_file.setdefault(n.ref["file_id"], (t, n))  # type: ignore[index]
    recent_files: list[str] = []
    for (file_id,) in session.execute(
        select(ReportAccessLog.file_id)
        .where(
            ReportAccessLog.tenant_id == principal.tenant_id,
            ReportAccessLog.actor_id == principal.actor_id,
            ReportAccessLog.channel == "app",
        )
        .order_by(ReportAccessLog.occurred_at.desc())
        .limit(200)
    ):
        if file_id not in recent_files and file_id in by_file:
            recent_files.append(file_id)
        if len(recent_files) >= RECENT:
            break
    since = datetime.now(timezone.utc) - timedelta(days=NEW_DAYS)
    fresh = sorted(
        ((t, n) for t, n in items if n.created_at and n.created_at >= since),
        key=lambda pair: pair[1].created_at,
        reverse=True,
    )

    def marked(kind: str) -> list[PortalHit]:
        rows = [(t, n) for t, n in items if kind in marks.get(n.id, set())]
        return [_hit(t, n, marks) for t, n in rows]

    seen: set[str] = set()
    mine = []
    for t, n in items:
        row = t.reports.get((n.ref or {}).get("file_id", ""))
        if row is not None and row.created_by == principal.actor_id and row.id not in seen:
            seen.add(row.id)
            mine.append(_hit(t, n, marks))
    return PortalHome(
        recent=[_hit(*by_file[f], marks) for f in recent_files],
        mine=mine[:50],
        favorites=marked("favorite"),
        pinned=sorted(marked("pinned"), key=lambda h: h.node.title),
        new=[_hit(t, n, marks) for t, n in fresh[:10]],
        report_count=len({n.ref["file_id"] for _, n in items if n.ref}),
        space_count=len({t.space.id for t, _ in items}),
    )


def search(
    session: Session,
    principal: Principal,
    q: str,
    limit: int = 20,
    space_id: str | None = None,
) -> PortalSearch:
    needle = q.strip().casefold()
    trees = _my_trees(session, principal, space_id=space_id)
    marks = _marks(session, principal)
    items: list[PortalHit] = []
    sections: list[PortalHit] = []
    for t in trees:
        for n in t.nodes:
            if not t.visible(session, principal.actor_id, n) or (
                n.kind == "item" and not t.live(n)
            ):
                continue
            hit = _hit(t, n, marks)
            haystack = " ".join(
                [hit.node.title, hit.node.note, hit.node.report.name if hit.node.report else ""]
                + hit.path
            ).casefold()
            if needle and needle not in haystack:
                continue
            (items if n.kind == "item" else sections).append(hit)

    if not needle:
        items = [h for h in items if h.node.favorite or h.node.pinned]
        sections = []
    items.sort(key=lambda h: (not (h.node.favorite or h.node.pinned), h.node.title))
    return PortalSearch(items=items[:limit], sections=sections[: max(limit // 2, 5)])


def item(session: Session, principal: Principal, node_id: str) -> PortalItemView:
    node = session.get(Node, node_id)
    missing = NotFoundError("条目不存在或你看不到")
    if (
        node is None
        or node.kind != "item"
        or node.space_id not in reachable_ids(session, principal)
    ):
        raise missing
    space = session.get(Space, node.space_id)
    assert space is not None
    loaded = _load(session, principal, space, all_nodes=True)
    marks = _marks(session, principal)
    current = loaded.by_id[node.id]
    me = principal.actor_id
    if not loaded.visible(session, me, current) and not loaded.maintain:
        raise missing
    if not loaded.live(current) and not loaded.maintain:
        raise missing
    siblings = [
        _out(loaded, n, marks)
        for n in loaded.nodes
        if n.parent_id == node.parent_id
        and n.kind == "item"
        and loaded.live(n)
        and (loaded.visible(session, me, n) or loaded.maintain)
    ]
    return PortalItemView(
        hit=_hit(loaded, current, marks),
        siblings=siblings,
        can_maintain=loaded.maintain and not space.archived,
    )


def _maintainer(session: Session, principal: Principal, sid: str) -> Space:
    return require_space(session, principal, sid, CAPABILITY, write=True)


def _locked_nodes(session: Session, sid: str) -> dict[str, Node]:

    return {
        n.id: n
        for n in session.scalars(
            select(Node).where(Node.space_id == sid).order_by(Node.position).with_for_update()
        )
    }


def _depth(node_id: str | None, by_id: dict[str, Node]) -> int:
    depth = 0
    while node_id:
        depth += 1
        node_id = by_id[node_id].parent_id if node_id in by_id else None
    return depth


def _subtree_height(node: Node, by_id: dict[str, Node]) -> int:

    children = [n for n in by_id.values() if n.parent_id == node.id and n.kind == "section"]
    return 1 + max((_subtree_height(c, by_id) for c in children), default=0)


def _check_parent(
    kind: str, parent_id: str | None, by_id: dict[str, Node], height: int = 1
) -> None:
    if parent_id is None:
        if kind == "item":
            raise InvalidRequestError("报表要放在某个栏目里")
        return
    parent = by_id.get(parent_id)
    if parent is None or parent.kind != "section":
        raise InvalidRequestError("上级栏目不存在")
    if kind == "section" and _depth(parent_id, by_id) + height > MAX_SECTION_DEPTH:
        raise InvalidRequestError(f"栏目最多 {MAX_SECTION_DEPTH} 层")


def _check_audience(
    session: Session,
    roster: Roster,
    audience: list[AudienceEntry] | None,
    parent_chain: list[Node],
    before: list[dict[str, Any]] | None,
) -> list[dict[str, Any]] | None:

    if audience is None:
        return None
    if not audience:
        raise InvalidRequestError("受众不能为空；要继承上级请选“继承上级”")
    sid = roster.space.id
    old_groups = {a.get("id") for a in before or [] if a.get("type") == "group"}
    for entry in audience:
        if entry.type == "role" and session.get(SpaceRole, (sid, entry.id)) is None:
            raise InvalidRequestError("角色不存在或不属于这个空间")
        if entry.type == "user" and entry.id not in roster.members:
            raise InvalidRequestError("只能选这个空间的成员")
        if entry.type == "group":
            if session.get(SpaceGroup, (sid, entry.id)) is None:
                raise InvalidRequestError("用户组不存在或不属于这个空间")

            if entry.id not in old_groups:
                edition.require(session, FEATURE)
    stored = [e.model_dump() for e in audience]
    if not roster.expand(session, stored) <= _people(session, roster, parent_chain):
        raise InvalidRequestError("只能比上级栏目更窄：有人在这里看得到、在上级却看不到")
    return stored


def _report_row(session: Session, space: Space, ref: PortalReportRef) -> LibraryEntry:
    if not ref.file_id:
        ref.file_id = report_id(space.id, ref.kind, ref.code)
    row = session.get(LibraryEntry, ref.file_id)

    if (
        row is None
        or row.space_id != space.id
        or row.kind == "folder"
        or row.environment_id is not None
        or row.deleted_at is not None
    ):
        raise InvalidRequestError("报表不存在，或不在这个空间里（别的空间的报表要先分享到这里）")
    return row


def _models_of(row: LibraryEntry) -> set[str]:
    doc = row.document or {}
    ids = set()
    model = ((doc.get("binding") or {}).get("model") or {}).get("id")
    if model:
        ids.add(model)
    for chart in ((doc.get("config") or {}).get("charts") or {}).values():
        model = (((chart or {}).get("binding") or {}).get("model") or {}).get("id")
        if model:
            ids.add(model)
    return ids


def _allowed(explanations: list[Any], action: str) -> bool:
    return any(d.action == action and d.allowed for d in explanations)


def _check_report(
    session: Session,
    principal: Principal,
    space: Space,
    roster: Roster,
    row: LibraryEntry,
    people: set[str],
) -> PortalBlockedReport:
    ctx = authz.Evaluation.load(session, principal, space)
    models = [
        m
        for m in session.scalars(select(SemanticModel).where(SemanticModel.id.in_(_models_of(row))))
        if m.space_id == space.id
    ]
    resources: list[tuple[Any, Any]] = [("report", row), *[("model", m) for m in models]]
    access = authz.people_access(session, ctx, resources)
    blocked, model_blocked = [], []
    for uid in sorted(people):
        mine = access.get(uid)
        if mine is None or not _allowed(mine[("report", row.id)], "view"):
            blocked.append(PortalPerson(user_id=uid, name=roster.name(uid)))
        elif any(not _allowed(mine[("model", m.id)], "use") for m in models):
            model_blocked.append(PortalPerson(user_id=uid, name=roster.name(uid)))
    own = ctx.explain("report", row)
    return PortalBlockedReport(
        file_id=row.id,
        name=row.name,
        blocked=blocked,
        can_grant=not row.source_file_id and _allowed(own, "share"),
        model_blocked=model_blocked,
        models=[(m.draft or {}).get("name") or m.id for m in models],
    )


def _audit_check(
    session: Session,
    principal: Principal,
    space: Space,
    roster: Roster,
    by_id: dict[str, Node],
    targets: list[tuple[LibraryEntry, list[Node]]],
) -> PortalAudienceCheck:

    reports, size = [], 0
    for row, chain in targets:
        people = _people(session, roster, chain)
        size = max(size, len(people))
        result = _check_report(session, principal, space, roster, row, people)
        if result.blocked or result.model_blocked:
            reports.append(result)
    return PortalAudienceCheck(
        ok=not any(r.blocked for r in reports), audience_size=size, reports=reports
    )


def _grant_view(
    session: Session, principal: Principal, space: Space, row: LibraryEntry, users: list[str]
) -> None:

    ctx = authz.Evaluation.load(session, principal, space)
    if row.source_file_id or not _allowed(ctx.explain("report", row), "share"):
        raise ForbiddenError("你没有这份报表的分享权限，不能替别人加查看权限")
    policy = session.get(ResourcePolicy, (space.id, "report", row.id))
    if policy is None:
        policy = ResourcePolicy(space_id=space.id, kind="report", resource_id=row.id, revision=0)
        session.add(policy)
        session.flush()
    for uid in users:
        grant = session.get(
            ResourceGrant, (space.id, "report", row.id, "user", uid, "allow", "self")
        )
        if grant is None:
            session.add(
                ResourceGrant(
                    space_id=space.id,
                    kind="report",
                    resource_id=row.id,
                    subject_type="user",
                    subject_id=uid,
                    effect="allow",
                    apply_to="self",
                    actions=["view"],
                )
            )
        elif "view" not in grant.actions:
            grant.actions = sorted({*grant.actions, "view"})
    policy.revision += 1
    record(
        session,
        actor=principal,
        action="portal.grant_view",
        resource=row.id,
        detail={"tenant_id": principal.tenant_id, "space_id": space.id, "users": users},
    )
    session.flush()

    authz._forget(session)


def _settle(
    session: Session,
    principal: Principal,
    space: Space,
    roster: Roster,
    by_id: dict[str, Node],
    targets: list[tuple[LibraryEntry, list[Node]]],
    *,
    grant_view: bool,
    accept: bool,
) -> dict[str, int]:

    check = _audit_check(session, principal, space, roster, by_id, targets)
    if check.ok:
        return {}
    if not (grant_view or accept):
        raise ConflictError(
            "有人看得到这个条目、但打不开报表",
            params={"check": check.model_dump(mode="json")},
        )
    if grant_view:
        for report in check.reports:
            if report.blocked:
                row = next(r for r, _ in targets if r.id == report.file_id)
                _grant_view(session, principal, space, row, [p.user_id for p in report.blocked])
        check = _audit_check(session, principal, space, roster, by_id, targets)
    return {r.file_id: len(r.blocked) for r in check.reports}


def _require_shareable(
    session: Session, principal: Principal, space: Space, row: LibraryEntry
) -> None:

    own = authz.Evaluation.load(session, principal, space).explain("report", row)
    if not _allowed(own, "view" if row.source_file_id else "share"):
        raise ForbiddenError("加进栏目要有这份报表的分享权限")


def _renumber(siblings: list[Node]) -> None:
    for index, node in enumerate(siblings):
        node.position = index


def _siblings(
    by_id: dict[str, Node], parent_id: str | None, exclude: str | None = None
) -> list[Node]:
    return sorted(
        (n for n in by_id.values() if n.parent_id == parent_id and n.id != exclude),
        key=lambda n: (n.position, n.created_at or datetime.min.replace(tzinfo=timezone.utc)),
    )


def _audit(session: Session, principal: Principal, action: str, node: Node, **detail: Any) -> None:
    record(
        session,
        actor=principal,
        action=f"portal.{action}",
        resource=node.id,
        detail={"tenant_id": principal.tenant_id, "space_id": node.space_id, **detail},
    )


def audience_options(session: Session, principal: Principal, sid: str) -> PortalAudienceOptions:

    space = require_space(session, principal, sid, CAPABILITY)
    roster = Roster.load(session, space)
    enabled = _group_resolver is not None and edition.has(session, FEATURE)
    return PortalAudienceOptions(
        roles=[
            PortalOption(id=r.id, name=r.name)
            for r in session.scalars(
                select(SpaceRole).where(SpaceRole.space_id == sid).order_by(SpaceRole.name)
            )
        ],
        people=sorted(
            (PortalOption(id=uid, name=roster.name(uid)) for uid in roster.members),
            key=lambda o: o.name,
        ),
        groups=[
            PortalOption(id=g.id, name=g.name)
            for g in session.scalars(
                select(SpaceGroup).where(SpaceGroup.space_id == sid).order_by(SpaceGroup.name)
            )
        ]
        if enabled
        else [],
        groups_enabled=enabled,
    )


def check(
    session: Session, principal: Principal, sid: str, body: PortalAudienceCheckIn
) -> PortalAudienceCheck:
    space = _maintainer(session, principal, sid)
    by_id = {n.id: n for n in session.scalars(select(Node).where(Node.space_id == sid))}
    roster = Roster.load(session, space)
    return _audit_check(
        session, principal, space, roster, by_id, _targets(session, space, by_id, body)
    )


def _targets(
    session: Session, space: Space, by_id: dict[str, Node], body: PortalAudienceCheckIn
) -> list[tuple[LibraryEntry, list[Node]]]:

    if body.node_id:
        node = by_id.get(body.node_id)
        if node is None:
            raise NotFoundError("栏目不存在")
        probe = Node(
            id=node.id,
            parent_id=node.parent_id,
            kind=node.kind,
            audience=[a.model_dump() for a in body.audience] if body.audience is not None else None,
        )
        patched = {**by_id, node.id: probe}
        items = [
            n
            for n in by_id.values()
            if n.kind == "item" and node.id in {c.id for c in _path(n, patched)}
        ]
        out = []
        for n in items:
            row = session.get(LibraryEntry, (n.ref or {}).get("file_id", ""))
            if row is not None and row.deleted_at is None:
                out.append((row, _path(patched.get(n.id, n), patched)))
        return out
    if body.ref is None:
        raise InvalidRequestError("要检查的报表没给")
    row = _report_row(session, space, body.ref)
    parent_chain = _path(by_id[body.parent_id], by_id) if body.parent_id in by_id else []
    probe = Node(
        id="",
        kind="item",
        audience=[a.model_dump() for a in body.audience] if body.audience is not None else None,
    )
    return [(row, [*parent_chain, probe])]


def create(
    session: Session, principal: Principal, sid: str, body: PortalNodeCreate
) -> PortalNode | PortalAudienceCheck:
    space = _maintainer(session, principal, sid)
    by_id = _locked_nodes(session, sid)
    _check_parent(body.kind, body.parent_id, by_id)
    roster = Roster.load(session, space)
    parent_chain = _path(by_id[body.parent_id], by_id) if body.parent_id else []
    audience = _check_audience(session, roster, body.audience, parent_chain, None)
    row = None
    if body.kind == "item":
        assert body.ref is not None
        row = _report_row(session, space, body.ref)
        _require_shareable(session, principal, space, row)
    node = Node(
        id=str(uuid.uuid4()),
        tenant_id=principal.tenant_id,
        space_id=sid,
        parent_id=body.parent_id,
        kind=body.kind,
        title=body.title,
        note=body.note,
        ref=body.ref.model_dump() if body.ref else None,
        audience=audience,
        unreachable=0,
        revision=1,
        created_by=principal.actor_id,
        updated_by=principal.actor_id,
        created_at=datetime.now(timezone.utc),
    )
    if row is not None:
        targets = [(row, [*parent_chain, node])]
        if body.check_only:
            return _audit_check(session, principal, space, roster, by_id, targets)
        left = _settle(
            session,
            principal,
            space,
            roster,
            by_id,
            targets,
            grant_view=body.grant_view,
            accept=body.accept_unreachable,
        )
        node.unreachable = left.get(row.id, 0)
    elif body.check_only:
        return PortalAudienceCheck(ok=True, audience_size=0, reports=[])
    siblings = _siblings(by_id, body.parent_id)
    at = len(siblings) if body.position is None else min(body.position, len(siblings))
    siblings.insert(at, node)
    session.add(node)
    _renumber(siblings)
    session.flush()
    _audit(session, principal, "node.create", node, kind=node.kind, ref=node.ref)
    return _single(session, principal, space, node.id)


def _single(session: Session, principal: Principal, space: Space, node_id: str) -> PortalNode:
    loaded = _load(session, principal, space, all_nodes=True)
    return _out(loaded, loaded.by_id[node_id], _marks(session, principal))


def _node(by_id: dict[str, Node], node_id: str, revision: int) -> Node:
    node = by_id.get(node_id)
    if node is None:
        raise NotFoundError("栏目不存在")
    if node.revision != revision:
        raise ConflictError("栏目刚被别人改过，请刷新后再试")
    return node


def patch(
    session: Session, principal: Principal, sid: str, node_id: str, body: PortalNodePatch
) -> PortalNode:
    space = _maintainer(session, principal, sid)
    by_id = _locked_nodes(session, sid)
    node = _node(by_id, node_id, body.expected_revision)
    if body.title is not None:
        if node.kind == "section" and not body.title:
            raise InvalidRequestError("栏目要有名字")
        node.title = body.title
    if body.note is not None:
        node.note = body.note
    if body.inherit or body.audience is not None:
        roster = Roster.load(session, space)
        parent_chain = _path(by_id[node.parent_id], by_id) if node.parent_id else []
        node.audience = (
            None
            if body.inherit
            else _check_audience(session, roster, body.audience, parent_chain, node.audience)
        )
        targets = []
        for n in by_id.values():
            if n.kind != "item" or node.id not in {c.id for c in _path(n, by_id)}:
                continue
            row = session.get(LibraryEntry, (n.ref or {}).get("file_id", ""))
            if row is not None and row.deleted_at is None:
                targets.append((row, _path(n, by_id)))
        left = _settle(
            session,
            principal,
            space,
            roster,
            by_id,
            targets,
            grant_view=body.grant_view,
            accept=body.accept_unreachable,
        )
        for n in by_id.values():
            if n.kind == "item" and n.ref and node.id in {c.id for c in _path(n, by_id)}:
                n.unreachable = left.get(n.ref.get("file_id", ""), 0)
    node.revision += 1
    node.updated_by = principal.actor_id
    node.updated_at = datetime.now(timezone.utc)
    session.flush()
    _audit(session, principal, "node.update", node, audience=node.audience, title=node.title)
    return _single(session, principal, space, node.id)


def move(
    session: Session, principal: Principal, sid: str, node_id: str, body: PortalMove
) -> PortalNode:
    space = _maintainer(session, principal, sid)
    by_id = _locked_nodes(session, sid)
    node = _node(by_id, node_id, body.expected_revision)
    if body.parent_id in by_id and node.id in {c.id for c in _path(by_id[body.parent_id], by_id)}:
        raise InvalidRequestError("不能挪到自己下面")
    height = _subtree_height(node, by_id) if node.kind == "section" else 1
    _check_parent(node.kind, body.parent_id, by_id, height)
    if body.parent_id != node.parent_id and node.audience is not None:
        roster = Roster.load(session, space)
        chain = _path(by_id[body.parent_id], by_id) if body.parent_id else []
        if not roster.expand(session, node.audience) <= _people(session, roster, chain):
            raise InvalidRequestError("挪过去之后比新的上级更宽：先把它的受众改窄，或改成继承")
    old_parent = node.parent_id
    _renumber(_siblings(by_id, old_parent, exclude=node.id))
    target = _siblings(by_id, body.parent_id, exclude=node.id)
    target.insert(min(body.position, len(target)), node)
    node.parent_id = body.parent_id
    _renumber(target)
    node.revision += 1
    node.updated_by = principal.actor_id
    node.updated_at = datetime.now(timezone.utc)
    session.flush()
    _audit(session, principal, "node.move", node, parent_id=body.parent_id, position=node.position)
    return _single(session, principal, space, node.id)


def delete(session: Session, principal: Principal, sid: str, node_id: str) -> None:
    _maintainer(session, principal, sid)
    by_id = _locked_nodes(session, sid)
    node = by_id.get(node_id)
    if node is None:
        raise NotFoundError("栏目不存在")
    _audit(session, principal, "node.delete", node, kind=node.kind, title=node.title, ref=node.ref)
    parent = node.parent_id
    session.delete(node)
    session.flush()
    _renumber(_siblings(by_id, parent, exclude=node_id))
    session.flush()


def mark(session: Session, principal: Principal, node_id: str, body: PortalMarkSave) -> PortalNode:
    view = item(session, principal, node_id)
    for kind, on in (("favorite", body.favorite), ("pinned", body.pinned)):
        if on is None:
            continue
        existing = session.get(UserReportMark, (principal.actor_id, node_id, kind))
        if on and existing is None:
            count = (
                session.scalar(
                    select(func.count())
                    .select_from(UserReportMark)
                    .where(
                        UserReportMark.user_id == principal.actor_id, UserReportMark.kind == kind
                    )
                )
                or 0
            )
            if kind == "pinned" and count >= MAX_PINS:
                raise ConflictError(f"最多固定 {MAX_PINS} 份报表，先取消一份")
            session.add(
                UserReportMark(
                    tenant_id=principal.tenant_id,
                    user_id=principal.actor_id,
                    node_id=node_id,
                    kind=kind,
                    position=count,
                )
            )
        elif not on and existing is not None:
            session.delete(existing)
    session.flush()
    out = view.hit.node.model_copy()
    if body.favorite is not None:
        out.favorite = body.favorite
    if body.pinned is not None:
        out.pinned = body.pinned
    return out


def from_folders(
    session: Session, principal: Principal, sid: str, body: PortalFromFolders
) -> PortalTree:

    space = _maintainer(session, principal, sid)
    by_id = _locked_nodes(session, sid)
    if body.parent_id is not None:
        _check_parent("section", body.parent_id, by_id)
    entries = list(
        session.scalars(
            select(LibraryEntry)
            .options(defer(LibraryEntry.document))
            .where(
                LibraryEntry.space_id == sid,
                LibraryEntry.deleted_at.is_(None),
                LibraryEntry.environment_id.is_(None),
            )
        )
    )
    children: dict[str | None, list[LibraryEntry]] = {}
    for entry in entries:
        children.setdefault(entry.parent_id, []).append(entry)
    folders = {e.id: e for e in entries if e.kind == "folder"}
    ctx = authz.Evaluation.load(session, principal, space)
    roster = Roster.load(session, space)
    now = datetime.now(timezone.utc)

    def audience_of(folder: LibraryEntry) -> list[dict[str, Any]] | None:
        policy = session.get(ResourcePolicy, (sid, "folder", folder.id))
        if policy is None or policy.inherit:
            return None
        users = sorted(
            {
                g.subject_id
                for g in session.scalars(
                    select(ResourceGrant).where(
                        ResourceGrant.space_id == sid,
                        ResourceGrant.kind == "folder",
                        ResourceGrant.resource_id == folder.id,
                        ResourceGrant.subject_type == "user",
                        ResourceGrant.effect == "allow",
                    )
                )
                if "view" in g.actions and g.subject_id in roster.members
            }
        )
        return [{"type": "user", "id": u} for u in users] or None

    def add(parent: str | None, kind: str, **values: Any) -> Node:
        position = len(_siblings(by_id, parent))
        node = Node(
            id=str(uuid.uuid4()),
            tenant_id=principal.tenant_id,
            space_id=sid,
            parent_id=parent,
            kind=kind,
            position=position,
            unreachable=0,
            revision=1,
            created_by=principal.actor_id,
            updated_by=principal.actor_id,
            created_at=now,
            **values,
        )
        session.add(node)
        by_id[node.id] = node
        return node

    def walk(folder: LibraryEntry, parent: str | None) -> None:
        depth = _depth(parent, by_id)
        if depth < MAX_SECTION_DEPTH:
            audience = audience_of(folder)
            chain = _path(by_id[parent], by_id) if parent else []
            if audience is not None and not roster.expand(session, audience) <= _people(
                session, roster, chain
            ):
                audience = None
            section = add(parent, "section", title=folder.name, note="", audience=audience).id
        else:
            section = parent  # type: ignore[assignment]
        for child in sorted(children.get(folder.id, []), key=lambda e: e.name):
            if child.kind == "folder":
                walk(child, section)
            elif child.published_version is not None and _allowed(
                ctx.explain("report", child), "view" if child.source_file_id else "share"
            ):
                add(section, "item", title="", note="", ref={"type": "report", "file_id": child.id})

    for fid in body.folder_ids:
        folder = folders.get(fid)
        if folder is None:
            raise InvalidRequestError("文件夹不存在")
        walk(folder, body.parent_id)
    session.flush()
    record(
        session,
        actor=principal,
        action="portal.from_folders",
        resource=sid,
        detail={"tenant_id": principal.tenant_id, "space_id": sid, "folders": body.folder_ids},
    )
    return tree(session, principal, sid, all_nodes=True)


__all__ = [
    "audience_options",
    "check",
    "create",
    "delete",
    "forest",
    "from_folders",
    "home",
    "item",
    "mark",
    "move",
    "patch",
    "search",
    "set_group_resolver",
    "tree",
]
