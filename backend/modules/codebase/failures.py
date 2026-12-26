from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import Any

from sqlalchemy.exc import SQLAlchemyError

from contracts.code import CodeFailureIssue
from contracts.errors import AppError
from modules.codebase.codecs import Issue, Resource
from modules.semantic_models.checks import views_using

MAX_ISSUES = 500
_MEMBER_KINDS = {"dimensions", "measures", "segments"}


def unexpected(error: Exception, ref: str) -> str:

    if isinstance(error, SQLAlchemyError):
        return f"平台数据库出错，请稍后重试；仍然失败请联系管理员，并提供编号 {ref}"
    return f"{type(error).__name__}: {error}"


def summary(lead: str, messages: Sequence[str]) -> str:

    first = messages[0] if messages else ""
    if len(first) > 300:
        first = first[:300] + "…"
    if len(messages) <= 1:
        return f"{lead}{first}"
    return f"{lead}{len(messages)} 处问题，第一处：{first}"


def model_issues(
    code: str, name: str, native: dict[str, Any], raw: Iterable[dict[str, Any]]
) -> list[CodeFailureIssue]:

    out: list[CodeFailureIssue] = []
    for item in raw:
        path = [str(part) for part in item.get("path") or []]
        member = len(path) >= 4 and path[0] == "cubes" and path[2] in _MEMBER_KINDS
        out.append(
            CodeFailureIssue(
                resource_kind="model",
                resource_code=code,
                resource_name=name,
                path=path,
                code=str(item.get("code") or ""),
                message=str(item.get("message") or ""),
                severity=item.get("severity") or "error",
                views=views_using(native, path[1], path[3]) if member else [],
            )
        )
    return out


def file_issues(
    resources: Sequence[Resource], issues: Iterable[Issue], owner: Resource | None = None
) -> list[CodeFailureIssue]:

    out: list[CodeFailureIssue] = []
    for item in issues:
        found = owner or max(
            (
                r
                for r in resources
                if not r.directory
                or item.path == r.directory
                or item.path.startswith(f"{r.directory}/")
            ),
            key=lambda r: len(r.directory),
            default=None,
        )
        out.append(
            CodeFailureIssue(
                resource_kind=found.kind if found else "file",
                resource_code=found.code if found else item.path,
                path=[item.path],
                message=item.message,
                severity=item.severity,
            )
        )
    return out


def dump(issues: Iterable[CodeFailureIssue]) -> list[dict[str, Any]]:
    return [issue.model_dump(mode="json") for issue in list(issues)[:MAX_ISSUES]]


def of_error(error: Exception) -> list[dict[str, Any]]:

    params = error.params if isinstance(error, AppError) else None
    issues = params.get("issues") if isinstance(params, dict) else None
    return list(issues)[:MAX_ISSUES] if isinstance(issues, list) else []
