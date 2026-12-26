from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass

from pydantic import BaseModel

from contracts.errors import ErrorCode, InvalidRequestError
from contracts.flow import NODE_TRAITS, FlowNode, FlowSpec, NodeDescription, NodeTraits
from modules.flow import builtin_checks
from modules.flow.nodes import RUNNERS, NodeContext, NodeOutput

Runner = Callable[[FlowNode, NodeContext], NodeOutput]


DEFAULT_VERSION = "1"


@dataclass(frozen=True)
class NodeSpec:
    kind: str
    version: str
    traits: NodeTraits
    impls: Mapping[str, Runner]
    checker: Callable[[BaseModel], list[str]] | None = None

    @property
    def runner(self) -> Runner:
        return self.impls[self.kind]


def _build() -> dict[str, dict[str, NodeSpec]]:

    table: dict[str, dict[str, NodeSpec]] = {}
    for kind, traits in NODE_TRAITS.items():
        table[kind] = {
            DEFAULT_VERSION: NodeSpec(
                kind=kind,
                version=DEFAULT_VERSION,
                traits=traits,
                impls=RUNNERS,
                checker=builtin_checks.checker_of(kind),
            )
        }
    return table


REGISTRY: dict[str, dict[str, NodeSpec]] = _build()


def register(spec: NodeSpec) -> None:

    baseline = NODE_TRAITS.get(spec.kind)
    if baseline is None:
        raise ValueError(f"尚未支持动态节点类型：{spec.kind}")
    if re.fullmatch(r"[1-9][0-9]*(?:\.(?:0|[1-9][0-9]*))*", spec.version) is None:
        raise ValueError(f"节点版本必须是正整数或点分数字：{spec.version}")
    if spec.version in REGISTRY.get(spec.kind, {}):
        raise ValueError(f"节点版本已注册：{spec.kind} v{spec.version}")
    if baseline.core or spec.traits.core or spec.traits.merges != baseline.merges:
        raise ValueError("业务节点版本不能修改核心控制或汇聚语义")
    if not callable(spec.impls.get(spec.kind)):
        raise ValueError(f"节点缺少执行函数：{spec.kind} v{spec.version}")
    if spec.checker is not None and not callable(spec.checker):
        raise ValueError("节点检查器必须可调用")
    REGISTRY.setdefault(spec.kind, {})[spec.version] = spec


def versions_of(kind: str) -> list[str]:

    return sorted(REGISTRY.get(kind, {}), key=_sort_key)


def _sort_key(version: str) -> tuple[int, ...]:
    try:
        return tuple(int(part) for part in version.split("."))
    except ValueError:
        return (0,)


def latest_of(kind: str) -> str:
    got = versions_of(kind)
    return got[-1] if got else DEFAULT_VERSION


def describe_nodes() -> list[NodeDescription]:

    return [
        NodeDescription(
            kind=kind,
            version=version,
            latest=version == latest_of(kind),
            config_schema=spec.traits.config_model.model_json_schema(),
            default_config=spec.traits.config_model.model_construct().model_dump(mode="json"),
            repeatable=spec.traits.repeatable,
            local_vars=spec.traits.local_vars,
            literal_fields=spec.traits.literal_fields,
        )
        for kind in sorted(REGISTRY)
        for version in versions_of(kind)
        for spec in [REGISTRY[kind][version]]
    ]


def spec_of(node: FlowNode) -> NodeSpec:

    by_version = REGISTRY.get(node.kind)
    if not by_version:
        raise InvalidRequestError(
            f"不认识的节点类型「{node.kind}」（节点：{node.label}）。"
            f"当前支持：{'、'.join(sorted(REGISTRY))}",
            code=ErrorCode.INVALID_CONFIG,
        )
    version = node.version or DEFAULT_VERSION
    spec = by_version.get(version)
    if spec is None:
        raise InvalidRequestError(
            f"节点「{node.label}」要的是 {node.kind} 的 v{version}，"
            f"但当前只有 v{'、v'.join(versions_of(node.kind))}。"
            "这一版实现可能已经下线了——把这个节点重新配一遍，或者装回那一版。",
            code=ErrorCode.INVALID_CONFIG,
        )
    return spec


def pin_versions(spec: FlowSpec) -> FlowSpec:

    for node in spec.nodes:
        if not node.version:
            node.version = latest_of(node.kind)
    return spec


def unresolvable(nodes: list[FlowNode]) -> list[str]:

    out: list[str] = []
    for node in nodes:
        version = node.version or DEFAULT_VERSION
        if version not in REGISTRY.get(node.kind, {}):
            out.append(f"{node.label}（{node.kind} v{version}）")
    return out


__all__ = [
    "DEFAULT_VERSION",
    "NodeSpec",
    "REGISTRY",
    "latest_of",
    "pin_versions",
    "register",
    "spec_of",
    "unresolvable",
    "versions_of",
]
