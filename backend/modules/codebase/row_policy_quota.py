from __future__ import annotations

from collections.abc import Iterable, Mapping
from functools import lru_cache
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from contracts.errors import ConflictError
from core import edition
from db.code_models import CodeEnvironment, CodeRepo
from db.models import SemanticModel
from db.space_models import Space
from db.tenancy import every_environment
from modules.codebase import instances, service
from modules.codebase.codecs import PRODUCTION
from modules.governance import authorization, spaces
from modules.governance.tokens import Principal

LIMIT = 10


Slot = tuple[str, str]


def protected(choice: Any) -> bool:
    return isinstance(choice, dict) and bool(
        choice.get("policy_id") or choice.get("rules") or choice.get("view_access")
    )


def _codes(choices: Mapping[str, Any] | None) -> set[str]:
    return {code for code, choice in (choices or {}).items() if protected(choice)}


@lru_cache(maxsize=1)
def _demo_models() -> frozenset[Slot]:

    from modules.demo.scenarios import SCENARIOS
    from modules.demo.seeder import _space_id

    return frozenset((_space_id(s), model.id) for s in SCENARIOS for model in s.models)


def _where(session: Session, skip_env: str | None = None) -> dict[Slot, list[str]]:

    env, repo = CodeEnvironment.__table__, CodeRepo.__table__
    query = (
        select(repo.c.space_id, env.c.name, env.c.row_policies)
        .join(repo, repo.c.id == env.c.repo_id)
        .where(env.c.change_id.is_(None))
        .order_by(env.c.name)
    )
    if skip_env is not None:
        query = query.where(env.c.id != skip_env)
    demo = _demo_models()
    out: dict[Slot, list[str]] = {}
    for space, name, choices in session.execute(query):
        for code in _codes(choices):
            if (space, code) not in demo:
                out.setdefault((space, code), []).append(name)
    return out


def occupied(session: Session, skip_env: str | None = None) -> set[Slot]:

    return set(_where(session, skip_env))


def claim(
    session: Session, principal: Principal, env: CodeEnvironment, before: Mapping[str, Any]
) -> None:

    if not edition.community_build() or env.change_id is not None:
        return
    added = _codes(env.row_policies) - _codes(before)
    if not added:
        return
    session.flush()
    session.execute(select(func.pg_advisory_xact_lock(func.hashtext("row_policy_quota"))))
    space_id = session.scalars(select(CodeRepo.space_id).where(CodeRepo.id == env.repo_id)).one()

    opening = {(space_id, code) for code in added} - _demo_models() - occupied(session, env.id)
    if opening:
        error = _over(session, principal, occupied(session) - opening, len(opening), "，没有保存")
        if error is not None:
            raise error


def refusal(
    session: Session, principal: Principal, space_id: str, codes: Iterable[str]
) -> str | None:

    if not edition.community_build():
        return None
    used = occupied(session)
    opening = {(space_id, code) for code in codes} - used - _demo_models()
    error = _over(session, principal, used, len(opening)) if opening else None
    return error.message if error is not None else None


def _over(
    session: Session, principal: Principal, used: set[Slot], opening: int, outcome: str = ""
) -> ConflictError | None:
    if len(used) + opening <= LIMIT:
        return None
    models = _visible(session, principal, used)
    hidden = len(used) - len(models)

    listed = "、".join(f"{m['name']}（{m['space_name']}: {m['environments']}）" for m in models)
    if models and hidden:
        key, who = "Partial", f"占用名额的模型：{listed}，另有 {hidden} 个你没有权限查看。"
    elif models:
        key, who = "", f"占用名额的模型：{listed}。"
    elif hidden:
        key, who = "Hidden", f"占用名额的 {hidden} 个模型你都没有权限查看。"
    else:
        key, who = "Empty", ""
    return ConflictError(
        f"社区版整个平台最多 {LIMIT} 个语义模型使用行权限或视图与字段权限，"
        f"已用 {len(used)} / {LIMIT}，这次要新开 {opening} 个{outcome}。{who}"
        "可以先把一个占用名额的模型在它开着的每个环境（生产和命名环境）里都改成不受限并关掉视图与字段权限，"
        "或使用企业版（不限数量）。",
        message_key=f"errors.rowPolicyQuota{key}",
        params={
            "limit": LIMIT,
            "used": len(used),
            "opening": opening,
            "models": models,
            "listed": listed,
            "hidden": hidden,
        },
    )


def _visible(session: Session, principal: Principal, used: set[Slot]) -> list[dict[str, str]]:

    reachable = spaces.reachable_ids(session, principal)
    where = _where(session)
    out: list[dict[str, str]] = []
    with every_environment(session):
        for space_id, code in sorted(used):
            if space_id not in reachable:
                continue
            space = session.get(Space, space_id)
            if space is None:
                continue
            model_id = instances.resolve(
                session, "model", space.tenant_id, PRODUCTION, space_id, code
            )
            model = session.get(SemanticModel, model_id)

            if (
                authorization.has_resource(session, principal, "model", model_id, "view")
                if model is not None
                else service.level_of(session, principal, space) != "none"
            ):
                name = str((model.draft or {}).get("name") or code) if model is not None else code
                out.append(
                    {
                        "code": code,
                        "name": name,
                        "space_name": space.name,
                        "environments": "、".join(where.get((space_id, code), [])),
                    }
                )
    return out
