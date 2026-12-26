import { describe, expect, it } from "vitest";

import {
  cardPhase,
  createView,
  editorHref,
  wholeDiff,
  kindLabel,
  itemPhrase,
  opText,
  opViews,
  proposalKey,
  proposalOf,
  receiptLine,
  withOverrides,
} from "./proposal-view";
import type { EditChange } from "./apply-proposal";
import type { Receipt } from "./receipt";


const changeOf = (value: unknown) => value as EditChange;

const edit = (over: Record<string, unknown> = {}) => ({
  kind: "dataset",
  code: "sales",
  base: { "x.yaml": "a".repeat(40) },
  ops: [{ op: "replace_text", path: "/tables/0/source/sql", old: "select 1", new: "select 2" }],
  ...over,
});
const input = (over: Record<string, unknown> = {}) => ({
  summary: "改订单表",
  edits: [edit()],
  ...over,
});

describe("proposalOf：流式过程中入参不完整就不算一张卡片", () => {
  it("完整的提议被读出来", () => {
    const proposal = proposalOf(input())!;
    expect(proposal.summary).toBe("改订单表");
    expect(proposal.edits[0]).toMatchObject({ kind: "dataset", code: "sales" });
  });

  it.each([
    ["还没有入参", undefined],
    ["没有 summary", { edits: [edit()] }],
    ["summary 是空的", input({ summary: " " })],
    ["edits 为空", input({ edits: [] })],
    ["edits 还没写完（缺 ops）", input({ edits: [{ kind: "dataset", code: "sales", base: {} }] })],
    ["kind 不支持（明细表 / 透视表助手不碰）", input({ edits: [edit({ kind: "graphic" })] })],
    ["op 不认识", input({ edits: [edit({ ops: [{ op: "move", path: "/a" }] })] })],
    ["replace 缺 value", input({ edits: [edit({ ops: [{ op: "replace", path: "/a" }] })] })],
    [
      "replace_text 缺 new",
      input({ edits: [edit({ ops: [{ op: "replace_text", path: "/a", old: "x" }] })] }),
    ],
    ["base 里不是字符串", input({ edits: [edit({ base: { "x.yaml": 1 } })] })],
  ])("%s → null", (_name, value) => {
    expect(proposalOf(value)).toBeNull();
  });

  it("add / replace 的 value 可以是 null", () => {
    const proposal = proposalOf(
      input({ edits: [edit({ ops: [{ op: "add", path: "/description", value: null }] })] }),
    );
    expect(proposal).not.toBeNull();
  });
});

describe("proposalOf：大模型写成字符串 / 单个对象的参数也读得懂（存进历史的是原样入参）", () => {
  const op = { op: "replace_text", path: "/a", old: "x", new: "y" };
  const base = { "x.yaml": "a".repeat(40) };

  it.each([
    ["edits 是 JSON 字符串", () => input({ edits: JSON.stringify([edit()]) })],
    ["edits 是单个对象", () => input({ edits: edit() })],
    ["edits 是单个对象的 JSON 字符串", () => input({ edits: JSON.stringify(edit()) })],
    ["ops 是 JSON 字符串", () => input({ edits: [edit({ ops: JSON.stringify([op]) })] })],
    ["ops 是单个对象", () => input({ edits: [edit({ ops: op })] })],
    ["base 是 JSON 字符串", () => input({ edits: [edit({ base: JSON.stringify(base) })] })],
  ])("%s", (_name, make) => {
    const proposal = proposalOf(make())!;
    expect(proposal.edits).toHaveLength(1);
    expect(changeOf(proposal.edits[0]).ops).toHaveLength(1);
    expect(Object.keys(changeOf(proposal.edits[0]).base)).toEqual(["x.yaml"]);
  });

  it("解开之后和直接写成数组是同一个提议（回执的键一样）", () => {
    const direct = proposalOf(input())!;
    const loose = proposalOf(input({ edits: JSON.stringify([edit()]) }))!;
    expect(proposalKey("call_1", loose)).toBe(proposalKey("call_1", direct));
  });

  it.each(["[{bad json", "5", '"text"', "[]"])(
    "解不开 / 不是数组或对象的字符串 %s → null",
    (edits) => {
      expect(proposalOf(input({ edits }))).toBeNull();
    },
  );
});

describe("proposalOf：漏写 op 的 {path, old, new} 当 replace_text（和助手的 proposals.py 同一条）", () => {
  it("带 old + new、不带 value → replace_text", () => {
    const proposal = proposalOf(
      input({ edits: [edit({ ops: [{ path: "/a", old: "x", new: "y" }], base_hint: null })] }),
    )!;
    expect(changeOf(proposal.edits[0]).ops).toEqual([
      { op: "replace_text", path: "/a", old: "x", new: "y" },
    ]);
  });

  it("带 value 的猜不出是 add 还是 replace → 不算一张卡片", () => {
    expect(proposalOf(input({ edits: [edit({ ops: [{ path: "/a", value: "x" }] })] }))).toBeNull();
    expect(
      proposalOf(input({ edits: [edit({ ops: [{ path: "/a", old: "x", new: "y", value: 1 }] })] })),
    ).toBeNull();
  });
});

describe("proposalOf：新建项 {kind, code, create}", () => {
  const RATES = { name: "汇率", tables: [{ id: "rates" }] };
  const creation = (over: Record<string, unknown> = {}) => ({
    kind: "dataset",
    code: "demo_rates",
    create: RATES,
    ...over,
  });

  it("新建项被读出来，不带 base / ops", () => {
    const proposal = proposalOf(input({ edits: [creation()] }))!;
    expect(proposal.edits).toEqual([{ kind: "dataset", code: "demo_rates", create: RATES }]);
  });

  it("create 写成 JSON 字符串也读得懂，和直接写成对象是同一个提议（回执的键一样）", () => {
    const a = proposalOf(input({ edits: [creation({ create: JSON.stringify(RATES) })] }))!;
    const b = proposalOf(input({ edits: [creation()] }))!;
    expect(a.edits).toEqual(b.edits);
    expect(proposalKey("call_1", a)).toBe(proposalKey("call_1", b));
  });

  it("新建和修改混在一个提议里：各读各的，顺序不变", () => {
    const proposal = proposalOf(
      input({ edits: [creation(), creation({ kind: "model", code: "m1" }), edit()] }),
    )!;
    expect(proposal.edits.map((e) => [e.kind, e.code, "create" in e ? "create" : "edit"])).toEqual([
      ["dataset", "demo_rates", "create"],
      ["model", "m1", "create"],
      ["dataset", "sales", "edit"],
    ]);
  });

  it.each([
    ["create 是数组", creation({ create: [1] })],
    ["create 是空对象", creation({ create: {} })],
    ["create 是坏 JSON", creation({ create: "{bad" })],
    ["create 和 ops 同时给", creation({ ops: edit().ops })],
    ["create 和 base 同时给", creation({ base: edit().base })],
    ["什么都没给", { kind: "dataset", code: "demo_rates" }],
    ["种类不对", creation({ kind: "chart" })],
    ["编码是空的", creation({ code: "" })],
  ])("读不出来的整份提议 null：%s", (_name, bad) => {
    expect(proposalOf(input({ edits: [edit(), bad] }))).toBeNull();
  });
});

describe("proposalKey：同一个调用 id 在不同轮里可能重复（有的服务商每次都从 call_1 起编）", () => {
  it("同样的提议同样的键，内容不同键就不同", () => {
    const a = proposalOf(input())!;
    const b = proposalOf(input({ summary: "改别的" }))!;
    const c = proposalOf(input({ edits: [edit({ code: "other" })] }))!;
    expect(proposalKey("call_1", a)).toBe(proposalKey("call_1", proposalOf(input())!));
    expect(proposalKey("call_1", a)).not.toBe(proposalKey("call_1", b));
    expect(proposalKey("call_1", a)).not.toBe(proposalKey("call_1", c));
    expect(proposalKey("call_1", a)).not.toBe(proposalKey("call_2", a));
    expect(proposalKey("call_1", a).startsWith("call_1:")).toBe(true);
  });
});

describe("cardPhase", () => {
  const receipt: Receipt = { call: "k", items: [{ kind: "model", code: "m", status: "applied" }] };
  it("入参还在流式 / 还没有结果：waiting", () => {
    expect(
      cardPhase({
        partState: "input-streaming",
        receipt: undefined,
        answered: false,
        confirmed: true,
      }),
    ).toBe("waiting");
    expect(
      cardPhase({
        partState: "input-available",
        receipt: undefined,
        answered: false,
        confirmed: true,
      }),
    ).toBe("waiting");
  });
  it("有结果、没回执、后面也没有用户消息：pending（等用户批准）", () => {
    expect(
      cardPhase({
        partState: "output-available",
        receipt: undefined,
        answered: false,
        confirmed: true,
      }),
    ).toBe("pending");
  });
  it("有回执：resolved；没回执但用户已经说了别的：ignored", () => {
    expect(
      cardPhase({ partState: "output-available", receipt, answered: true, confirmed: true }),
    ).toBe("resolved");
    expect(
      cardPhase({
        partState: "output-available",
        receipt: undefined,
        answered: true,
        confirmed: true,
      }),
    ).toBe("ignored");
  });
});

describe("opViews：改前改后", () => {
  const definition = {
    name: "销售",
    tables: [{ id: "orders", source: { sql: "select 1 as id" } }],
  };

  it("replace 显示现在的值和新值；replace_text 显示 old → new；add 没有改前；remove 没有改后", () => {
    const views = opViews(definition, [
      { op: "replace", path: "/name", value: "销售（新）" },
      { op: "replace_text", path: "/tables/0/source/sql", old: "select 1", new: "select 2" },
      { op: "add", path: "/description", value: "说明" },
      { op: "remove", path: "/tables/0/id" },
    ]);
    expect(views[0]).toMatchObject({
      verb: "replace",
      path: "/name",
      before: "销售",
      after: "销售（新）",
    });
    expect(views[1]).toMatchObject({ verb: "replace_text", before: "select 1", after: "select 2" });
    expect(views[2]).toMatchObject({ verb: "add", after: "说明" });
    expect(views[2].before).toBeUndefined();
    expect(views[3]).toMatchObject({ verb: "remove", before: "orders" });
    expect(views[3].after).toBeUndefined();
  });

  it("按顺序算改前：后一条看得到前一条的结果", () => {
    const views = opViews(definition, [
      { op: "add", path: "/note", value: "甲" },
      { op: "replace", path: "/note", value: "乙" },
    ]);
    expect(views[1]).toMatchObject({ before: "甲", after: "乙" });
  });

  it("现状没读到（undefined）：只显示改动本身；非字符串用 JSON", () => {
    const views = opViews(undefined, [{ op: "add", path: "/n", value: { a: 1 } }]);
    expect(views[0].after).toBe('{"a":1}');
    expect(views[0].before).toBeUndefined();
  });

  it("replace_text 近似命中：改前显示原文里真正匹配到的那一段，并标出是近似匹配", () => {
    const definition = { sql: "select a  \nfrom t where x = ‘v’" };
    const [fuzzy, exact] = opViews(definition, [
      { op: "replace_text", path: "/sql", old: "select a\nfrom t", new: "select b\nfrom u" },
      { op: "replace_text", path: "/sql", old: "where x", new: "where y" },
    ]);
    expect(fuzzy.fuzzy).toBe(true);
    expect(fuzzy.before).toBe("select a  \nfrom t");
    expect(fuzzy.after).toBe("select b\nfrom u");
    expect(exact.fuzzy).toBeUndefined();
    expect(exact.before).toBe("where x");
  });

  it("批准的人要看到改动的全部：几千字的值也完整显示，只有大到离谱才截断", () => {
    const long = "字".repeat(5000);
    const [normal, huge] = opViews(undefined, [
      { op: "add", path: "/long", value: long },
      { op: "add", path: "/huge", value: "字".repeat(30_000) },
    ]);
    expect(normal.after).toBe(long);
    expect(huge.after!.length).toBe(20_001);
    expect(huge.after!.endsWith("…")).toBe(true);
  });
});

describe("withOverrides：先改再批", () => {
  const proposal = () =>
    proposalOf(
      input({
        edits: [
          edit({
            ops: [
              { op: "replace_text", path: "/sql", old: "select 1", new: "select 2" },
              { op: "replace", path: "/name", value: "订单" },
              { op: "add", path: "/n", value: 3 },
              { op: "remove", path: "/x" },
            ],
          }),
          edit({ code: "other", ops: [{ op: "add", path: "/d", value: "说明" }] }),
        ],
      }),
    )!;

  it("opText：只有 replace_text 的 new 和 add / replace 的字符串值能改", () => {
    const ops = changeOf(proposal().edits[0]).ops;
    expect(ops.map(opText)).toEqual(["select 2", "订单", null, null]);
  });

  it("改过的写进新的 ops，没改的原样；edited 列出改了什么（路径 + 新文字）", () => {
    const { edits, edited } = withOverrides(proposal().edits, {
      "0:0": "select 3 -- 我改的",
      "0:1": "订单宽表",
      "1:0": "新说明",
    });
    expect(changeOf(edits[0]).ops[0]).toMatchObject({
      op: "replace_text",
      old: "select 1",
      new: "select 3 -- 我改的",
    });
    expect(changeOf(edits[0]).ops[1]).toMatchObject({ op: "replace", value: "订单宽表" });
    expect(changeOf(edits[0]).ops[2]).toMatchObject({ op: "add", value: 3 });
    expect(changeOf(edits[1]).ops[0]).toMatchObject({ value: "新说明" });
    expect(edited).toEqual([
      { kind: "dataset", code: "sales", path: "/sql", value: "select 3 -- 我改的" },
      { kind: "dataset", code: "sales", path: "/name", value: "订单宽表" },
      { kind: "dataset", code: "other", path: "/d", value: "新说明" },
    ]);
  });

  it("值没变不算改过；不能改的 op（数字、remove）上的覆盖被忽略；入参不被修改", () => {
    const original = proposal();
    const snapshot = JSON.stringify(original);
    const { edits, edited } = withOverrides(original.edits, {
      "0:0": "select 2",
      "0:2": "9",
      "0:3": "x",
      "9:9": "没有这一项",
    });
    expect(edited).toEqual([]);
    expect(edits).toEqual(original.edits);
    expect(JSON.stringify(original)).toBe(snapshot);
  });
});

describe("receiptLine：回执在对话里的一行小字", () => {
  it("每个资源一段：种类 编码：结果", () => {
    const line = receiptLine({
      call: "k",
      items: [
        { kind: "dataset", code: "sales", status: "applied" },
        { kind: "model", code: "finance", status: "conflict" },
      ],
    });
    expect(line).toContain("数据集 sales：已写入你的草稿");
    expect(line).toContain("语义模型 finance：你改过它了，没有写入");
  });
  it("失败 / 套不上带原因", () => {
    const line = receiptLine({
      call: "k",
      items: [
        { kind: "model", code: "m", status: "invalid", message: "第 2 条改动：路径不存在" },
        { kind: "model", code: "n", status: "failed", message: "没有编辑权限" },
      ],
    });
    expect(line).toContain("改动套不上：第 2 条改动：路径不存在");
    expect(line).toContain("写入失败：没有编辑权限");
  });
});

describe("editorHref", () => {
  it("模型和数据集各自的编辑页", () => {
    expect(editorHref("model", "finance")).toBe("/models/edit?id=finance");
    expect(editorHref("dataset", "sales")).toBe("/admin/collections/edit?id=sales");
    expect(editorHref("dataset", "a b")).toBe("/admin/collections/edit?id=a%20b");
  });
});


const DATASET_TEMPLATE = {
  name: "汇率",
  tables: [
    {
      id: "rates",
      name: "汇率",
      source: { kind: "sql", sql: "select 1" },
      columns: [{ column: "currency" }, { column: "rate" }],
    },
    { id: "other", columns: [] },
  ],
};
const MODEL_TEMPLATE = {
  name: "汇率模型",
  native: {
    cubes: [
      {
        name: "rates",
        dimensions: [{ name: "currency" }],
        measures: [{ name: "avg_rate" }, { name: "n" }],
      },
    ],
    views: [{ name: "rate_view" }],
  },
};

describe("createView：新建项在卡片上的概览 + 完整定义", () => {
  it("数据集：每张表“表名（id）· N 列”；没有表名就只写 id", () => {
    const view = createView(DATASET_TEMPLATE);
    expect(view.name).toBe("汇率");
    expect(view.summary).toHaveLength(2);
    expect(view.summary[0]).toContain("汇率（rates）");
    expect(view.summary[0]).toContain("2");
    expect(view.summary[1]).toContain("other");
    expect(view.summary[1]).not.toContain("（");
  });

  it("模型：每个 cube“名称 · N 个维度 · M 个度量”，再列视图名", () => {
    const view = createView(MODEL_TEMPLATE);
    expect(view.name).toBe("汇率模型");
    expect(view.summary[0]).toContain("rates");
    expect(view.summary[0]).toContain("1");
    expect(view.summary[0]).toContain("2");
    expect(view.summary[1]).toContain("rate_view");
  });

  it("完整定义是缩进的 JSON，一个字不少（批准的人看到的就是写进去的）", () => {
    const view = createView(DATASET_TEMPLATE);
    expect(JSON.parse(view.json)).toEqual(DATASET_TEMPLATE);
    expect(view.json).toContain("\n  ");
    const big = { name: "大", note: "x".repeat(50_000) };
    expect(createView(big).json.length).toBeGreaterThan(50_000);
  });

  it("结构不是预期的（缺 name、tables 不是数组、cube 缺字段）：不抛，概览退回空，完整定义仍在", () => {
    for (const odd of [
      {},
      { tables: "x" },
      { tables: [null, 3, "a"] },
      { native: { cubes: [null, {}] } },
      { native: "x" },
    ]) {
      const view = createView(odd);
      expect(view.name).toBe("");
      expect(Array.isArray(view.summary)).toBe(true);
      expect(JSON.parse(view.json)).toEqual(odd);
    }
  });

  it("name 不是字符串当没有", () => {
    expect(createView({ name: 5 }).name).toBe("");
  });
});

describe("新建项的结果文案", () => {
  it("conflict 对新建说“这个编码已经有了”，对修改仍说“你改过它了”", () => {
    const edit = itemPhrase({ kind: "dataset", code: "a", status: "conflict" });
    const create = itemPhrase({ kind: "dataset", code: "a", status: "conflict", created: true });
    expect(edit).toContain("改过");
    expect(create).toContain("编码已经有了");
    expect(create).not.toBe(edit);
  });

  it("回执小字里新建项写成“新建 · 数据集”，修改仍是“数据集”", () => {
    const line = receiptLine({
      call: "c",
      items: [
        { kind: "dataset", code: "rates", status: "applied", created: true },
        { kind: "dataset", code: "sales", status: "applied" },
      ],
    });
    expect(line).toMatch(/新建 · 数据集 rates/);
    expect(line).not.toMatch(/新建 · 数据集 sales/);
  });
});

describe("proposalOf：报表来源项（计划 4）", () => {
  const BASE = { "dashboard.yaml": "a".repeat(40) };

  it("三种来源项被读出来：图表 chart_id、数据应用 artifact_id、看板 tiles（可带 base）", () => {
    const proposal = proposalOf(
      input({
        edits: [
          { kind: "chart", code: "区域收入", name: "各区域收入", chart_id: "chart_1" },
          { kind: "dataapp", code: "收入页", artifact_id: "a1", description: "页" },
          { kind: "dashboard", code: "新看板", tiles: [{ chart: "区域收入" }] },
          { kind: "dashboard", code: "旧看板", base: BASE, tiles: [{ chart: "区域收入" }] },
        ],
      }),
    )!;
    expect(proposal.edits).toEqual([
      { kind: "chart", code: "区域收入", name: "各区域收入", chart_id: "chart_1" },
      { kind: "dataapp", code: "收入页", artifact_id: "a1", description: "页" },
      { kind: "dashboard", code: "新看板", tiles: [{ chart: "区域收入" }] },
      { kind: "dashboard", code: "旧看板", base: BASE, tiles: [{ chart: "区域收入" }] },
    ]);
  });

  it("数据应用整份替换：artifact_id + base 被读出来（base 不是字符串映射就整份读不出）", () => {
    const proposal = proposalOf(
      input({ edits: [{ kind: "dataapp", code: "页", artifact_id: "a1", base: BASE }] }),
    )!;
    expect(proposal.edits[0]).toEqual({
      kind: "dataapp",
      code: "页",
      artifact_id: "a1",
      base: BASE,
    });
    expect(
      proposalOf(
        input({
          edits: [{ kind: "dataapp", code: "页", artifact_id: "a1", base: { "x.html": 1 } }],
        }),
      ),
    ).toBeNull();
  });

  it("tiles 写成 JSON 字符串 / 单个对象也读得懂", () => {
    for (const tiles of [JSON.stringify([{ chart: "a" }]), { chart: "a" }]) {
      const proposal = proposalOf(input({ edits: [{ kind: "dashboard", code: "b", tiles }] }))!;
      expect((proposal.edits[0] as { tiles: unknown }).tiles).toEqual([{ chart: "a" }]);
    }
  });

  it("三类报表也可以 base + ops 改已有的", () => {
    const proposal = proposalOf(input({ edits: [edit({ kind: "dashboard", code: "旧看板" })] }))!;
    expect(proposal.edits[0]).toMatchObject({ kind: "dashboard", code: "旧看板" });
    expect(proposal.edits[0]).toHaveProperty("ops");
  });

  it.each([
    ["图表缺 chart_id", { kind: "chart", code: "x" }],
    ["图表 chart_id 为空", { kind: "chart", code: "x", chart_id: "" }],
    ["数据应用缺 artifact_id", { kind: "dataapp", code: "x" }],
    ["看板 tiles 为空", { kind: "dashboard", code: "x", tiles: [] }],
    ["看板 tiles 的项没有 chart", { kind: "dashboard", code: "x", tiles: [{}] }],
    ["语义模型带了 chart_id", { kind: "model", code: "m", chart_id: "c" }],
    ["图表带了 create", { kind: "chart", code: "x", chart_id: "c", create: { a: 1 } }],
    ["种类不支持", { kind: "graphic", code: "x", chart_id: "c" }],
  ])("读不出来的整份提议 null：%s", (_name, bad) => {
    expect(proposalOf(input({ edits: [edit(), bad] }))).toBeNull();
  });
});

describe("报表种类的名字和编辑入口", () => {
  it("kindLabel 认图表、看板、数据应用", () => {
    expect(kindLabel("chart")).toBe("图表");
    expect(kindLabel("dashboard")).toBe("看板");
    expect(kindLabel("dataapp")).toBe("数据应用");
    expect(kindLabel("model")).toBe("语义模型");
  });

  it("editorHref：报表指向报表库里的这份文件（带报表编号），不知道编号就回报表库", () => {
    expect(editorHref("chart", "区域收入", "abc-123")).toBe("/reports?file=abc-123");
    expect(editorHref("dashboard", "看板")).toBe("/reports");
    expect(editorHref("dataapp", "页", "x y")).toBe("/reports?file=x%20y");
    expect(editorHref("model", "m")).toBe("/models/edit?id=m");
    expect(editorHref("dataset", "d")).toBe("/admin/collections/edit?id=d");
  });
});

describe("wholeDiff：整份对比（改前改后的完整定义，YAML）", () => {
  const before = {
    name: "销售",
    description: "旧描述",
    tables: [
      { id: "orders", source: { kind: "sql", sql: "select 1 as id" } },
      { id: "items", source: { kind: "sql", sql: "select 2 as id" } },
    ],
  };

  it("批准前：改前是刚读到的现状，改后是 ops 套完的结果，带改动块数", () => {
    const out = wholeDiff(before, [
      { op: "replace_text", path: "/tables/0/source/sql", old: "select 1", new: "select 9" },
    ])!;
    expect(out.original).toContain("sql: select 1 as id");
    expect(out.modified).toContain("sql: select 9 as id");
    expect(out.original).toContain("sql: select 2 as id");
    expect(out.modified).toContain("sql: select 2 as id");
    expect(out.chunks).toBe(1);
  });

  it("入参的现状不被修改", () => {
    const snapshot = JSON.stringify(before);
    wholeDiff(before, [{ op: "replace", path: "/description", value: "新" }]);
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it("ops 套不上：返回 null（卡片退回逐条视图，不显示一份编出来的对比）", () => {
    expect(wholeDiff(before, [{ op: "remove", path: "/tables/7" }])).toBeNull();
    expect(wholeDiff(undefined, [{ op: "replace", path: "/a", value: 1 }])).toBeNull();
  });

  it("什么都没改（ops 套完和现状一样）：0 处", () => {
    expect(
      wholeDiff(before, [{ op: "replace", path: "/description", value: "旧描述" }])!.chunks,
    ).toBe(0);
  });
});

describe("proposalOf：项目说明（doc）", () => {
  const base = { "模型/AGENTS.md": "c".repeat(40) };
  const ops = [{ op: "replace_text", path: "/text", old: "含税", new: "不含税" }];

  it("改已有的、新建的都读得出来", () => {
    expect(
      proposalOf({ summary: "改", edits: [{ kind: "doc", code: "模型/AGENTS.md", base, ops }] })
        ?.edits[0],
    ).toEqual({ kind: "doc", code: "模型/AGENTS.md", base, ops });
    expect(
      proposalOf({
        summary: "建",
        edits: [{ kind: "doc", code: "AGENTS.md", create: { text: "x" } }],
      })?.edits[0],
    ).toEqual({ kind: "doc", code: "AGENTS.md", create: { text: "x" } });
  });

  it("别的文件不认（服务端同样不收）", () => {
    expect(
      proposalOf({ summary: "改", edits: [{ kind: "doc", code: "README.md", base, ops }] }),
    ).toBeNull();
  });
});
