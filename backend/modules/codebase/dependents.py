from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from contracts.code import (
    CodeApplyItem,
    CodeDependentAccess,
    CodeDependentMetric,
    CodeDependents,
    CodeModelUsage,
    CodeRetireDataset,
)
from db.code_models import CodeEnvironment, CodeRepo
from db.models import Metric, QueryLog
from modules.codebase import impact
from modules.governance import access_groups, row_policy
from modules.governance.tokens import Principal

USAGE_DAYS = 30


def usage(session: Session, tenant: str, instance: str, days: int = USAGE_DAYS) -> CodeModelUsage:

    since = datetime.now(timezone.utc) - timedelta(days=days)
    where = (
        QueryLog.tenant_id == tenant,
        QueryLog.model_id == instance,
        QueryLog.kind.in_(("query", "sql")),
        QueryLog.occurred_at >= since,
    )
    total, actors, last = session.execute(
        select(
            func.count(), func.count(QueryLog.actor_id.distinct()), func.max(QueryLog.occurred_at)
        ).where(*where)
    ).one()
    by_channel = {
        (channel or "unknown"): n
        for channel, n in session.execute(
            select(QueryLog.channel, func.count()).where(*where).group_by(QueryLog.channel)
        )
    }
    return CodeModelUsage(
        days=days, total=total or 0, actors=actors or 0, last_at=last, by_channel=by_channel
    )


def of_model(
    session: Session, tenant: str, space_id: str, repo: CodeRepo, code: str, instance: str
) -> CodeDependents:
    uses = impact.reports_using(session, tenant, [instance])
    environments = [
        env.name
        for env in session.scalars(
            select(CodeEnvironment).where(
                CodeEnvironment.repo_id == repo.id, CodeEnvironment.change_id.is_(None)
            )
        )
        if code in (env.row_policies or {})
    ]
    metrics = [
        CodeDependentMetric(id=m.id, code=m.code, name=m.name, status=m.status)
        for m in session.scalars(
            select(Metric)
            .where(Metric.tenant_id == tenant, Metric.model_id == instance)
            .order_by(Metric.code)
        )
    ]
    return CodeDependents(
        reports=len(uses),
        report_spaces=len({u.space_id for u in uses}),
        access=[
            CodeDependentAccess.model_validate(r)
            for r in access_groups.references(session, tenant, space_id, code)
        ],
        row_policy_environments=sorted(environments),
        metrics=metrics,
        usage=usage(session, tenant, instance),
    )


def retire_candidates(
    session: Session,
    principal: Principal,
    tenant: str,
    space_id: str,
    model_code: str,
    model_instance: str,
    decoded: list[Any],
    files: dict[str, str],
    blobs: dict[str, str],
) -> list[tuple[CodeRetireDataset, CodeApplyItem]]:

    from db.models import TableAsset
    from modules.codebase import instances, references
    from modules.data_platform import version_references

    index = references.Index([d.resource for d in decoded], files)
    me = ("model", model_code)
    out: list[tuple[CodeRetireDataset, CodeApplyItem]] = []
    now = datetime.now(timezone.utc)
    for kind, code in sorted(index.edges.get(me, set())):
        if kind != "dataset" or index.used_by((kind, code)) - {me}:
            continue
        resource = index.by_ref[(kind, code)]
        found = next((d for d in decoded if d.resource is resource), None)
        name = str(getattr(getattr(found, "definition", None), "name", "") or code)
        instance = instances.resolve(session, "dataset", tenant, "production", space_id, code)
        assets = session.scalars(
            select(TableAsset.id).where(
                TableAsset.owner_dataset_id == instance, TableAsset.origin == "dataset_internal"
            )
        ).all()
        blocked = list(
            dict.fromkeys(
                holder
                for asset in assets
                for holder in version_references.holders(
                    session,
                    asset,
                    now=now,
                    ignore=version_references.RECYCLE_IGNORED,
                    released_by=(model_instance,),
                )
                if not holder.startswith("等共 ")
            )
        )
        held = row_policy.table_blockers(
            session, principal, {asset: None for asset in assets}, lock=False
        )
        if held:
            blocked.append(held)
        prefix = resource.directory + "/" if resource.directory else ""
        out.append(
            (
                CodeRetireDataset(code=code, name=name, blocked=blocked),
                CodeApplyItem(
                    kind="dataset",
                    code=code,
                    op="delete",
                    base={p[len(prefix) :]: b for p, b in blobs.items() if p.startswith(prefix)},
                ),
            )
        )
    return out
