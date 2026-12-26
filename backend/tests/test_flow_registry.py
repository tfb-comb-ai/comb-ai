from __future__ import annotations

import pytest
from pydantic import BaseModel, ConfigDict

from contracts.errors import AppError
from contracts.flow import NODE_TRAITS, FlowNode, FlowSpec, NodeTraits
from modules.flow import registry
from modules.flow.checks import safe_to_repeat
from modules.flow.graph import MERGES, NEEDS_INPUT
from modules.flow.nodes import RUNNERS


def node(kind: str = "http", **kw: object) -> FlowNode:
    return FlowNode(id="n", kind=kind, label="节点", **kw)  # type: ignore[arg-type]


def test_一处登记就够了():

    assert set(NODE_TRAITS) == set(RUNNERS)
    assert set(NODE_TRAITS) == set(registry.REGISTRY)


def test_图校验的那几张集合是派生出来的():

    assert {k for k, t in NODE_TRAITS.items() if t.needs_input} == NEEDS_INPUT
    assert {k for k, t in NODE_TRAITS.items() if t.merges} == MERGES


def test_不认识的版本给一句人能照着做的话():

    with pytest.raises(AppError) as caught:
        registry.spec_of(node(version="99"))
    assert "v99" in caught.value.message
    assert "v1" in caught.value.message


def test_没写版本的老图按_v1_跑():

    assert registry.spec_of(node()).version == "1"
    assert registry.spec_of(node(version="")).version == "1"


def test_保存时钉版本_读取时不钉():

    spec = FlowSpec(nodes=[node(), node("poll")], edges=[])
    assert [n.version for n in spec.nodes] == ["", ""]
    registry.pin_versions(spec)
    assert [n.version for n in spec.nodes] == ["1", "1"]


def test_钉过的版本不会被后来的最新版盖掉():

    spec = FlowSpec(nodes=[node(version="1")], edges=[])
    registry.REGISTRY["http"]["2"] = registry.REGISTRY["http"]["1"]
    try:
        assert registry.latest_of("http") == "2"
        registry.pin_versions(spec)
        assert spec.nodes[0].version == "1", "已经钉过的图被升级了——这正是要防的事"

        fresh = FlowSpec(nodes=[node()], edges=[])
        registry.pin_versions(fresh)
        assert fresh.nodes[0].version == "2"
    finally:
        del registry.REGISTRY["http"]["2"]


def test_自检报得出解析不到的节点():

    stale = registry.unresolvable([node(version="7"), node("poll")])
    assert stale == ["节点（http v7）"]


def test_能力声明和实际行为对得上():

    assert [k for k, t in NODE_TRAITS.items() if t.writes_data_plane] == ["land"]

    assert not safe_to_repeat(node("land"))

    assert NODE_TRAITS["http"].outbound and NODE_TRAITS["notify"].outbound


def test_核心节点是图语义那四个():

    assert {k for k, t in NODE_TRAITS.items() if t.core} == {
        "start",
        "end",
        "condition",
        "aggregate",
    }


def test_检查器收到的是配置模型不是节点():

    from modules.flow import checks

    for kind, traits in NODE_TRAITS.items():
        checker = checks.checker_of(kind)
        if checker is None:
            continue

        checker(traits.config_model())


def test_version_contract_drives_validation_migration_and_execution(monkeypatch):
    from modules.flow import checks, graph
    from modules.flow.engine import GraphEngine
    from modules.flow.nodes import NodeOutput

    class ConfigV2(BaseModel):
        model_config = ConfigDict(extra="forbid")
        expression: str = ""
        template: str = ""

    def run_v2(node, ctx):
        return NodeOutput(value=ConfigV2.model_validate(node.config).expression)

    monkeypatch.setitem(registry.REGISTRY, "http", dict(registry.REGISTRY["http"]))
    registry.register(
        registry.NodeSpec(
            kind="http",
            version="2",
            traits=NodeTraits(
                config_model=ConfigV2,
                local_vars=("item",),
                literal_fields=("template",),
                repeatable="never",
            ),
            impls={"http": run_v2},
            checker=lambda config: [] if config.expression else ["缺少表达式"],
        )
    )
    current = node(version="2", config={"expression": "{{item.value}}", "template": "{{ free }}"})
    spec = graph.normalize(FlowSpec(nodes=[current], edges=[]))
    graph.build(spec)
    assert checks.problems_of(current) == []
    assert checks.problems_of(node(version="2")) == ["缺少表达式"]
    assert not checks.safe_to_repeat(current)
    assert checks.safe_to_repeat(node(version="1", config={"url": "https://example.com"}))
    migrated = graph.migrate_configs(spec)
    assert next(n for n in migrated.nodes if n.id == "n").config == current.config
    assert GraphEngine._attempt(current, None).value == "{{item.value}}"

    with pytest.raises(AppError):
        graph.build(
            graph.normalize(FlowSpec(nodes=[current.model_copy(update={"version": "1"})], edges=[]))
        )
    assert "没填地址" in checks.problems_of(node(version="1"))


def test_missing_version_is_rejected_before_upstream_execution():
    from modules.flow import graph

    spec = graph.normalize(FlowSpec(nodes=[node(version="99")], edges=[]))
    with pytest.raises(AppError, match="v99"):
        graph.build(spec)

    assert graph.migrate_configs(spec).nodes[1].config == {}


def test_registration_rejects_overwrite_invalid_version_and_control_changes(monkeypatch):
    from dataclasses import replace

    monkeypatch.setitem(registry.REGISTRY, "http", dict(registry.REGISTRY["http"]))
    original = registry.spec_of(node(version="1"))
    invalid = [
        original,
        replace(original, version="latest"),
        replace(original, version="2", impls={}),
        replace(original, version="2", traits=original.traits.model_copy(update={"merges": True})),
        replace(registry.REGISTRY["condition"]["1"], version="2"),
    ]
    for spec in invalid:
        with pytest.raises(ValueError):
            registry.register(spec)
    assert registry.spec_of(node(version="1")) is original
    assert registry.versions_of("http") == ["1"]


def test_catalog_describes_each_version_without_requiring_config_values(monkeypatch):
    from dataclasses import replace

    class ConfigV2(BaseModel):
        target: str
        tags: list[str] = []

    monkeypatch.setitem(registry.REGISTRY, "http", dict(registry.REGISTRY["http"]))
    registry.register(
        replace(
            registry.spec_of(node(version="1")),
            version="2",
            traits=NodeTraits(config_model=ConfigV2, repeatable="never"),
            checker=None,
        )
    )
    catalog = [item.model_dump(mode="json") for item in registry.describe_nodes()]
    versions = {item["version"]: item for item in catalog if item["kind"] == "http"}
    assert versions["1"]["repeatable"] == "read_only_method"
    assert versions["1"]["latest"] is False
    assert versions["2"]["latest"] is True
    assert versions["2"]["default_config"] == {"tags": []}
    assert versions["2"]["config_schema"]["required"] == ["target"]
    assert "runner" not in versions["2"] and "impls" not in versions["2"]
