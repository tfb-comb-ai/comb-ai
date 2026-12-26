import { describe, expect, it, vi } from "vitest";

import { dataappDefinition } from "../report-code";
import { reportId } from "../code-change";
import type { CodeResourceDocument } from "../contracts.gen";
import type { SourceChange } from "./apply-proposal";
import type { AssistantIndex, ChartVersion } from "./charts";
import { compileSource, pendingBefore, type CompileContext } from "./compile-source";

const SPACE = "space-1";
const REQUEST = { model_id: "m", view: "v", query: { measures: ["v.n"] } };
const SPEC = { version: 1, type: "column", x: "v.d", y: [{ member: "v.n" }] };
const chartVersion = (version: number, over: Partial<ChartVersion> = {}): ChartVersion =>
  ({
    toolCallId: `c${version}`,
    chartId: "chart_1",
    version,
    queryId: "q1",
    spec: SPEC,
    ...over,
  }) as ChartVersion;
const index = (over: Partial<AssistantIndex> = {}): AssistantIndex => ({
  charts: new Map([["chart_1", [chartVersion(1), chartVersion(2, { queryId: "q2" })]]]),
  queries: new Map([
    ["q1", REQUEST],
    ["q2", { ...REQUEST, query: { measures: ["v.n2"] } }],
  ]) as unknown as AssistantIndex["queries"],
  receipts: new Map(),
  artifacts: new Map(),
  ...over,
});
const DOC = { kind: "chart", binding: { kind: "cube" }, config: { tableName: "m__v" } };
const dashboardDoc = (over: Record<string, unknown> = {}) =>
  ({
    code: "看板",
    files: { "dashboard.yaml": "a".repeat(40) },
    definition: {
      kind: "dashboard",
      binding: null,
      config: {
        tiles: [],
        filters: { dimensions: [{ id: "f1" }, { id: "f2" }], metrics: [], tableCalculations: [] },
      },
    },
    ...over,
  }) as unknown as CodeResourceDocument;

function context(over: Partial<CompileContext> = {}): CompileContext {
  return {
    spaceId: SPACE,
    owner: "u1",
    index: index(),
    loadChartDocument: vi.fn(async (_request, chart) => ({
      document: DOC,
      dropped: 0,
      summary: {
        modelId: "m",
        modelName: "模型",
        view: "v",
        dimensions: ["v.d"],
        measures: ["v.n"],
        chartType: (chart as { type: string }).type,
      },
    })),
    fetchArtifact: vi.fn(async () => ({ kind: "html", content: "<p>页面</p>" })),
    existing: vi.fn(async (kind: string, code: string) =>
      kind === "chart" && code === "已有的图"
        ? ({ code } as CodeResourceDocument)
        : kind === "dashboard" && code === "看板"
          ? dashboardDoc()
          : null,
    ),
    ...over,
  } as CompileContext;
}

const chartItem = (over: Partial<SourceChange> = {}): SourceChange => ({
  kind: "chart",
  code: "区域收入",
  chart_id: "chart_1",
  ...over,
});

describe("compileSource：图表", () => {
  it("编成新建项：定义来自适配层的转换，用的是这张图的最新版本和它的查询", async () => {
    const ctx = context();
    const out = await compileSource(chartItem({ name: "各区域收入" }), ctx);
    expect(out.change).toEqual({
      kind: "chart",
      code: "区域收入",
      create: DOC,
      name: "各区域收入",
      directory: "区域收入",
    });
    expect(ctx.loadChartDocument).toHaveBeenCalledWith(
      { ...REQUEST, query: { measures: ["v.n2"] } },
      SPEC,
      "u1",
      SPACE,
    );
    expect(out.summary).toMatchObject({ kind: "chart", modelName: "模型", chartType: "column" });
    expect(out.warnings).toEqual([]);
  });

  it("没写 name 就用编码作显示名", async () => {
    const out = await compileSource(chartItem(), context());
    expect(out.change).toMatchObject({ name: "区域收入" });
  });

  it("丢了还原不了的筛选：给出 dropped 警告", async () => {
    const ctx = context({
      loadChartDocument: vi.fn(async () => ({
        document: DOC,
        dropped: 2,
        summary: {
          modelId: "m",
          modelName: "模型",
          view: "v",
          dimensions: [],
          measures: [],
          chartType: "column",
        },
      })) as unknown as CompileContext["loadChartDocument"],
    });
    expect((await compileSource(chartItem(), ctx)).warnings).toEqual([
      { kind: "dropped", count: 2 },
    ]);
  });

  it("图不在对话里 / 查询不在对话里 / 转换失败：抛错带原因，不编出东西", async () => {
    await expect(compileSource(chartItem({ chart_id: "chart_x" }), context())).rejects.toThrow(
      /chart_x/,
    );
    await expect(
      compileSource(
        chartItem(),
        context({ index: index({ queries: new Map() as AssistantIndex["queries"] }) }),
      ),
    ).rejects.toThrow(/查询/);
    const ctx = context({
      loadChartDocument: vi.fn(async () => {
        throw new Error("对比计算列");
      }) as never,
    });
    await expect(compileSource(chartItem(), ctx)).rejects.toThrow(/对比计算列/);
  });
});

describe("compileSource：数据应用", () => {
  it("编成新建项：定义是 dataappDefinition(html)，页面取该产物最新版本的正文", async () => {
    const ctx = context();
    const out = await compileSource(
      { kind: "dataapp", code: "收入页", artifact_id: "a1", name: "收入页面" },
      ctx,
    );
    expect(ctx.fetchArtifact).toHaveBeenCalledWith("a1");
    expect(out.change).toEqual({
      kind: "dataapp",
      code: "收入页",
      create: dataappDefinition("<p>页面</p>"),
      name: "收入页面",
      directory: "收入页",
    });
    expect(out.summary).toMatchObject({ kind: "dataapp", chars: 9 });
  });

  it("不是 html 页面：抛错", async () => {
    const ctx = context({ fetchArtifact: vi.fn(async () => ({ kind: "svg", content: "<svg/>" })) });
    await expect(
      compileSource({ kind: "dataapp", code: "x", artifact_id: "a1" }, ctx),
    ).rejects.toThrow(/html/);
  });
});

describe("compileSource：看板", () => {
  const board = (over: Partial<SourceChange> = {}): SourceChange => ({
    kind: "dashboard",
    code: "新看板",
    tiles: [{ chart: "已有的图" }],
    ...over,
  });

  it("没有 base = 新建看板：编成新建项，图块引用图表的报表编号", async () => {
    const out = await compileSource(board({ name: "销售看板", description: "说明" }), context());
    const change = out.change as unknown as {
      create: {
        config: { tiles: { properties: { savedChartUuid: string } }[]; description: string };
      };
      name: string;
      directory: string;
    };
    expect(change.name).toBe("销售看板");
    expect(change.directory).toBe("新看板");
    expect(change.create.config.description).toBe("说明");
    expect(change.create.config.tiles[0].properties.savedChartUuid).toBe(
      await reportId(SPACE, "chart", "已有的图"),
    );
    expect(out.summary).toMatchObject({ kind: "dashboard", tiles: ["已有的图"], existing: false });
  });

  it("图块引用的图表不在仓库里：抛错点名；同一次提议里先建的图表（pending）不用查", async () => {
    await expect(
      compileSource(board({ tiles: [{ chart: "不存在的图" }] }), context()),
    ).rejects.toThrow(/不存在的图/);
    const ctx = context();
    const out = await compileSource(
      board({ tiles: [{ chart: "刚建的图" }] }),
      ctx,
      new Map([["刚建的图", {}]]),
    );
    expect(out.change).toMatchObject({ kind: "dashboard" });
  });

  it("大数字图（pending 里标了 big）图块矮一些", async () => {
    const out = await compileSource(
      board({ tiles: [{ chart: "刚建的图" }] }),
      context(),
      new Map([["刚建的图", { big: true }]]),
    );
    const tiles = (out.change as unknown as { create: { config: { tiles: { h: number }[] } } })
      .create.config.tiles;
    expect(tiles[0].h).toBe(2);
  });

  it("带 base = 往已有看板加图块：编成改动项，ops 只是在 /config/tiles 后追加", async () => {
    const out = await compileSource(
      board({ code: "看板", base: { "dashboard.yaml": "a".repeat(40) } }),
      context(),
    );
    const change = out.change as unknown as {
      base: Record<string, string>;
      ops: { op: string; path: string; value: unknown }[];
    };
    expect(change.base).toEqual({ "dashboard.yaml": "a".repeat(40) });
    expect(change.ops.map((o) => [o.op, o.path])).toEqual([["add", "/config/tiles/-"]]);
    expect(out.summary).toMatchObject({ kind: "dashboard", existing: true });
  });

  it("看板有筛选：给出 dashboardFilters 警告（新图块里有同名字段的会被筛选）", async () => {
    const out = await compileSource(
      board({ code: "看板", base: { x: "a".repeat(40) } }),
      context(),
    );
    expect(out.warnings).toEqual([{ kind: "dashboardFilters", count: 2 }]);
  });

  it("看板上已经有这张图的图块：ops 是空的（执行器判已经是这个内容）", async () => {
    const chartId = await reportId(SPACE, "chart", "已有的图");
    const existing = dashboardDoc();
    (existing.definition as { config: { tiles: unknown[] } }).config.tiles = [
      {
        uuid: "t",
        type: "saved_chart",
        x: 0,
        y: 0,
        w: 18,
        h: 6,
        tabUuid: null,
        properties: { savedChartUuid: chartId },
      },
    ];
    const ctx = context({
      existing: vi.fn(async (kind: string) =>
        kind === "dashboard" ? existing : ({ code: "x" } as CodeResourceDocument),
      ),
    });
    const out = await compileSource(board({ code: "看板", base: { x: "a".repeat(40) } }), ctx);
    expect((out.change as { ops: unknown[] }).ops).toEqual([]);
  });

  it("要加图块的看板不存在：抛错", async () => {
    const ctx = context({ existing: vi.fn(async () => null) });
    await expect(
      compileSource(
        board({ code: "没有的看板", base: { x: "a".repeat(40) } }),
        ctx,
        new Map([["已有的图", {}]]),
      ),
    ).rejects.toThrow(/看板/);
  });
});

describe("pendingBefore：这一项之前同一次提议里正在新建的图表", () => {
  const edits = [
    { kind: "chart", code: "图一", chart_id: "chart_1" },
    { kind: "chart", code: "大数字", chart_id: "chart_big" },
    { kind: "dashboard", code: "看板" },
    { kind: "chart", code: "排在后面的图", chart_id: "chart_1" },
  ];
  const idx = index({
    charts: new Map([
      ["chart_1", [chartVersion(1)]],
      [
        "chart_big",
        [chartVersion(1, { chartId: "chart_big", spec: { type: "big_number" } as never })],
      ],
    ]),
  });

  it("只算排在前面的图表，大数字图标 big", () => {
    expect([...pendingBefore(edits, 2, idx)]).toEqual([
      ["图一", { big: false }],
      ["大数字", { big: true }],
    ]);
    expect(pendingBefore(edits, 0, idx).size).toBe(0);
  });
});

describe("compileSource：整份替换已有数据应用的页面", () => {
  const BASE = { "dataapp.yaml": "a".repeat(40), "index.html": "b".repeat(40) };
  const item = (over: Partial<SourceChange> = {}): SourceChange => ({
    kind: "dataapp",
    code: "收入页",
    artifact_id: "a1",
    base: BASE,
    ...over,
  });
  const app = (html: string, files: Record<string, string> = BASE) =>
    ({
      code: "收入页",
      files,
      definition: dataappDefinition(html),
    }) as unknown as CodeResourceDocument;
  const withApp = (doc: CodeResourceDocument | null) =>
    context({ existing: vi.fn(async (kind: string) => (kind === "dataapp" ? doc : null)) });

  it("编成改动项：对 /config/html 的 replace，基线用提议里的 base；摘要带改前改后的页面", async () => {
    const out = await compileSource(item(), withApp(app("<p>旧页面</p>")));
    expect(out.change).toEqual({
      kind: "dataapp",
      code: "收入页",
      base: BASE,
      ops: [{ op: "replace", path: "/config/html", value: "<p>页面</p>" }],
    });
    expect(out.summary).toMatchObject({ kind: "dataapp", replacing: true, chars: 9 });
    expect(out.summary).toMatchObject({
      diff: { original: "<p>旧页面</p>", modified: "<p>页面</p>", chunks: 1 },
    });
  });

  describe("副本发布回去：线上有没有被别人改过", () => {

    const copy = (versions: string[], origin: unknown = { kind: "dataapp", code: "收入页" }) =>
      vi.fn(async () => ({ kind: "html", content: "<p>页面</p>", versions, origin }));
    const compileWith = (live: string, fetchArtifact: ReturnType<typeof copy>) =>
      compileSource(item(), {
        ...withApp(app(live)),
        fetchArtifact,
      } as unknown as CompileContext);

    it("线上的内容不是这份副本的任何一版：有人在取副本之后改过，发布会盖掉，要警告", async () => {
      const out = await compileWith("<p>别人改的</p>", copy(["<p>取副本时</p>", "<p>页面</p>"]));
      expect(out.warnings).toEqual([{ kind: "liveChanged" }]);
    });

    it("刚取完副本（线上 = 第 1 版）不警告", async () => {
      const out = await compileWith("<p>取副本时</p>", copy(["<p>取副本时</p>", "<p>页面</p>"]));
      expect(out.warnings).toEqual([]);
    });

    it("自己发布过一次再发布（线上 = 副本的某一版）不误报", async () => {
      const out = await compileWith(
        "<p>上次发布的</p>",
        copy(["<p>取副本时</p>", "<p>上次发布的</p>", "<p>页面</p>"]),
      );
      expect(out.warnings).toEqual([]);
    });

    it("不是副本的页面（助手新写的，拿来替换）不比：它本来就和线上没关系", async () => {
      const out = await compileWith("<p>旧</p>", copy(["<p>页面</p>"], null));
      expect(out.warnings).toEqual([]);
      const other = await compileWith(
        "<p>旧</p>",
        copy(["<p>页面</p>"], { kind: "dataapp", code: "别的应用" }),
      );
      expect(other.warnings).toEqual([]);
    });
  });

  it("页面和现在的一样：ops 是空的（执行器判已经是这个内容）", async () => {
    const out = await compileSource(item(), withApp(app("<p>页面</p>")));
    expect((out.change as { ops: unknown[] }).ops).toEqual([]);
  });

  it("多文件的数据应用（脚本 / 样式单独成文件）：整份替换会把它们压成一个，不做，请去代码页", async () => {
    const files = { ...BASE, "style.css": "c".repeat(40) };
    await expect(compileSource(item(), withApp(app("<p>旧</p>", files)))).rejects.toThrow(/多文件/);
  });

  it("要替换的数据应用不存在 / 读不到：抛错点名", async () => {
    await expect(compileSource(item(), withApp(null))).rejects.toThrow(/收入页/);
  });

  it("产物不是 html：照旧抛错；不带 base 仍是新建，不去读现状", async () => {
    const svg = context({ fetchArtifact: vi.fn(async () => ({ kind: "svg", content: "<svg/>" })) });
    await expect(compileSource(item(), svg)).rejects.toThrow(/html/);
    const ctx = withApp(app("<p>旧</p>"));
    const out = await compileSource(item({ base: undefined }), ctx);
    expect(out.change).toMatchObject({ create: expect.anything() });
    expect(ctx.existing).not.toHaveBeenCalled();
  });
});
