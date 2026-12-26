import { describe, expect, it } from "vitest";

import {
  ancestorsOf,
  availableVars,
  flowOrder,
  freshCode,
  freshName,
  rewriteRefs,
} from "./flow-vars";

const NODES = [
  {
    id: "s",
    data: { kind: "start" as const, label: "开始", config: { params: { year: "2026" } } },
  },
  { id: "a", data: { kind: "http" as const, label: "取数", config: {} } },
  { id: "b", data: { kind: "transform" as const, label: "清洗", config: {} } },
  { id: "c", data: { kind: "http" as const, label: "另一条", config: {} } },
];
const EDGES = [
  { source: "s", target: "a" },
  { source: "a", target: "b" },
  { source: "s", target: "c" },
];

describe("ancestorsOf", () => {
  it("只往上走，不把兄弟分支算进来", () => {
    expect(ancestorsOf("b", EDGES).sort()).toEqual(["a", "s"]);
  });
});

describe("availableVars", () => {
  it("和后端校验一致：只列祖先，兄弟分支不出现", () => {
    const labels = availableVars(NODES, EDGES, "b").flatMap((g) => g.items.map((i) => i.ref));
    expect(labels).toContain("{{取数}}");
    expect(labels).toContain("{{开始.year}}");
    expect(labels.some((r) => r.includes("另一条"))).toBe(false);
  });

  it("开始节点列出声明过的启动参数", () => {
    const group = availableVars(NODES, EDGES, "a").find((g) => g.label.startsWith("开始"))!;
    expect(group.items.map((i) => i.name)).toContain("year");
  });

  it("跑过之后能列出上游真实产出的字段", () => {
    const steps = [
      {
        node_id: "a",
        label: "取数",
        kind: "http" as const,
        status: "success" as const,
        row_count: 2,
        duration_ms: 1,
        sample: [{ Entity: "21040", Amount: "1.5" }],
      },
    ];
    const refs = availableVars(NODES, EDGES, "b", steps).flatMap((g) => g.items.map((i) => i.ref));
    expect(refs).toContain("{{取数.0.Entity}}");
    expect(refs).toContain("{{取数.count}}");
  });

  it("起点没有上游，选择器该是空的", () => {
    expect(availableVars(NODES, EDGES, "s")).toEqual([]);
  });
});

describe("rewriteRefs：改名要连带改引用", () => {
  it("只换节点名那一段，路径原样保留", () => {
    expect(rewriteRefs("{{取数.0.Entity}}", "取数", "拉明细")).toBe("{{拉明细.0.Entity}}");
    expect(rewriteRefs("{{ 取数 }}", "取数", "拉明细")).toBe("{{拉明细}}");
  });

  it("不动同名前缀的其它节点", () => {
    expect(rewriteRefs("{{取数备份.count}}", "取数", "拉明细")).toBe("{{取数备份.count}}");
  });

  it("深入对象和数组", () => {
    const config = {
      url: "http://x/{{取数}}",
      headers: { token: "Bearer {{取数.0.tk}}" },
      rules: [{ source: "{{取数.count}}" }],
    };
    expect(rewriteRefs(config, "取数", "A")).toEqual({
      url: "http://x/{{A}}",
      headers: { token: "Bearer {{A.0.tk}}" },
      rules: [{ source: "{{A.count}}" }],
    });
  });

  it("一段文本里的多个引用都换", () => {
    expect(rewriteRefs("{{a}} 和 {{a.count}} 和 {{b}}", "a", "c")).toBe(
      "{{c}} 和 {{c.count}} 和 {{b}}",
    );
  });
});

describe("flowOrder：按数据流排，不按添加顺序", () => {
  const nodes = [
    { id: "e", data: { kind: "end" as const, label: "结束", config: {} } },
    { id: "b", data: { kind: "transform" as const, label: "清洗", config: {} } },
    { id: "s", data: { kind: "start" as const, label: "开始", config: {} } },
    { id: "a", data: { kind: "http" as const, label: "取数", config: {} } },
  ];
  const edges = [
    { source: "s", target: "a" },
    { source: "a", target: "b" },
    { source: "b", target: "e" },
  ];

  it("开始在最前，结束在最后", () => {
    expect(flowOrder(nodes, edges).map((n) => n.id)).toEqual(["s", "a", "b", "e"]);
  });

  it("有环时不丢节点——编辑中间态很常见", () => {
    const cyclic = [
      { source: "s", target: "a" },
      { source: "a", target: "b" },
      { source: "b", target: "a" },
    ];
    expect(
      flowOrder(nodes, cyclic)
        .map((n) => n.id)
        .sort(),
    ).toEqual(["a", "b", "e", "s"]);
  });

  it("分支各自排在自己的上游后面", () => {
    const branch = [
      { id: "s", data: { kind: "start" as const, label: "开始", config: {} } },
      { id: "y", data: { kind: "land" as const, label: "落地", config: {} } },
      { id: "c", data: { kind: "condition" as const, label: "判断", config: {} } },
    ];
    const order = flowOrder(branch, [
      { source: "s", target: "c" },
      { source: "c", target: "y" },
    ]).map((n) => n.id);
    expect(order.indexOf("c")).toBeLessThan(order.indexOf("y"));
    expect(order[0]).toBe("s");
  });
});

describe("freshCode / freshName：唯一键用户无感知", () => {
  it("编码可读且不重复", () => {
    expect(freshCode("http", [])).toBe("http_1");
    expect(freshCode("http", ["http_1", "http_2"])).toBe("http_3");
  });

  it("同类型节点加第二个时名字自动加序号", () => {
    expect(freshName("HTTP 请求", [])).toBe("HTTP 请求");
    expect(freshName("HTTP 请求", ["HTTP 请求"])).toBe("HTTP 请求 2");
    expect(freshName("HTTP 请求", ["HTTP 请求", "HTTP 请求 2"])).toBe("HTTP 请求 3");
  });
});
