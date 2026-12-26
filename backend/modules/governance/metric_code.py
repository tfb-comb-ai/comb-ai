from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

import yaml
from pydantic import ValidationError
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from contracts.code import CodeApplyItem, CodeApplyRecord, CodeApplyRequest
from contracts.errors import ConflictError, ErrorCode, InvalidRequestError, NotFoundError
from contracts.metric_catalog import (
    MetricCodeFile,
    MetricCodeProblem,
    MetricCodeSave,
    MetricFields,
)
from db.models import AppUser, Metric, MetricDomain, SemanticModel
from modules.codebase.codecs import INSTANCE_SUFFIX, Issue, discover, parse_yaml
from modules.governance import metric_center as mc
from modules.governance.tokens import Principal
from modules.metric_catalog import repository

FILE = "metrics.yaml"
_ID = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")

_PLAIN = (
    "name",
    "name_en",
    "alias",
    "description",
    "definition",
    "usage_notes",
    "unit",
    "sensitivity",
    "tags",
    "additivity",
    "compare_type",
    "value_type",
)
_KEYS = {"id", "member", "domain", "owner", "tech_owner", "base", *_PLAIN}
HEADER = """\
# 指标目录：这个模型里登记成指标的度量（指标中心第 4 项，定义以这份文件为准）。
# 状态（草稿 / 已认证 / 待复核 / 已废弃）、认证、常用在指标中心里设，不写在这里。
# 字段：id 编码（唯一，改了 = 另一个指标）；member 绑定的度量 `cube.成员`；
#   name 名称；name_en 英文名；
#   alias 别名；domain 主题（`父/子`）；owner / tech_owner 负责人登录名；unit 单位；
#   sensitivity public / internal / confidential；additivity additive / semi / non；
#   compare_type normal / yoy / mom（同比 / 环比指标要写 base = 基础指标的编码）；
#   value_type number / percent（不写 = 按模型里的 format）；
#   description / definition / usage_notes 口径说明。
# 删掉一条 = 指标中心里那一条废弃。
"""


@dataclass
class Entry:
    id: str
    member: str
    fields: dict[str, Any]
    domain: str | None = None
    owner: str = ""
    tech_owner: str | None = None
    base: str | None = None


def _problem(message: str, metric_id: str | None = None, warn: bool = False) -> MetricCodeProblem:
    return MetricCodeProblem(
        severity="warning" if warn else "error", message=message, metric_id=metric_id
    )


def parse(text: str) -> tuple[list[Entry], list[MetricCodeProblem]]:

    problems: list[MetricCodeProblem] = []
    try:
        doc = parse_yaml(text) if text.strip() else {}
    except yaml.YAMLError as error:
        mark = getattr(error, "problem_mark", None)
        where = f"第 {mark.line + 1} 行：" if mark is not None else ""
        return [], [_problem(f"YAML 语法错误：{where}{getattr(error, 'problem', error)}")]
    doc = doc or {}
    if not isinstance(doc, dict) or not isinstance(doc.get("metrics", []), list):
        return [], [_problem("文件要写成 `metrics:` 下面一个列表")]
    entries: list[Entry] = []
    seen: set[str] = set()
    for n, raw in enumerate(doc.get("metrics") or [], start=1):
        if not isinstance(raw, dict):
            problems.append(_problem(f"第 {n} 条不是映射（键: 值）"))
            continue
        mid = str(raw.get("id") or "")
        if not _ID.match(mid) or len(mid) > 64:
            problems.append(_problem(f"第 {n} 条的 id 不合法：{mid or '（空）'}"))
            continue
        if mid in seen:
            problems.append(_problem(f"编码重复：{mid}", mid))
            continue
        seen.add(mid)
        unknown = sorted(set(raw) - _KEYS)
        if unknown:
            problems.append(_problem(f"{mid}：不认识的字段 {'、'.join(unknown)}", mid))
            continue
        if not raw.get("member"):
            problems.append(_problem(f"{mid}：要写 member（绑定的度量 `cube.成员`）", mid))
            continue
        plain = {k: raw[k] for k in _PLAIN if raw.get(k) is not None}
        try:
            fields = MetricFields.model_validate(plain).model_dump(include=set(_PLAIN))
        except ValidationError as error:
            first = error.errors()[0]
            where = ".".join(str(p) for p in first["loc"])
            problems.append(_problem(f"{mid}：{where} {first['msg']}", mid))
            continue
        fields["name_en"] = fields["name_en"].strip()
        entries.append(
            Entry(
                id=mid,
                member=str(raw["member"]),
                fields=fields,
                domain=str(raw["domain"]) if raw.get("domain") else None,
                owner=str(raw.get("owner") or ""),
                tech_owner=str(raw["tech_owner"]) if raw.get("tech_owner") else None,
                base=str(raw["base"]) if raw.get("base") else None,
            )
        )
    return entries, problems


@dataclass
class Resolved:
    entry: Entry
    lineage: str
    values: dict[str, Any] = field(default_factory=dict)


def _domain_paths(session: Session, tenant_id: str, space_id: str | None) -> dict[str, str]:

    scope = (
        MetricDomain.space_id.is_(None) if space_id is None else MetricDomain.space_id == space_id
    )
    rows = list(
        session.scalars(select(MetricDomain).where(MetricDomain.tenant_id == tenant_id, scope))
    )
    by_id = {d.id: d for d in rows}

    def path(d: MetricDomain) -> str:
        parent = by_id.get(d.parent_id) if d.parent_id else None
        return f"{path(parent)}/{d.name}" if parent is not None else d.name

    return {d.id: path(d) for d in rows}


def _people(session: Session, tenant_id: str, keys: set[str]) -> dict[str, str]:

    keys = {k for k in keys if k}
    if not keys:
        return {}
    out: dict[str, str] = {}
    for user in session.scalars(
        select(AppUser).where(
            AppUser.tenant_id == tenant_id, (AppUser.code.in_(keys)) | (AppUser.id.in_(keys))
        )
    ):
        out[user.id] = user.id
        if user.code:
            out[user.code] = user.id
    return out


def resolve(
    session: Session,
    tenant_id: str,
    model_id: str,
    text: str,
    *,
    strict: bool,
) -> tuple[list[Resolved], list[MetricCodeProblem]]:

    entries, problems = parse(text)
    pub = mc.published(session, tenant_id, model_id)
    if pub is None:
        problems.append(_problem("模型还没上线：上线之后这些指标才登记进指标中心", warn=True))
        return [], problems

    existing = {r.code: r for r in repository.by_model(session, tenant_id, model_id)}
    ids = {e.id for e in entries}
    scope = Metric.space_id.is_(None) if pub.space_id is None else Metric.space_id == pub.space_id
    owners = {
        row.code: row.model_id
        for row in session.scalars(
            select(Metric).where(
                Metric.tenant_id == tenant_id,
                scope,
                Metric.code.in_(ids),
                Metric.deleted_at.is_(None),
            )
        )
    }
    domains = {path: did for did, path in _domain_paths(session, tenant_id, pub.space_id).items()}
    people = _people(
        session, tenant_id, {e.owner for e in entries} | {e.tech_owner or "" for e in entries}
    )
    by_lineage = {r.member_lineage: r.code for r in existing.values()}
    members = mc._members(session, pub.space_id) if pub.space_id else None
    compare = {e.id: e.fields["compare_type"] for e in entries}
    out: list[Resolved] = []
    for e in entries:
        bad = len(problems)
        holder = owners.get(e.id)
        if holder is not None and holder != model_id:
            problems.append(_problem(f"{e.id}：编码已被这个空间里别的模型的指标占用", e.id))
        measure = pub.analyzed.measures.get(e.member)
        lineage = measure.lineage if measure is not None else None
        if lineage is None:
            problems.append(
                _problem(f"{e.id}：线上模型里没有度量 {e.member}", e.id, warn=not strict)
            )
            continue
        other = by_lineage.get(lineage)
        if other is not None and other != e.id and other not in ids:
            problems.append(_problem(f"{e.id}：度量 {e.member} 已经登记成指标 {other}", e.id))
        domain_id = None
        if e.domain:
            domain_id = domains.get(e.domain.strip("/"))
            if domain_id is None:
                problems.append(
                    _problem(
                        f"{e.id}：主题不在这个空间：{e.domain}"
                        "（空间里的指标只能挂本空间的主题，平台模型的只能挂平台级主题）",
                        e.id,
                    )
                )
        owner_id = people.get(e.owner, "") if e.owner else ""
        if e.owner and not owner_id:
            problems.append(_problem(f"{e.id}：负责人不存在：{e.owner}", e.id))
        tech_id = people.get(e.tech_owner) if e.tech_owner else None
        if e.tech_owner and not tech_id:
            problems.append(_problem(f"{e.id}：技术负责人不存在：{e.tech_owner}", e.id))

        for label, key, uid in (
            ("负责人", e.owner, owner_id),
            ("技术负责人", e.tech_owner, tech_id),
        ):
            if uid and members is not None and uid not in members:
                problems.append(_problem(f"{e.id}：{label}不是这个空间的成员：{key}", e.id))
        kind = e.fields["compare_type"]
        base_id: str | None = None
        if kind == "normal" and e.base:
            problems.append(_problem(f"{e.id}：普通指标不能写 base", e.id))
        elif kind != "normal":
            label = mc.COMPARE_LABEL[kind]
            base_kind = compare.get(e.base or "")
            elsewhere = False
            if base_kind is not None and e.base in existing:
                base_id = existing[e.base].id
            elif base_kind is not None:
                base_id = None
            elif e.base:
                row = mc.code_holder(session, tenant_id, pub.space_id, e.base)
                if row is None and pub.space_id is not None:
                    row = mc.code_holder(session, tenant_id, None, e.base)
                if row is not None:
                    base_kind, base_id = row.compare_type, row.id
                else:
                    elsewhere = (
                        session.scalar(
                            select(Metric.id).where(
                                Metric.tenant_id == tenant_id,
                                Metric.code == e.base,
                                Metric.deleted_at.is_(None),
                            )
                        )
                        is not None
                    )
            if not e.base:
                problems.append(_problem(f"{e.id}：{label}指标要写 base（基础指标的编码）", e.id))
            elif e.base == e.id:
                problems.append(_problem(f"{e.id}：基础指标不能是它自己", e.id))
            elif elsewhere:
                problems.append(_problem(f"{e.id}：基础指标不在这个空间：{e.base}", e.id))
            elif base_kind is None:
                problems.append(_problem(f"{e.id}：基础指标不存在：{e.base}", e.id))
            elif base_kind != "normal":
                problems.append(_problem(f"{e.id}：基础指标 {e.base} 本身不是普通指标", e.id))
        if len(problems) > bad and any(
            p.severity == "error" and p.metric_id == e.id for p in problems[bad:]
        ):
            continue
        values = dict(e.fields)
        values.update(
            domain_id=domain_id,
            owner_id=owner_id,
            tech_owner_id=tech_id,
            base_metric_id=base_id if kind != "normal" else None,
        )
        out.append(Resolved(entry=e, lineage=lineage, values=values))
    _check_names(session, tenant_id, model_id, pub.space_id, existing, out, problems)
    failed = {p.metric_id for p in problems if p.severity == "error"}
    return [r for r in out if r.entry.id not in failed], problems


def _check_names(
    session: Session,
    tenant_id: str,
    model_id: str,
    space_id: str | None,
    existing: dict[str, Metric],
    out: list[Resolved],
    problems: list[MetricCodeProblem],
) -> None:

    mine = {r.entry.id for r in out}
    standard = [r for r in out if (row := existing.get(r.entry.id)) and row.status in mc.STANDARD]
    if not standard:
        return
    scope = (
        [] if space_id is None else [or_(Metric.space_id.is_(None), Metric.space_id == space_id)]
    )
    taken: dict[str, str] = {}
    for other in session.scalars(
        select(Metric).where(
            Metric.tenant_id == tenant_id,
            *scope,
            Metric.status.in_(mc.STANDARD),
            Metric.deleted_at.is_(None),
            ~and_(Metric.model_id == model_id, Metric.code.in_(mine)),
        )
    ):
        for n in [other.name, other.name_en, *(other.alias or [])]:
            if n.strip():
                taken[repository.name_key(n)] = f"「{other.name}」（{other.code}）"
    for r in standard:
        names = [r.values["name"], r.values["name_en"], *r.values["alias"]]
        keys = {repository.name_key(n) for n in names if n.strip()}
        hit = next((taken[k] for k in keys if k in taken), None)
        if hit is not None:
            problems.append(
                _problem(
                    f"{r.entry.id}：和已认证的指标{hit}用了同一个名字、英文名或别名", r.entry.id
                )
            )
        for k in keys:
            taken.setdefault(k, r.entry.id)


def project(
    session: Session, actor_id: str, tenant_id: str, model_id: str, text: str | None
) -> list[MetricCodeProblem]:

    space_id: str | None = None
    if text is None:
        resolved: list[Resolved] = []
        problems: list[MetricCodeProblem] = []
    else:
        resolved, problems = resolve(session, tenant_id, model_id, text, strict=False)
        pub = mc.published(session, tenant_id, model_id)
        if pub is None or any(p.metric_id is None and p.severity == "error" for p in problems):
            return problems
        space_id = pub.space_id
    failed = {p.metric_id for p in problems if p.severity == "error"}
    keep = {r.entry.id for r in resolved} | failed
    now = datetime.now(timezone.utc)
    by_code = {row.code: row for row in repository.by_model(session, tenant_id, model_id)}
    for r in resolved:
        row = by_code.get(r.entry.id)
        values = {k: v for k, v in r.values.items() if k != "base_metric_id"}
        if row is None:
            row = Metric(
                id=mc.allocate_id(session, tenant_id, space_id, r.entry.id),
                code=r.entry.id,
                tenant_id=tenant_id,
                model_id=model_id,
                space_id=space_id,
                member_lineage=r.lineage,
                status="draft",
                created_by=actor_id,
                code_managed=True,
                **values,
            )
            row.owner_id = row.owner_id or actor_id
            row.name_key = repository.name_key(row.name)
            session.add(row)
            session.flush()
            by_code[row.code] = row
            repository.record(session, row, action="create", actor_id=actor_id, reason="代码仓库")
            continue
        before = repository.snapshot(row)
        for key, value in values.items():
            if key == "owner_id" and not value:
                continue
            setattr(row, key, value)
        row.member_lineage = r.lineage
        row.name_key = repository.name_key(row.name)
        row.code_managed = True
        row.deleted_at = None
        if repository.snapshot(row) != before:
            row.updated_at = now
            repository.record(session, row, action="update", actor_id=actor_id, reason="代码仓库")
    session.flush()
    for r in resolved:
        row = by_code.get(r.entry.id)
        base_id = r.values["base_metric_id"]
        if base_id is None and r.entry.base and r.entry.base in by_code:
            base_id = by_code[r.entry.base].id if r.values["compare_type"] != "normal" else None
        if row is not None and row.base_metric_id != base_id:
            row.base_metric_id = base_id
    for row in repository.by_model(session, tenant_id, model_id):
        if row.code_managed and row.code not in keep and row.status != "deprecated":
            row.status = "deprecated"
            row.featured = False
            row.certified_by = row.certified_at = row.certified_fingerprint = None
            repository.record(
                session, row, action="status", actor_id=actor_id, reason="从代码仓库删掉了"
            )
    session.flush()
    return problems


def _model_dirs(files: dict[str, str]) -> dict[str, str]:

    return {r.code: r.directory for r in discover(files)[0] if r.kind == "model"}


def _path(directory: str) -> str:
    return f"{directory}/{FILE}" if directory else FILE


def follow_renames(text: str, renamed: dict[str, str]) -> str:

    if not renamed:
        return text

    def swap(m: re.Match[str]) -> str:
        new = renamed.get(m.group(3))
        return (
            m.group(0) if new is None else f"{m.group(1)}{m.group(2)}{new}{m.group(2)}{m.group(4)}"
        )

    return _MEMBER_LINE.sub(swap, text)


_MEMBER_LINE = re.compile(r"""^(\s*(?:-\s+)?member:\s*)(['"]?)([^'"#\s]+)\2(\s*(?:#.*)?)$""", re.M)


def project_tree(
    session: Session,
    actor_id: str,
    tenant_id: str,
    files: dict[str, str],
    instance: Any,
) -> list[str]:

    notes: list[str] = []
    for code, directory in sorted(_model_dirs(files).items()):
        model_id = instance(code)
        text = files.get(_path(directory))
        if text is None and not any(
            r.code_managed for r in repository.by_model(session, tenant_id, model_id)
        ):
            continue
        for p in project(session, actor_id, tenant_id, model_id, text):
            if p.severity == "error":
                notes.append(f"指标目录 {_path(directory)}：{p.message}")
    return notes


def certified_denied(
    session: Session,
    principal: Principal,
    tenant_id: str,
    before: dict[str, str],
    after: dict[str, str],
) -> list[str]:

    from modules.codebase.instances import instance_id

    access = mc.Access(session, principal)
    old, new = _model_dirs(before), _model_dirs(after)
    out: list[str] = []
    for code in sorted({*old, *new}):
        text_before = before.get(_path(old[code])) if code in old else None
        text_after = after.get(_path(new[code])) if code in new else None
        if text_before == text_after:
            continue
        model_id = instance_id(tenant_id, "production", code)
        if text_after is None:
            resolved: list[Resolved] = []
            kept: set[str] = set()
        else:
            resolved, problems = resolve(session, tenant_id, model_id, text_after, strict=False)
            kept = {r.entry.id for r in resolved}
            kept |= {p.metric_id for p in problems if p.severity == "error" and p.metric_id}
        rows = {row.code: row for row in repository.by_model(session, tenant_id, model_id)}
        changed = {
            r.entry.id
            for r in resolved
            if (row := rows.get(r.entry.id)) is not None
            and any(
                getattr(row, k) != v
                for k, v in r.values.items()
                if not (k == "base_metric_id" and v is None and r.entry.base)
            )
        }
        for row in rows.values():
            if row.status not in mc.STANDARD or access.edit(row):
                continue
            if row.code in changed or (row.code_managed and row.code not in kept):
                out.append(f"{row.code}：已认证的指标只有负责人和这个主题的认证人能改口径或删掉")
    return out


def tree_issues(session: Session, tenant_id: str, files: dict[str, str]) -> list[Issue]:

    from modules.codebase.instances import instance_id

    out: list[Issue] = []
    for code, directory in _model_dirs(files).items():
        path = _path(directory)
        if path not in files:
            continue
        model_id = instance_id(tenant_id, "production", code)
        _resolved, problems = resolve(session, tenant_id, model_id, files[path], strict=False)
        out += [Issue(path, p.message, p.severity) for p in problems]
    return out


@dataclass
class _Located:
    model: SemanticModel
    code: str
    path: str
    text: str | None
    base: dict[str, str]


def _locate(session: Session, principal: Principal, model_id: str) -> _Located:
    from modules.codebase import resources

    row = session.get(SemanticModel, model_id)
    if (
        row is None
        or row.tenant_id != principal.tenant_id
        or row.deleted_at is not None
        or row.environment_id is not None
    ):
        raise NotFoundError(f"模型不存在：{model_id}")
    if row.space_id is None:
        raise InvalidRequestError(
            "平台级模型（不属于任何空间）的指标只在指标中心里维护，没有代码文件"
        )
    code = INSTANCE_SUFFIX.sub("", model_id)
    _decoded, _extra, files, blobs = resources._scan(session, principal, row.space_id, None)
    directory = _model_dirs(files).get(code)
    if directory is None:
        raise NotFoundError(f"代码仓库里没有模型 {code}")
    path = _path(directory)
    return _Located(
        model=row,
        code=code,
        path=path,
        text=files.get(path),
        base={path: blobs[path]} if path in blobs else {},
    )


def _mode(
    session: Session, principal: Principal, space_id: str
) -> tuple[Literal["apply", "review", "blocked"], str]:
    from modules.codebase import service

    _space, repo, _level = service._access(session, principal, space_id, "view")
    if service.review_required(session, repo):
        return "review", ""
    blocked = service.apply_blocked_reason(session, repo)
    return ("blocked", blocked) if blocked else ("apply", "")


def dump(session: Session, tenant_id: str, model_id: str) -> str:

    pub = mc.published(session, tenant_id, model_id)
    paths = {m.lineage: m.path for m in pub.analyzed.measures.values()} if pub else {}
    model = session.get(SemanticModel, model_id)
    domains = _domain_paths(session, tenant_id, model.space_id if model is not None else None)
    rows = sorted(repository.by_model(session, tenant_id, model_id), key=lambda r: r.code)
    codes = {
        u.id: u.code or u.id
        for u in session.scalars(
            select(AppUser).where(
                AppUser.tenant_id == tenant_id,
                AppUser.id.in_({r.owner_id for r in rows} | {r.tech_owner_id for r in rows}),
            )
        )
    }
    defaults = MetricFields(name="x").model_dump()
    items: list[dict[str, Any]] = []
    for r in rows:
        if r.status == "deprecated" and not r.code_managed:
            continue
        item: dict[str, Any] = {
            "id": r.code,
            "member": paths.get(r.member_lineage, r.member_lineage),
        }
        for key in _PLAIN:
            value = getattr(r, key)
            if key == "name" or value != defaults.get(key):
                item[key] = value
        if r.domain_id in domains:
            item["domain"] = domains[r.domain_id]

        if r.owner_id in codes:
            item["owner"] = codes[r.owner_id]
        if r.tech_owner_id in codes:
            item["tech_owner"] = codes[r.tech_owner_id]
        if r.base_metric_id:
            base = session.get(Metric, r.base_metric_id)
            item["base"] = base.code if base is not None else r.base_metric_id
        items.append(item)
    return HEADER + yaml.safe_dump(
        {"metrics": items}, allow_unicode=True, sort_keys=False, width=1000
    )


def get_file(session: Session, principal: Principal, model_id: str) -> MetricCodeFile:
    at = _locate(session, principal, model_id)
    mode, reason = _mode(session, principal, at.model.space_id or "")
    problems: list[MetricCodeProblem] = []
    if at.text is not None:
        _r, problems = resolve(session, principal.tenant_id, model_id, at.text, strict=True)
    return MetricCodeFile(
        model_id=model_id,
        model_name=str((at.model.draft or {}).get("name") or at.code),
        space_id=at.model.space_id or "",
        path=at.path,
        exists=at.text is not None,
        text=at.text if at.text is not None else dump(session, principal.tenant_id, model_id),
        base=at.base,
        mode=mode,
        blocked_reason=reason,
        problems=problems,
    )


def check(
    session: Session, principal: Principal, model_id: str, text: str
) -> list[MetricCodeProblem]:
    _locate(session, principal, model_id)
    return resolve(session, principal.tenant_id, model_id, text, strict=True)[1]


def save(
    session: Session, principal: Principal, model_id: str, body: MetricCodeSave
) -> CodeApplyRecord:
    from modules.codebase import applying

    at = _locate(session, principal, model_id)
    space_id = at.model.space_id or ""
    mode, reason = _mode(session, principal, space_id)
    request = CodeApplyRequest(
        idempotency_key=body.idempotency_key,
        note=body.note or f"指标目录 {at.code}",
        items=[
            CodeApplyItem(
                kind="metrics", code=at.code, definition={"text": body.text}, base=body.base
            )
        ],
    )
    if mode == "apply":
        return applying.apply(session, principal, space_id, request)
    if mode == "review":
        return applying.request_review(session, principal, space_id, request)
    raise ConflictError(reason, code=ErrorCode.APPLY_NOT_AVAILABLE)


def export(session: Session, principal: Principal, model_id: str) -> CodeApplyRecord | None:

    current = get_file(session, principal, model_id)
    if current.exists:
        return None
    return save(
        session,
        principal,
        model_id,
        MetricCodeSave(
            text=current.text,
            base={},
            note=f"指标目录 {current.model_name}：从指标中心导出",
            idempotency_key=f"metrics-export:{uuid.uuid5(uuid.NAMESPACE_URL, model_id)}"[:64],
        ),
    )
