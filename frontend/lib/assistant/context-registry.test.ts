import { describe, expect, it, vi } from "vitest";

import { MAX_CONTEXT_ITEMS, createContextRegistry } from "./context-registry";
import type { ChatContextItem } from "@/lib/assistant.gen";

const model = { kind: "semantic_model", id: "valuation", label: "估值模型" };
const view = { kind: "view", id: "valuation.holdings", label: "持仓" };

describe("页面上下文登记表", () => {
  it("登记后能取到，撤销后没有", () => {
    const registry = createContextRegistry();
    const off = registry.register(model);
    expect(registry.items()).toEqual([model]);
    off();
    expect(registry.items()).toEqual([]);
  });

  it("同一个对象被两处登记只算一个，两处都撤销了才消失", () => {
    const registry = createContextRegistry();
    const a = registry.register(model);
    const b = registry.register({ ...model, label: "估值模型（新名字）" });
    expect(registry.items()).toHaveLength(1);
    expect(registry.items()[0]!.label).toBe("估值模型（新名字）");
    a();
    expect(registry.items()).toHaveLength(1);
    b();
    expect(registry.items()).toEqual([]);
  });

  it("最多 8 条，超出的丢掉最早登记的（请求体的上限也是 8，多了服务端会拒）", () => {
    const registry = createContextRegistry();
    for (let i = 0; i < MAX_CONTEXT_ITEMS + 2; i += 1)
      registry.register({ kind: "view", id: `v${i}`, label: `视图${i}` });
    const ids = registry.items().map((item) => item.id);
    expect(ids).toHaveLength(MAX_CONTEXT_ITEMS);
    expect(ids[0]).toBe("v2");
    expect(ids.at(-1)).toBe(`v${MAX_CONTEXT_ITEMS + 1}`);
  });

  it("字段按服务端的长度上限截断（kind 32、id 200、label 200），否则整条请求 422", () => {
    const registry = createContextRegistry();
    registry.register({ kind: "k".repeat(50), id: "i".repeat(300), label: "标".repeat(300) });
    const [item] = registry.items();
    expect([item!.kind.length, item!.id.length, item!.label.length]).toEqual([32, 200, 200]);
  });

  it("用户移除一个标签：本次不再带上它；页面真的离开又回来才重新带上", () => {
    const registry = createContextRegistry();
    const off = registry.register(model);
    registry.register(view);
    registry.dismiss(model);
    expect(registry.items()).toEqual([view]);
    off();
    expect(registry.items()).toEqual([view]);
    registry.register(model);
    expect(registry.items().map((item) => item.id)).toEqual(["valuation.holdings", "valuation"]);
  });

  it("快照只在变化时换引用，变化时通知订阅者", () => {
    const registry = createContextRegistry();
    const seen = vi.fn();
    registry.subscribe(seen);
    const empty = registry.items();
    registry.dismiss(model);
    expect(registry.items()).toBe(empty);
    expect(seen).not.toHaveBeenCalled();
    const off = registry.register(model);
    expect(registry.items()).not.toBe(empty);
    off();
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

describe("上下文里的查询（问 AI）", () => {
  const query = { model_id: "m", view: "v", query: { measures: ["v.amount"] } };
  const chart = { kind: "chart", id: "c1", label: "营收", report: "d1", query };

  it("查询和所属报表原样保留", () => {
    const registry = createContextRegistry();
    registry.register(chart);
    expect(registry.items()).toEqual([chart]);
  });

  it("单条查询超过 20000 字符：丢掉这一项，其余字段保留（不截断成一个错的查询）", () => {
    const registry = createContextRegistry();
    const huge = { ...query, query: { measures: ["v.amount"], filters: ["x".repeat(20_000)] } };
    registry.register({ ...chart, query: huge });
    expect(registry.items()).toEqual([{ kind: "chart", id: "c1", label: "营收", report: "d1" }]);
  });

  it("看板各图块的查询合计超过 60000 字符、或多于 12 个：整项 queries 丢掉", () => {
    const registry = createContextRegistry();
    const big = { ...query, query: { filters: ["x".repeat(9_000)] } };
    registry.register({
      kind: "dashboard",
      id: "d1",
      label: "看板",
      queries: Array.from({ length: 8 }, (_, i) => ({ label: `图${i}`, query: big })),
    });
    expect(registry.items()[0]).toEqual({ kind: "dashboard", id: "d1", label: "看板" });
    const other = createContextRegistry();
    other.register({
      kind: "dashboard",
      id: "d2",
      label: "看板",
      queries: Array.from({ length: 13 }, (_, i) => ({ label: `图${i}`, query })),
    });
    expect(other.items()[0]!.queries).toBeUndefined();
  });

  it("合计没超就保留，标签也按 200 字符截断", () => {
    const registry = createContextRegistry();
    registry.register({
      kind: "dashboard",
      id: "d1",
      label: "看板",
      queries: [{ label: "图".repeat(300), query }],
    });
    const [item] = registry.items();
    expect(item!.queries).toHaveLength(1);
    expect(item!.queries![0]!.label).toHaveLength(200);
  });

  it("只变了查询、标签没变：快照换了，订阅者被通知（否则助手带的是旧查询）", () => {
    const registry = createContextRegistry();
    const notified = vi.fn();
    registry.subscribe(notified);
    const off = registry.register(chart);
    const first = registry.items();
    notified.mockClear();
    registry.register({ ...chart, query: { ...query, query: { measures: ["v.other"] } } });
    expect(registry.items()).not.toBe(first);
    expect(notified).toHaveBeenCalledTimes(1);
    expect(registry.items()[0]!.query).toEqual({ ...query, query: { measures: ["v.other"] } });
    off();
  });
});

describe("页面元素（拾取）：直接放进上下文的项", () => {
  const ART = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const element = (card: string, extra: Partial<ChatContextItem> = {}): ChatContextItem => ({
    kind: "element",
    id: `${ART}#[data-card="${card}"]`,
    label: card,
    element: {
      artifact_id: ART,
      version: 2,
      card,
      path: `[data-card="${card}"]`,
      tag: "section",
      text: "文字",
    },
    ...extra,
  });

  it("pin 之后在 items() 里，不经页面的登记；unpin 拿掉", () => {
    const registry = createContextRegistry();
    registry.pin(element("trend"));
    expect(registry.items().map((item) => item.label)).toEqual(["trend"]);
    registry.unpin(element("trend").id, "element");
    expect(registry.items()).toEqual([]);
  });

  it("同 kind + id 再放一次是替换（不重复，排到最近）", () => {
    const registry = createContextRegistry();
    registry.pin(element("a"));
    registry.pin(element("b"));
    registry.pin(element("a", { label: "新标签" }));
    expect(registry.items().map((item) => item.label)).toEqual(["b", "新标签"]);
  });

  it("和页面登记的一起受上限限制；放第 9 个时丢最早放的 pin，不丢页面登记的", () => {
    const registry = createContextRegistry();
    registry.register(model);
    registry.register(view);
    for (let i = 0; i < MAX_CONTEXT_ITEMS - 1; i += 1) registry.pin(element(`c${i}`));
    const labels = registry.items().map((item) => item.label);
    expect(labels).toHaveLength(MAX_CONTEXT_ITEMS);
    expect(labels).toEqual(["估值模型", "持仓", ...[1, 2, 3, 4, 5, 6].map((i) => `c${i}`)]);

    expect(registry.items().map((item) => item.id)).toContain("valuation");
    expect(registry.items().map((item) => item.id)).toContain("valuation.holdings");
    expect(labels).not.toContain("c0");
    expect(labels).toContain("c6");
  });

  it("登记项已经占满时刚放的 pin 不能悄悄没了：挤掉最早登记的一个（和原来“丢最早的”一致）", () => {
    const registry = createContextRegistry();
    for (let i = 0; i < MAX_CONTEXT_ITEMS; i += 1)
      registry.register({ kind: "view", id: `v${i}`, label: `视图${i}` });
    registry.pin(element("x"));
    const ids = registry.items().map((item) => item.id);
    expect(ids).toHaveLength(MAX_CONTEXT_ITEMS);
    expect(ids).toContain(element("x").id);
    expect(ids).not.toContain("v0");
  });

  it("用户在标签上点 ×（dismiss）能移除 pin；之后同一个元素再放一次又出现", () => {
    const registry = createContextRegistry();
    registry.pin(element("trend"));
    registry.dismiss(element("trend"));
    expect(registry.items()).toEqual([]);
    registry.pin(element("trend"));
    expect(registry.items()).toHaveLength(1);
  });

  it("按服务端的长度上限截断 element 的各个字段（card 64、path 300、tag 20、text 200）", () => {
    const registry = createContextRegistry();
    registry.pin({
      kind: "element",
      id: "i",
      label: "l",
      element: {
        artifact_id: ART,
        version: 1,
        card: "c".repeat(100),
        path: "p".repeat(400),
        tag: "t".repeat(40),
        text: "字".repeat(300),
      },
    });
    const e = registry.items()[0]!.element!;
    expect([e.card!.length, e.path.length, e.tag.length, e.text.length]).toEqual([
      64, 300, 20, 200,
    ]);
    expect(e.artifact_id).toBe(ART);
    expect(e.version).toBe(1);
  });

  it("拾取改进的几项（选择器、组件、样式、源码起止、附件）原样带上、按上限截断", () => {


    const registry = createContextRegistry();
    registry.pin({
      kind: "element",
      id: "i",
      label: "l",
      element: {
        artifact_id: ART,
        version: 2,
        path: "h1",
        tag: "h1",
        text: "看板",
        selector: "s".repeat(800),
        component: "trend@1",
        role: "heading",
        name: "看板",
        styles: { "font-size": "26px", color: "x".repeat(200) },
        source: { start: 10, end: 40 },
        attachment: true,
      },
    });
    const e = registry.items()[0]!.element!;
    expect(e.selector!.length).toBe(700);
    expect([e.component, e.role, e.name]).toEqual(["trend@1", "heading", "看板"]);
    expect(e.styles!["font-size"]).toBe("26px");
    expect(e.styles!.color!.length).toBe(120);
    expect(e.source).toEqual({ start: 10, end: 40 });
    expect(e.attachment).toBe(true);
  });

  it("元素项带图卡的查询（第 4 期）：太大就丢掉 query、element 保留", () => {
    const registry = createContextRegistry();
    const q = { model_id: "m", view: "v", query: { filters: ["x".repeat(20_000)] } };
    registry.pin(element("trend", { query: q }));
    const [item] = registry.items();
    expect(item!.query).toBeUndefined();
    expect(item!.element?.card).toBe("trend");
    registry.pin(element("small", { query: { model_id: "m", view: "v", query: {} } }));
    expect(registry.items().at(-1)!.query).toBeDefined();
  });

  it("订阅者在 pin / unpin 时被通知；同一份内容再 pin 一次不通知", () => {
    const registry = createContextRegistry();
    const seen = vi.fn();
    registry.subscribe(seen);
    registry.pin(element("a"));
    registry.pin(element("a"));
    expect(seen).toHaveBeenCalledTimes(1);
    registry.unpin(element("a").id, "element");
    expect(seen).toHaveBeenCalledTimes(2);
    registry.unpin(element("a").id, "element");
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it("一次性的 pin（原地发送带的元素）：请求体取走之后自己消失，别的 pin 留着", () => {
    const registry = createContextRegistry();
    registry.pin(element("stay"));
    registry.pin(element("once"), { once: true });
    expect(registry.items()).toHaveLength(2);
    registry.releaseOnce();
    expect(registry.items().map((item) => item.label)).toEqual(["stay"]);
  });
});

describe("上下文里的 Office 文件", () => {
  const office = {
    kind: "office",
    id: "F@3",
    label: "销售",
    office: { artifact_id: "F", version: 3, format: "xlsx" },
  } as ChatContextItem;

  it("开着的文件页签登记的是整份文件：office 这一段要原样带上（丢了服务端整条请求 422）", () => {
    const registry = createContextRegistry();
    registry.register(office);
    expect(registry.items()).toEqual([office]);
  });

  it("选区的位置和文字照服务端的上限截断，别的字段不动", () => {
    const registry = createContextRegistry();
    registry.register({
      ...office,
      id: "F@3#月度销售!B2",
      office: {
        artifact_id: "F",
        version: 3,
        format: "xlsx",
        sheet: "表".repeat(40),
        range: "B2",
        text: "字".repeat(300),
      },
    } as ChatContextItem);
    const sent = registry.items()[0]!.office!;
    expect(sent.sheet).toHaveLength(31);
    expect(sent.text).toHaveLength(200);
    expect(sent.range).toBe("B2");
    expect(sent.artifact_id).toBe("F");
  });
});
