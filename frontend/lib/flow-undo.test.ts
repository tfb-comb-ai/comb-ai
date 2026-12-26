import { describe, expect, it } from "vitest";

import type { FlowSpec } from "./contracts.gen";
import { describeFlowChange, nodeFromClip } from "./flow-undo";

const node = (id: string, label: string, x = 0) => ({
  id,
  kind: "http",
  label,
  version: "1",
  request_timeout_seconds: 60,
  config: { url: "https://a" },
  position: { x, y: 0 },
  retry: null,
});
const spec = (nodes: ReturnType<typeof node>[], edges: [string, string][] = []) =>
  ({
    variables: [],
    nodes,
    edges: edges.map(([source, target]) => ({ source, target, handle: null })),
  }) as unknown as FlowSpec;

describe("工作流的动作列表", () => {
  it("加节点、连线：写节点名", () => {
    const before = spec([node("a", "取数")]);
    const after = spec([node("a", "取数"), node("b", "写库")], [["a", "b"]]);
    const label = describeFlowChange(before, after);
    expect(label).toContain("写库");
    expect(label).toContain("取数 → 写库");
  });
  it("改了节点配置", () => {
    const before = spec([node("a", "取数")]);
    const changed = node("a", "取数");
    changed.config = { url: "https://b" };
    expect(describeFlowChange(before, spec([changed]))).toContain("取数");
  });
  it("只拖了位置：调整布局，不算改了节点", () => {
    const before = spec([node("a", "取数", 0)]);
    const label = describeFlowChange(before, spec([node("a", "取数", 200)]));
    expect(label).not.toContain("取数");
  });
});

describe("粘贴节点", () => {
  it("认「复制配置」拷出来的 JSON", () => {
    const text = JSON.stringify({
      kind: "http",
      label: "取数",
      version: "1",
      config: { url: "x" },
    });
    expect(nodeFromClip(text, (kind) => kind === "http")).toMatchObject({
      kind: "http",
      label: "取数",
    });
  });
  it("不认识的种类、开始结束节点、普通文字都不粘", () => {
    const known = (kind: string) => kind === "http";
    expect(
      nodeFromClip(JSON.stringify({ kind: "start", label: "开始", config: {} }), known),
    ).toBeNull();
    expect(nodeFromClip("取数", known)).toBeNull();
    expect(nodeFromClip(JSON.stringify({ label: "x" }), known)).toBeNull();
  });
});
