from __future__ import annotations

from typing import TYPE_CHECKING

from pydantic import ValidationError

from contracts.errors import ErrorCode, InvalidRequestError
from contracts.flow import FlowNode
from modules.flow import registry
from modules.flow.builtin_checks import _CHECKERS as _CHECKERS
from modules.flow.builtin_checks import checker_of as checker_of

if TYPE_CHECKING:
    from modules.flow.graph import Graph


def method_of(node: FlowNode) -> str:

    return str(node.config.get("method", "GET")).upper()


def safe_to_repeat(node: FlowNode) -> bool:

    try:
        traits = registry.spec_of(node).traits
    except InvalidRequestError:
        return False
    if traits.repeatable == "always":
        return True
    if traits.repeatable == "read_only_method":
        return method_of(node) in ("GET", "HEAD")
    return False


def problems_of(node: FlowNode) -> list[str]:

    spec = registry.spec_of(node)
    problems: list[str] = []
    if node.retry and node.retry.attempts and not safe_to_repeat(node):
        problems.append(
            "配了自动重试，但这个节点不能重试——重跑它会向上游多产生一件事"
            "（再提交一次任务、再写一遍库）。这条设置不会生效，去「高级」里关掉"
        )

    model = spec.traits.config_model
    try:
        config = model.model_validate(node.config)
    except ValidationError:
        return problems
    checker = spec.checker
    return problems + (checker(config) if checker else [])


def require_ready(graph: Graph, *, only: str | None = None) -> None:

    targets = [graph.nodes[only]] if only else list(graph.nodes.values())
    found: list[str] = []
    for node in targets:
        for problem in problems_of(node):
            found.append(f"「{node.label}」{problem}")
    if not found:
        return
    head = "有 1 处没配完：" if len(found) == 1 else f"有 {len(found)} 处没配完："
    raise InvalidRequestError(head + "；".join(found), code=ErrorCode.INVALID_CONFIG)


__all__ = ["checker_of", "problems_of", "require_ready"]
