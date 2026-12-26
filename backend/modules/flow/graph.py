from __future__ import annotations

import json
from dataclasses import dataclass, field

from pydantic import ValidationError

from contracts.errors import ErrorCode, InvalidRequestError
from contracts.flow import NODE_TRAITS, FlowEdge, FlowNode, FlowSpec, NodePosition
from modules.flow import registry
from modules.flow.variables import VariablePool

NEEDS_INPUT = frozenset(k for k, t in NODE_TRAITS.items() if t.needs_input)
MERGES = frozenset(k for k, t in NODE_TRAITS.items() if t.merges)


START = "start"
END = "end"


@dataclass
class Graph:
    nodes: dict[str, FlowNode]

    downstream: dict[str, list[tuple[str, str | None]]] = field(default_factory=dict)

    indegree: dict[str, int] = field(default_factory=dict)

    @property
    def roots(self) -> list[str]:

        entry = [nid for nid, node in self.nodes.items() if node.kind == START]
        if entry:
            return entry

        return [nid for nid, count in self.indegree.items() if count == 0]

    def by_label(self, label: str) -> FlowNode | None:
        return next((n for n in self.nodes.values() if n.label == label), None)


def _config_text(node: FlowNode) -> str:

    skip = registry.spec_of(node).traits.literal_fields
    config = {k: v for k, v in node.config.items() if k not in skip}
    return json.dumps(config, ensure_ascii=False)


def _ancestors(graph: Graph) -> dict[str, set[str]]:

    result: dict[str, set[str]] = {nid: set() for nid in graph.nodes}

    upstream: dict[str, list[str]] = {nid: [] for nid in graph.nodes}
    for source, targets in graph.downstream.items():
        for target, _handle in targets:
            upstream[target].append(source)

    order = _topological_order(graph)
    for nid in order:
        for parent in upstream[nid]:
            result[nid].add(parent)
            result[nid] |= result[parent]
    return result


def _topological_order(graph: Graph) -> list[str]:
    remaining = dict(graph.indegree)
    queue = [nid for nid, count in remaining.items() if count == 0]
    order: list[str] = []
    while queue:
        nid = queue.pop(0)
        order.append(nid)
        for target, _handle in graph.downstream.get(nid, []):
            remaining[target] -= 1
            if remaining[target] == 0:
                queue.append(target)
    return order


def build(spec: FlowSpec) -> Graph:

    if not spec.nodes:
        raise InvalidRequestError("工作流是空的", code=ErrorCode.INVALID_CONFIG)

    nodes = {n.id: n for n in spec.nodes}
    if len(nodes) != len(spec.nodes):
        raise InvalidRequestError(
            "节点编码重复。编码是节点的身份，运行记录、连线、接口调用都按它寻址，必须唯一。",
            code=ErrorCode.INVALID_CONFIG,
        )

    graph = Graph(
        nodes=nodes,
        downstream={nid: [] for nid in nodes},
        indegree={nid: 0 for nid in nodes},
    )
    seen_edges: set[tuple[str, str]] = set()
    for edge in spec.edges:
        if edge.source not in nodes or edge.target not in nodes:
            raise InvalidRequestError(
                f"连线 {edge.source} → {edge.target} 指向了不存在的节点",
                code=ErrorCode.INVALID_CONFIG,
            )
        if (edge.source, edge.target) in seen_edges:
            continue
        seen_edges.add((edge.source, edge.target))
        graph.downstream[edge.source].append((edge.target, edge.handle))
        graph.indegree[edge.target] += 1

    _validate_boundaries(graph)

    if not graph.roots:
        raise InvalidRequestError("没有起点，图里有环", code=ErrorCode.INVALID_CONFIG)

    order = _topological_order(graph)
    if len(order) != len(nodes):
        stuck = sorted(set(nodes) - set(order))
        raise InvalidRequestError(
            f"这些节点在环里或依赖不可达：{'、'.join(nodes[n].label for n in stuck)}",
            code=ErrorCode.INVALID_CONFIG,
        )

    _validate_references(graph)
    _validate_kinds(graph)
    _validate_configs(graph)
    return graph


_GLOBAL_VARS = frozenset({"secret", "var"})


def _label_index(graph: Graph) -> dict[str, list[str]]:

    index: dict[str, list[str]] = {}
    for nid, node in graph.nodes.items():
        index.setdefault(node.label, []).append(nid)
    return index


def _validate_references(graph: Graph) -> None:

    ancestors = _ancestors(graph)
    by_label = _label_index(graph)
    scanner = VariablePool()
    for nid, node in graph.nodes.items():
        allowed = {graph.nodes[a].label for a in ancestors[nid]}
        local = frozenset(registry.spec_of(node).traits.local_vars) | _GLOBAL_VARS
        for label in scanner.referenced_labels(_config_text(node)):
            if label in local:
                continue

            if len(by_label.get(label, [])) > 1:
                raise InvalidRequestError(
                    f"节点「{node.label}」引用的「{label}」同时指向 "
                    f"{len(by_label[label])} 个节点（{'、'.join(by_label[label])}）。"
                    f"给其中一个换个名字。",
                    code=ErrorCode.INVALID_CONFIG,
                )
            if label not in allowed:
                exists = label in by_label
                reason = "它不在这个节点的上游" if exists else "没有这个节点"
                raise InvalidRequestError(
                    f"节点「{node.label}」引用了「{label}」，但{reason}。"
                    f"可引用的有：{'、'.join(sorted(allowed)) or '（它是起点，没有上游）'}",
                    code=ErrorCode.INVALID_CONFIG,
                )


def _validate_boundaries(graph: Graph) -> None:

    starts = [n for n in graph.nodes.values() if n.kind == START]
    ends = [n for n in graph.nodes.values() if n.kind == END]
    for found, name in ((starts, "开始"), (ends, "结束")):
        if len(found) != 1:
            raise InvalidRequestError(
                f"每张图要有且只有一个「{name}」节点，现在有 {len(found)} 个",
                code=ErrorCode.INVALID_CONFIG,
            )
    start, end = starts[0], ends[0]

    if graph.indegree[start.id] != 0:
        raise InvalidRequestError(
            f"「{start.label}」是入口，不能有上游", code=ErrorCode.INVALID_CONFIG
        )
    if graph.downstream[end.id]:
        raise InvalidRequestError(
            f"「{end.label}」是出口，后面不能再接节点", code=ErrorCode.INVALID_CONFIG
        )


def require_complete(graph: Graph) -> None:

    start = next(n for n in graph.nodes.values() if n.kind == START)
    end = next(n for n in graph.nodes.values() if n.kind == END)

    starved = [
        graph.nodes[nid].label
        for nid, count in graph.indegree.items()
        if count == 0 and registry.spec_of(graph.nodes[nid]).traits.needs_input and nid != start.id
    ]
    if starved:
        raise InvalidRequestError(
            f"这些节点要吃上游的数据，却没有上游：{'、'.join(starved)}",
            code=ErrorCode.INVALID_CONFIG,
        )

    orphans = [
        graph.nodes[nid].label
        for nid, count in graph.indegree.items()
        if count == 0 and nid != start.id
    ]
    if orphans:
        raise InvalidRequestError(
            f"这些节点没有上游，连不到「{start.label}」：{'、'.join(orphans)}。"
            f"发布之后是调度在跑，没人看着——连不上的节点会被静默跳过。",
            code=ErrorCode.INVALID_CONFIG,
        )

    dead_ends = [
        graph.nodes[nid].label
        for nid, targets in graph.downstream.items()
        if not targets and nid != end.id
    ]
    if dead_ends:
        raise InvalidRequestError(
            f"这些节点后面断了，走不到「{end.label}」：{'、'.join(dead_ends)}。"
            f"所有路径都汇到「{end.label}」，「这一版跑完了」才是个确定的事实。",
            code=ErrorCode.INVALID_CONFIG,
        )


def _validate_kinds(graph: Graph) -> None:

    for nid, node in graph.nodes.items():
        if node.kind == "condition":
            handles = {handle for _, handle in graph.downstream[nid]}
            if not handles <= {"true", "false"} or None in handles:
                raise InvalidRequestError(
                    f"条件节点「{node.label}」的每条出边都要标明走 true 还是 false 分支",
                    code=ErrorCode.INVALID_CONFIG,
                )
            if not handles:
                raise InvalidRequestError(
                    f"条件节点「{node.label}」没有下游，判断了也没用",
                    code=ErrorCode.INVALID_CONFIG,
                )
        else:
            if any(handle is not None for _, handle in graph.downstream[nid]):
                raise InvalidRequestError(
                    f"只有条件节点才有 true/false 出口，「{node.label}」不是",
                    code=ErrorCode.INVALID_CONFIG,
                )
        if node.kind == "aggregate" and graph.indegree[nid] < 2:
            raise InvalidRequestError(
                f"「{node.label}」是汇聚节点，至少要接两条上游——"
                f"只有一条的话它什么也没做，直接连过去就行",
                code=ErrorCode.INVALID_CONFIG,
            )
        if node.kind in ("land", "write"):
            after = [graph.nodes[t].kind for t, _ in graph.downstream[nid]]
            if any(kind != END for kind in after):
                raise InvalidRequestError(
                    f"「{node.label}」后面只能接「结束」——数据已经写出去了，"
                    f"再往下做的事不属于这条管道",
                    code=ErrorCode.INVALID_CONFIG,
                )


def _validate_configs(graph: Graph) -> None:

    for node in graph.nodes.values():
        model = registry.spec_of(node).traits.config_model
        try:
            model.model_validate(node.config)
        except ValidationError as exc:
            raise InvalidRequestError(
                f"「{node.label}」的配置不对：{_first_problem(exc)}",
                code=ErrorCode.INVALID_CONFIG,
            ) from exc


def _first_problem(exc: ValidationError) -> str:

    err = exc.errors()[0]
    field = ".".join(str(x) for x in err["loc"]) or "配置"
    if err["type"] == "extra_forbidden":
        return f"多了一个「{field}」，这个节点不认识它（是不是旧版本存下来的？）"
    if err["type"] == "missing":
        return f"缺少「{field}」"
    return f"「{field}」{err['msg']}"


def migrate_configs(spec: FlowSpec) -> FlowSpec:

    migrated: list[FlowNode] = []
    for node in spec.nodes:
        try:
            model = registry.spec_of(node).traits.config_model
        except InvalidRequestError:
            migrated.append(node)
            continue
        try:
            config = model.model_validate(node.config).model_dump(mode="json")
        except ValidationError:
            migrated.append(node)
            continue
        migrated.append(node.model_copy(update={"config": config}))
    return spec.model_copy(update={"nodes": migrated})


def normalize(spec: FlowSpec) -> FlowSpec:

    if not spec.nodes:
        return spec
    kinds = {n.kind for n in spec.nodes}
    if START in kinds and END in kinds:
        return spec

    nodes = list(spec.nodes)
    edges = list(spec.edges)
    taken = {n.id for n in nodes}
    labels = {n.label for n in nodes}

    def fresh(base: str, label: str) -> tuple[str, str]:
        nid, name, i = base, label, 1
        while nid in taken or name in labels:
            i += 1
            nid, name = f"{base}_{i}", f"{label}{i}"
        taken.add(nid)
        labels.add(name)
        return nid, name

    xs = [n.position.x for n in nodes if n.position] or [80.0]
    ys = [n.position.y for n in nodes if n.position] or [80.0]
    column = sum(xs) / len(xs)

    if START not in kinds:
        roots = [n.id for n in nodes if all(e.target != n.id for e in edges)]
        nid, label = fresh(START, "开始")
        nodes.insert(
            0,
            FlowNode(
                id=nid,
                kind=START,
                label=label,
                position=NodePosition(x=column, y=min(ys) - 140),
            ),
        )
        edges.extend(FlowEdge(source=nid, target=r) for r in roots)
    if END not in kinds:
        leaves = [n.id for n in nodes if all(e.source != n.id for e in edges)]
        nid, label = fresh(END, "结束")
        nodes.append(
            FlowNode(
                id=nid, kind=END, label=label, position=NodePosition(x=column, y=max(ys) + 160)
            )
        )

        edges.extend(FlowEdge(source=leaf, target=nid) for leaf in leaves)

    return FlowSpec(nodes=nodes, edges=edges, variables=list(spec.variables))


def truncate_to(spec: FlowSpec, node_id: str) -> FlowSpec:

    graph = build(spec)
    if node_id not in graph.nodes:
        raise InvalidRequestError(f"节点 {node_id} 不在图里", code=ErrorCode.INVALID_CONFIG)

    keep = _ancestors(graph)[node_id] | {node_id}

    if graph.nodes[node_id].kind != END:
        keep -= {nid for nid, node in graph.nodes.items() if node.kind == END}

    partial = FlowSpec(
        nodes=[n for n in spec.nodes if n.id in keep],
        edges=[e for e in spec.edges if e.source in keep and e.target in keep],
        variables=list(spec.variables),
    )
    return normalize(partial)


def input_nodes(graph: Graph, node_id: str) -> list[str]:

    return [
        source
        for source, targets in graph.downstream.items()
        if any(target == node_id for target, _ in targets)
    ]


__all__ = ["END", "START", "Graph", "build", "input_nodes", "normalize", "truncate_to"]
