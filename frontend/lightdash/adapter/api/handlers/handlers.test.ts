import { resolveObjectURL } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Ability, subject } from "@casl/ability";
import { parseAccount, QueryHistoryStatus, type SavedChart } from "@lightdash/common";
import { reportId } from "@/lib/code-change";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { setRuntimeLocale } from "@/i18n/runtime";
import { MODEL } from "../../cube/model.test.fixture";
import {
  dashboardNameOf,
  dashboardQueries,
  exploreQueryFor,
  lastChartQuery,
  resetAskAi,
} from "../../ask-ai";
import { dashboardTimings, lastExploreTiming, lastQueryTiming, resetPerf } from "../../perf";
import type { ResponseMeta } from "@/lib/api";
import { reportClientTiming } from "@/lib/perf/monitor-api";
import type { Backend } from "../backend";
import { dispatchLightdashApi } from "../router";
import { installHandlers } from "./index";
import { ExportBlockedError, setReportEdit, setReportExport } from "../../export-gate";
import { saveExport } from "../../export/downloads";


vi.mock("@/lib/perf/monitor-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/perf/monitor-api")>()),
  reportClientTiming: vi.fn(),
}));

type Call = { method: string; path: string; body?: unknown };
function fakeBackend(routes: Record<string, (call: Call) => unknown>) {
  routes = {
    ...routes,
    "GET /query/export/check\\?model_id=.*":
      routes["GET /query/export/check\\?model_id=.*"] ?? (() => undefined),
    "GET /spaces/[^/]+/resources/report/[^/]+/export-check":
      routes["GET /spaces/[^/]+/resources/report/[^/]+/export-check"] ?? (() => undefined),
  };
  const calls: Call[] = [];
  const hit = async (call: Call) => {
    calls.push(call);
    const key = Object.keys(routes).find((k) =>
      new RegExp(`^${k}$`).test(`${call.method} ${call.path}`),
    );
    if (!key) throw new Error(`假后端没有这条：${call.method} ${call.path}`);
    return routes[key](call);
  };
  const backend: Backend = {
    get: (path) => hit({ method: "GET", path }) as never,
    send: (method, path, body) => hit({ method, path, body }) as never,
  };
  return { backend, calls };
}

const SPACE: SpaceSummary = {
  id: "s1",
  tenant_id: "t",
  name: "估值组",
  code: "valuation",
  kind: "team",
  owner_id: "u1",
  archived: false,
  revision: 1,
  permissions: ["reports.edit", "folders.manage", "code.edit"],
};
const api = <T>(method: string, url: string, body?: unknown) =>
  dispatchLightdashApi<T>({
    method: method as "GET",
    url,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const METRIC_QUERY = {
  exploreName: "valuation__asset_view",
  dimensions: ["asset_view_asset_name"],
  metrics: ["asset_view_book_value"],
  filters: {},
  sorts: [],
  limit: 500,
  tableCalculations: [],
};

describe("CSV uses current saved export permissions", () => {
  async function readyQuery(
    backend: Backend,
    ctx: () => { space: SpaceSummary; userId: string; reportId?: string },
  ) {
    uninstall = installHandlers(backend, ctx);
    const result = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    await settle(
      () => api<{ status: string }>("GET", `/projects/s1/query/${result.queryUuid}`),
      (page) => page.status === QueryHistoryStatus.READY,
    );
    return result.queryUuid;
  }
  function exportingBackend(extra: Record<string, (call: Call) => unknown> = {}) {
    return fakeBackend({
      "GET /semantic-models/published": () => [MODEL],
      "GET /schema\\?.*": () => ({ ...MODEL, snapshot_set_id: "a".repeat(64) }),
      "POST /query": () => ({
        data: CUBE_ROWS,
        annotation: {},
        release_id: "rel1",
        snapshot_set_id: "a".repeat(64),
        next_cursor: null,
      }),
      ...extra,
    });
  }
  it("refuses a cached query after model export permission is revoked", async () => {
    const fake = exportingBackend({
      "GET /query/export/check\\?model_id=.*": () => {
        throw Object.assign(new Error("Export revoked"), { status: 403 });
      },
    });
    const id = await readyQuery(fake.backend, () => ({ space: SPACE, userId: "u1" }));
    await expect(
      api("POST", `/projects/s1/query/${id}/schedule-download`, { type: "csv" }),
    ).rejects.toMatchObject({ error: { statusCode: 403 } });
    expect(
      fake.calls.filter((call) => call.path === "/query/export/check?model_id=valuation"),
    ).toHaveLength(1);
  });
  it("checks the query's saved report even after another report tab becomes active", async () => {
    const fake = exportingBackend({
      "GET /spaces/s1/resources/report/original/export-check": () => {
        throw Object.assign(new Error("Report export revoked"), { status: 403 });
      },
    });
    let context = { space: SPACE, userId: "u1", reportId: "original" };
    const id = await readyQuery(fake.backend, () => context);
    context = { ...context, reportId: "different" };
    await expect(
      api("POST", `/projects/s1/query/${id}/schedule-download`, { type: "csv" }),
    ).rejects.toMatchObject({ error: { statusCode: 403 } });
    expect(fake.calls.map((call) => call.path)).toContain(
      "/spaces/s1/resources/report/original/export-check",
    );
  });
  it("refuses a previous space's query after the active space changes", async () => {
    const fake = exportingBackend();
    let context = { space: SPACE, userId: "u1" };
    const id = await readyQuery(fake.backend, () => context);
    context = { ...context, space: { ...SPACE, id: "other" } };
    await expect(
      api("POST", `/projects/other/query/${id}/schedule-download`, { type: "csv" }),
    ).rejects.toMatchObject({ error: { name: "ForbiddenError" } });
  });
  it("captures the source report before metadata awaits allow a tab switch", async () => {
    let releaseSchema: ((value: unknown) => void) | undefined;
    const fake = exportingBackend({
      "GET /schema\\?.*": () =>
        new Promise((resolve) => {
          releaseSchema = resolve;
        }),
      "GET /spaces/s1/resources/report/original/export-check": () => {
        throw Object.assign(new Error("Report export revoked"), { status: 403 });
      },
    });
    let context = { space: SPACE, userId: "u1", reportId: "original" };
    uninstall = installHandlers(fake.backend, () => context);
    const pending = api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    await settle(async () => !!releaseSchema, Boolean);
    context = { ...context, reportId: "different" };
    releaseSchema!({ ...MODEL, snapshot_set_id: "a".repeat(64) });
    const { queryUuid } = await pending;
    await settle(
      () => api<{ status: string }>("GET", `/projects/s1/query/${queryUuid}`),
      (page) => page.status === QueryHistoryStatus.READY,
    );
    await expect(
      api("POST", `/projects/s1/query/${queryUuid}/schedule-download`, { type: "csv" }),
    ).rejects.toMatchObject({ error: { statusCode: 403 } });
    expect(fake.calls.map((call) => call.path)).toContain(
      "/spaces/s1/resources/report/original/export-check",
    );
  });
});
const CUBE_ROWS = [
  { "asset_view.asset_name": "A", "asset_view.book_value": "123456789012345678.129" },
  { "asset_view.asset_name": "B", "asset_view.book_value": "2" },
  { "asset_view.asset_name": "C", "asset_view.book_value": "3" },
];
async function settle<T>(f: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  for (let i = 0; i < 50; i++) {
    const v = await f();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("没等到结果");
}

let uninstall = () => {};
afterEach(() => uninstall());

describe("上下文", () => {
  beforeEach(() => {
    uninstall = installHandlers(fakeBackend({}).backend, () => ({ space: SPACE, userId: "u1" }));
  });

  it("health / account / user", async () => {
    expect(
      await api<{ isAuthenticated: boolean }>("GET", "/health?skipMigrationCheck=true"),
    ).toMatchObject({ isAuthenticated: true });
    expect(parseAccount(await api("GET", "/user/account")).isRegisteredUser()).toBe(true);
    const user = await api<{ abilityRules: never }>("GET", "/user");
    const ability = new Ability(user.abilityRules);
    expect(ability.can("manage", subject("Explore", { projectUuid: "s1" }))).toBe(true);
    expect(ability.can("manage", subject("SavedChart", { projectUuid: "s1" }))).toBe(true);

    expect(ability.can("manage", subject("Dashboard", { projectUuid: "s1" }))).toBe(true);

    expect(
      ability.can("manage", subject("CustomSqlTableCalculations", { projectUuid: "s1" })),
    ).toBe(true);
  });

  it("能改报表但不能写代码仓库：编辑按钮不出（保存是写进变更，点了也只会报没权限）", async () => {
    uninstall();
    uninstall = installHandlers(fakeBackend({}).backend, () => ({
      space: { ...SPACE, permissions: ["reports.edit", "code.view"] },
      userId: "u1",
    }));
    const ability = new Ability((await api<{ abilityRules: never }>("GET", "/user")).abilityRules);
    expect(ability.can("view", subject("SavedChart", { projectUuid: "s1" }))).toBe(true);
    expect(ability.can("manage", subject("SavedChart", { projectUuid: "s1" }))).toBe(false);
    expect(ability.can("manage", subject("Dashboard", { projectUuid: "s1" }))).toBe(false);
  });

  it("项目的仓库类型是 DuckDB：表计算的公式按 DuckDB 方言编译（上游据此开公式模式）", async () => {
    const project = await api<{ warehouseConnection?: { type: string } }>("GET", "/projects/s1");
    expect(project.warehouseConnection?.type).toBe("duckdb");
  });

  it("只读空间：能看不能改", async () => {
    uninstall();
    uninstall = installHandlers(fakeBackend({}).backend, () => ({
      space: { ...SPACE, permissions: [] },
      userId: "u1",
    }));
    const ability = new Ability((await api<{ abilityRules: never }>("GET", "/user")).abilityRules);
    expect(ability.can("view", subject("Project", { projectUuid: "s1" }))).toBe(true);
    expect(ability.can("manage", subject("SavedChart", { projectUuid: "s1" }))).toBe(false);
    expect(ability.can("view", subject("Dashboard", { projectUuid: "s1" }))).toBe(true);
    expect(ability.can("manage", subject("Dashboard", { projectUuid: "s1" }))).toBe(false);

    expect(ability.can("manage", subject("ExportCsv", { projectUuid: "s1" }))).toBe(true);
    expect(
      ability.can("manage", subject("CustomSqlTableCalculations", { projectUuid: "s1" })),
    ).toBe(false);
  });

  it("正在看的是别人的报表：不能改它，新建 / 另存副本照样可以；离开报表恢复", async () => {
    const rules = async () =>
      new Ability((await api<{ abilityRules: never }>("GET", "/user")).abilityRules);
    try {
      setReportEdit(false);
      const locked = await rules();
      for (const name of ["SavedChart", "Dashboard"]) {
        expect(locked.can("manage", subject(name, { projectUuid: "s1" })), name).toBe(false);
        expect(locked.can("create", subject(name, { projectUuid: "s1" })), name).toBe(true);
        expect(locked.can("view", subject(name, { projectUuid: "s1" })), name).toBe(true);
      }

      expect(locked.can("manage", subject("Explore", { projectUuid: "s1" }))).toBe(true);
    } finally {
      setReportEdit(null);
    }
    expect((await rules()).can("manage", subject("SavedChart", { projectUuid: "s1" }))).toBe(true);
  });

  it("正在看的报表关了导出：能力规则里没有导出，离开报表恢复", async () => {
    uninstall();
    uninstall = installHandlers(fakeBackend({}).backend, () => ({
      space: { ...SPACE, permissions: [] },
      userId: "u1",
    }));
    const canExport = async () =>
      new Ability((await api<{ abilityRules: never }>("GET", "/user")).abilityRules).can(
        "manage",
        subject("ExportCsv", { projectUuid: "s1" }),
      );
    setReportExport(false);
    try {
      expect(await canExport()).toBe(false);
      await expect(saveExport(new Blob(["a"], { type: "text/csv" }), "x")).rejects.toBeInstanceOf(
        ExportBlockedError,
      );
    } finally {
      setReportExport(null);
    }
    expect(await canExport()).toBe(true);
  });

  it("别的空间的项目拒绝访问", async () => {
    await expect(api("GET", "/projects/other")).rejects.toMatchObject({
      error: { name: "ForbiddenError" },
    });
  });

  it.each(["personal", "team"] as const)(
    "%s 空间取数首屏能读取空的表分组配置，不访问后端",
    async (kind) => {
      uninstall();
      const fake = fakeBackend({});
      uninstall = installHandlers(fake.backend, () => ({
        space: { ...SPACE, kind },
        userId: "u1",
      }));
      expect(await api("GET", "/projects/s1/table-groups")).toEqual({});
      expect(fake.calls).toEqual([]);
    },
  );

  it("表分组配置只允许读取当前空间", async () => {
    await expect(api("GET", "/projects/other/table-groups")).rejects.toMatchObject({
      error: { name: "ForbiddenError", statusCode: 403 },
    });
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])("拒绝通过 %s 修改表分组配置", async (method) => {
    await expect(
      api(method, "/projects/s1/table-groups", { group: "changed" }),
    ).rejects.toMatchObject({
      error: { name: "NotSupportedError", statusCode: 405 },
    });
  });

  it("未实现与不支持的接口给出上游 ApiError 形状", async () => {
    await expect(api("GET", "/jobs/j1")).rejects.toMatchObject({
      status: "error",
      error: { data: { kind: "planned" } },
    });
    await expect(api("GET", "/ai/agents")).rejects.toMatchObject({
      status: "error",
      error: { data: { kind: "unsupported" } },
    });
  });
});

describe("尚未准备好数据的已发布视图", () => {
  let calls: Call[];
  beforeEach(() => {
    const fake = fakeBackend({
      "GET /semantic-models/published": () => [MODEL],
      "GET /schema\\?.*": () => ({ ...MODEL, snapshot_set_id: null }),
      "POST /query/sql": () => ({ sql: "SELECT 1", params: [] }),
      "POST /query": () => ({ data: [], annotation: {}, next_cursor: null }),
      "GET /filter-values\\?.*": () => ({ values: ["不应请求"] }),
    });
    calls = fake.calls;
    uninstall = installHandlers(fake.backend, () => ({ space: SPACE, userId: "u1" }));
  });

  it("能读取授权字段，并明确标记数据尚未就绪", async () => {
    const explore = await api<{
      tables: Record<string, unknown>;
      customMeta?: Record<string, unknown>;
    }>("GET", "/projects/s1/explores/valuation__asset_view");
    expect(Object.keys(explore.tables)).toEqual(["asset_view"]);
    expect(explore.customMeta?.shuziQueryReady).toBe(false);
    expect(calls.map((call) => call.path)).toContain("/schema?model_id=valuation&view=asset_view");
  });

  it("选字段时不会自动编译不可查询的视图", async () => {
    expect(
      await api("POST", "/projects/s1/explores/valuation__asset_view/compileQuery", METRIC_QUERY),
    ).toEqual({ query: "", parameterReferences: [] });
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
  });

  it("运行时在结果面板解释数据状态，不向后端发起无效查询", async () => {
    const started = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    const result = await settle(
      () =>
        api<{ status: string; error?: string }>("GET", `/projects/s1/query/${started.queryUuid}`),
      (value) => value.status !== QueryHistoryStatus.PENDING,
    );
    expect(result).toMatchObject({ status: QueryHistoryStatus.ERROR });
    expect(result.error).toContain("尚未准备好可查询数据");
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
  });

  it("筛选值搜索不请求尚未就绪的数据", async () => {
    await api("GET", "/projects/s1/explores/valuation__asset_view");
    const result = await api("POST", "/projects/s1/field/asset_view_asset_name/search", {
      table: "asset_view",
      search: "",
      limit: 20,
    });
    expect(result).toMatchObject({ results: [] });
    expect(calls.some((call) => call.path.startsWith("/filter-values"))).toBe(false);
  });

  it("请求合计也解释数据状态，不发起范围或合计查询", async () => {
    const source = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    const started = await api<{ queryUuid: string }>(
      "POST",
      `/projects/s1/query/${source.queryUuid}/calculate-total`,
      {},
    );
    const result = await settle(
      () =>
        api<{ status: string; error?: string }>("GET", `/projects/s1/query/${started.queryUuid}`),
      (value) => value.status !== QueryHistoryStatus.PENDING,
    );
    expect(result).toMatchObject({ status: QueryHistoryStatus.ERROR });
    expect(result.error).toContain("尚未准备好可查询数据");
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
  });
});

describe("Explore 与查询", () => {
  let calls: Call[];
  let fail = false;
  let hang = false;
  beforeEach(() => {
    fail = false;
    hang = false;
    const fake = fakeBackend({
      "GET /semantic-models/published": () => [MODEL],
      "GET /schema\\?.*": () => ({ ...MODEL, snapshot_set_id: "a".repeat(64) }),
      "POST /query": (c) => {
        if (fail) throw Object.assign(new Error("Cube 超时"), { status: 504 });
        if (hang) return new Promise(() => {});
        const body = c.body as { query: { dimensions: string[] } };
        return {
          data: body.query.dimensions.length
            ? CUBE_ROWS
            : [{ "asset_view.book_value": "123456789012345683.129" }],
          annotation: {},
          release_id: "rel1",
          snapshot_set_id: "a".repeat(64),
          next_cursor: null,
        };
      },
    });
    calls = fake.calls;
    uninstall = installHandlers(fake.backend, () => ({ space: SPACE, userId: "u1" }));
  });

  it("列表与单个 Explore（单个走授权后的 /schema）", async () => {
    expect(await api<{ name: string }[]>("GET", "/projects/s1/explores")).toEqual([
      expect.objectContaining({ name: "valuation__asset_view" }),
    ]);
    const explore = await api<{ tables: Record<string, unknown> }>(
      "GET",
      "/projects/s1/explores/valuation__asset_view",
    );
    expect(Object.keys(explore.tables)).toEqual(["asset_view"]);
    expect(calls.map((c) => c.path)).toContain("/schema?model_id=valuation&view=asset_view");
  });

  it("提交 → 轮询 → 分页", async () => {
    const started = await api<{ queryUuid: string; fields: Record<string, unknown> }>(
      "POST",
      "/projects/s1/query/metric-query",
      { query: METRIC_QUERY },
    );
    expect(Object.keys(started.fields).sort()).toEqual([
      "asset_view_asset_name",
      "asset_view_book_value",
    ]);
    type Page = {
      status: string;
      rows: { asset_view_book_value: { value: { raw: string } } }[];
      totalResults: number;
      nextPage?: number;
    };
    const page1 = await settle(
      () => api<Page>("GET", `/projects/s1/query/${started.queryUuid}?page=1&pageSize=2`),
      (p) => p.status === QueryHistoryStatus.READY,
    );
    expect(page1.rows).toHaveLength(2);
    expect(page1.rows[0].asset_view_book_value.value.raw).toBe("123456789012345678.129");
    expect(page1.totalResults).toBe(3);
    expect(page1.nextPage).toBe(2);
    const page2 = await api<Page>(
      "GET",
      `/projects/s1/query/${started.queryUuid}?page=2&pageSize=2`,
    );
    expect(page2.rows).toHaveLength(1);
    expect(page2.nextPage).toBeUndefined();
  });

  it("固定箱数：先用 min / max 叠加查询取范围，再按十进制精确区间分箱", async () => {
    uninstall();
    const view = MODEL.members[0];
    const face = { name: "face_value", label: "面值", type: "number", description: "" };
    const model = {
      ...MODEL,
      members: [
        { ...view, dimensions: [...view.dimensions, { ...face, format: null, agg_type: null }] },
      ],
    };
    const fake = fakeBackend({
      "GET /semantic-models/published": () => [model],
      "GET /schema\\?.*": () => ({ ...model, snapshot_set_id: "a".repeat(64) }),
      "POST /query": (c) => {
        const body = c.body as { query: { measures: string[] } };
        const data =
          body.query.measures[0] === "asset_view.x_min0"
            ? [{ "asset_view.x_min0": "0.1", "asset_view.x_max0": "0.4" }]
            : [{ "asset_view.x_b0": "<0.2", "asset_view.asset_count": "3" }];
        return {
          data,
          annotation: {},
          release_id: "rel1",
          snapshot_set_id: "a".repeat(64),
          next_cursor: null,
        };
      },
    });

    const headers: (Record<string, string> | undefined)[] = [];
    uninstall = installHandlers(
      {
        ...fake.backend,
        send: (method, path, body, onMeta, extra) => {
          if (path === "/query") headers.push(extra);
          return fake.backend.send(method, path, body, onMeta, extra);
        },
      },
      () => ({ space: SPACE, userId: "u1" }),
    );
    const started = await api<{ queryUuid: string; fields: Record<string, unknown> }>(
      "POST",
      "/projects/s1/query/metric-query",
      {
        query: {
          ...METRIC_QUERY,
          dimensions: ["band"],
          metrics: ["asset_view_asset_count"],
          customDimensions: [
            {
              id: "band",
              name: "面值段",
              table: "asset_view",
              type: "bin",
              dimensionId: "asset_view_face_value",
              binType: "fixed_number",
              binNumber: 3,
            },
          ],
        },
      },
    );
    expect(Object.keys(started.fields)).toContain("band");
    const page = await settle(
      () =>
        api<{ status: string; rows: { band: { value: { raw: string } } }[] }>(
          "GET",
          `/projects/s1/query/${started.queryUuid}`,
        ),
      (p) => p.status === QueryHistoryStatus.READY,
    );
    expect(page.rows[0].band.value.raw).toBe("<0.2");
    expect(headers).toEqual([
      { "X-Shuzi-Query-Source": "explore" },
      { "X-Shuzi-Query-Source": "explore" },
    ]);
    const [pre, main] = fake.calls.filter((c) => c.path === "/query").map((c) => c.body) as {
      overlay: { measures?: unknown; bins?: unknown };
    }[];
    expect(pre.overlay).toEqual({
      measures: [
        { name: "x_min0", aggregation: "min", base: "face_value" },
        { name: "x_max0", aggregation: "max", base: "face_value" },
      ],
    });
    expect(main.overlay.bins).toEqual([
      {
        name: "x_b0",
        label: "面值段",
        base: "face_value",
        kind: "custom_range",
        ranges: [{ upper: "0.2" }, { lower: "0.2", upper: "0.3" }, { lower: "0.3" }],
      },
    ]);
  });

  it("公式表计算：请求带 post（除法是 shuzi_div），结果行里有表计算列、按上游格式化；合计不带 post", async () => {
    uninstall();
    const fake = fakeBackend({
      "GET /semantic-models/published": () => [MODEL],
      "GET /schema\\?.*": () => ({ ...MODEL, snapshot_set_id: "a".repeat(64) }),
      "POST /query": (c) => {
        const body = c.body as { post?: unknown; query: { dimensions: string[] } };
        const data = body.query.dimensions.length
          ? CUBE_ROWS.map((r, i) => ({
              ...r,
              ...(body.post
                ? { x_c0: ["12345678901234.567812900000", "0.00025", "0.0003"][i] }
                : {}),
            }))
          : [{ "asset_view.book_value": "123456789012345683.129" }];
        return {
          data,
          annotation: {},
          release_id: "rel1",
          snapshot_set_id: "a".repeat(64),
          next_cursor: null,
        };
      },
    });
    uninstall = installHandlers(fake.backend, () => ({ space: SPACE, userId: "u1" }));
    const query = {
      ...METRIC_QUERY,
      tableCalculations: [
        { name: "wan", displayName: "万元", formula: "=asset_view_book_value / 10000" },
      ],
    };
    const started = await api<{ queryUuid: string; fields: Record<string, unknown> }>(
      "POST",
      "/projects/s1/query/metric-query",
      { query },
    );
    expect(Object.keys(started.fields)).toContain("wan");
    const page = await settle(
      () =>
        api<{ status: string; rows: { wan: { value: { raw: string; formatted: string } } }[] }>(
          "GET",
          `/projects/s1/query/${started.queryUuid}`,
        ),
      (p) => p.status === QueryHistoryStatus.READY,
    );
    expect(page.rows[0].wan.value.raw).toBe("12345678901234.567812900000");
    const [main] = fake.calls.filter((c) => c.path === "/query").map((c) => c.body) as {
      post?: { calculations: { sql: string }[] };
    }[];
    expect(main.post?.calculations[0].sql).toBe('shuzi_div("asset_view.book_value", 10000)');
    await api("POST", `/projects/s1/query/${started.queryUuid}/calculate-total`, {});
    const total = fake.calls.filter((c) => c.path === "/query").at(-1)?.body as { post?: unknown };
    expect(total.post).toBeUndefined();
  });

  it("编译 SQL：还没选任何字段时不打后端、回空 SQL（后端对空查询回 422，会被当错误打到控制台）", async () => {
    const compile = (metricQuery: unknown) =>
      api<{ query: string }>(
        "POST",
        "/projects/s1/explores/valuation__asset_view/compileQuery",
        metricQuery,
      );
    const empty = await compile({ ...METRIC_QUERY, dimensions: [], metrics: [], sorts: [] });
    expect(empty).toEqual({ query: "", parameterReferences: [] });
    expect(calls.map((c) => c.path)).not.toContain("/query/sql");
  });

  it("公式编辑器的逐字校验走本地编译（不打后端）", async () => {
    const result = await api<{ valid: boolean; compiledSql?: string }>(
      "POST",
      "/projects/s1/explores/valuation__asset_view/validateFormula",
      { formula: "=asset_view_book_value / 10000", metricQuery: METRIC_QUERY },
    );
    expect(result).toEqual({
      valid: true,
      compiledSql: 'shuzi_div("asset_view.book_value", 10000)',
    });
    expect(calls.map((c) => c.path)).not.toContain("/query");
  });

  it("日期缩放：只换粒度、结果仍按原字段 ID 返回，列按缩放后的粒度格式化（与上游 dateZoom.ts 一致）", async () => {
    uninstall();
    const fake = fakeBackend({
      "GET /semantic-models/published": () => [MODEL],
      "GET /schema\\?.*": () => ({ ...MODEL, snapshot_set_id: "a".repeat(64) }),
      "POST /query": () => ({
        data: [
          {
            "asset_view.valuation_date.week": "2024-03-04T00:00:00.000",
            "asset_view.book_value": "1.5",
          },
        ],
        annotation: {},
        release_id: "rel1",
        snapshot_set_id: "a".repeat(64),
        next_cursor: null,
      }),
    });
    uninstall = installHandlers(fake.backend, () => ({ space: SPACE, userId: "u1" }));
    const started = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: { ...METRIC_QUERY, dimensions: ["asset_view_valuation_date_month"] },
      dateZoom: { granularity: "Week" },
    });
    type Page = {
      status: string;
      rows: Record<string, { value: { raw: string } }>[];
      columns: Record<string, { timeInterval?: string }>;
    };
    const page = await settle(
      () => api<Page>("GET", `/projects/s1/query/${started.queryUuid}`),
      (p) => p.status === QueryHistoryStatus.READY,
    );
    const body = fake.calls.find((c) => c.path === "/query")?.body as {
      query: { timeDimensions: { dimension: string; granularity: string }[] };
    };
    expect(body.query.timeDimensions).toEqual([
      { dimension: "asset_view.valuation_date", granularity: "week" },
    ]);
    expect(page.rows[0].asset_view_valuation_date_month.value.raw).toBe("2024-03-04T00:00:00.000Z");
    expect(page.columns.asset_view_valuation_date_month.timeInterval).toBe("WEEK");
  });

  it("分组透视：向 Cube 取足扁平行，按上游形状返回透视后的页；超出上限报错不给缺格的表", async () => {
    uninstall();
    let more = false;
    const fake = fakeBackend({
      "GET /semantic-models/published": () => [MODEL],
      "GET /schema\\?.*": () => ({ ...MODEL, snapshot_set_id: "a".repeat(64) }),
      "POST /query": (c) => ({

        data: more
          ? Array.from({ length: (c.body as { query: { limit: number } }).query.limit }, () => ({
              "asset_view.valuation_date.month": "2024-01-01T00:00:00.000",
              "asset_view.asset_name": "A",
              "asset_view.book_value": "1",
            }))
          : [
              {
                "asset_view.valuation_date.month": "2024-01-01T00:00:00.000",
                "asset_view.asset_name": "A",
                "asset_view.book_value": "123456789012345678.129",
              },
              {
                "asset_view.valuation_date.month": "2024-01-01T00:00:00.000",
                "asset_view.asset_name": "B",
                "asset_view.book_value": "2",
              },
            ],
        annotation: {},
        release_id: "rel1",
        snapshot_set_id: "a".repeat(64),
        next_cursor: more ? "next" : null,
      }),
    });
    uninstall = installHandlers(fake.backend, () => ({ space: SPACE, userId: "u1" }));
    const body = {
      query: {
        ...METRIC_QUERY,
        dimensions: ["asset_view_valuation_date_month", "asset_view_asset_name"],
        limit: 10,
      },
      pivotConfiguration: {
        indexColumn: { reference: "asset_view_valuation_date_month", type: "time" },
        valuesColumns: [{ reference: "asset_view_book_value", aggregation: "any" }],
        groupByColumns: [{ reference: "asset_view_asset_name" }],
        sortBy: undefined,
      },
    };
    type Page = {
      status: string;
      error?: string;
      rows: Record<string, { value: { raw: string } }>[];
      pivotDetails: { valuesColumns: { pivotColumnName: string }[] } | null;
    };
    const started = await api<{ queryUuid: string }>(
      "POST",
      "/projects/s1/query/metric-query",
      body,
    );
    const page = await settle(
      () => api<Page>("GET", `/projects/s1/query/${started.queryUuid}`),
      (p) => p.status !== QueryHistoryStatus.PENDING,
    );
    expect(page.pivotDetails?.valuesColumns.map((c) => c.pivotColumnName)).toEqual([
      "asset_view_book_value_any_A",
      "asset_view_book_value_any_B",
    ]);
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]["asset_view_book_value_any_A"].value.raw).toBe("123456789012345678.129");
    const sent = fake.calls.find((c) => c.path === "/query")?.body as { query: { limit: number } };
    expect(sent.query.limit).toBe(100000);


    const { jobId } = await api<{ jobId: string }>(
      "POST",
      `/projects/s1/query/${started.queryUuid}/schedule-download`,
      {
        type: "csv",
        onlyRaw: true,
        customLabels: { asset_view_book_value: "金额" },
        hiddenFields: [],
      },
    );
    const status = await api<{ details: { fileUrl: string } }>(
      "GET",
      `/schedulers/job/${jobId}/status`,
    );
    const csv = await resolveObjectURL(status.details.fileUrl)!.text();
    expect(csv.split("\r\n")[0]).toBe("估值日 月,金额 - A,金额 - B");
    const hidden = await api<{ jobId: string }>(
      "POST",
      `/projects/s1/query/${started.queryUuid}/schedule-download`,
      { type: "csv", onlyRaw: true, hiddenFields: ["asset_view_book_value"] },
    );
    const hiddenCsv = await resolveObjectURL(
      (await api<{ details: { fileUrl: string } }>("GET", `/schedulers/job/${hidden.jobId}/status`))
        .details.fileUrl,
    )!.text();
    expect(hiddenCsv.split("\r\n")[0]).toBe("估值日 月");

    more = true;
    const again = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", body);
    const failed = await settle(
      () => api<Page>("GET", `/projects/s1/query/${again.queryUuid}`),
      (p) => p.status !== QueryHistoryStatus.PENDING,
    );
    expect(failed.status).toBe(QueryHistoryStatus.ERROR);
    expect(failed.error).toMatch(/透视/);
  });

  it("导出 CSV：schedule-download → 轮询任务 → blob 地址；列顺序、隐藏列、自定义标签照请求；原值逐位", async () => {
    const started = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    await settle(
      () => api<{ status: string }>("GET", `/projects/s1/query/${started.queryUuid}`),
      (p) => p.status === QueryHistoryStatus.READY,
    );
    const { jobId } = await api<{ jobId: string }>(
      "POST",
      `/projects/s1/query/${started.queryUuid}/schedule-download`,
      {
        type: "csv",
        onlyRaw: true,
        columnOrder: ["asset_view_book_value", "asset_view_asset_name"],
        hiddenFields: [],
        customLabels: { asset_view_book_value: "金额（元）" },
      },
    );
    const status = await api<{ status: string; details: { fileUrl: string; truncated: boolean } }>(
      "GET",
      `/schedulers/job/${jobId}/status`,
    );
    expect(status.status).toBe("completed");
    const blob = resolveObjectURL(status.details.fileUrl);

    expect([...new Uint8Array(await blob!.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = await blob!.text();
    expect(text.split("\r\n").slice(0, 2)).toEqual([
      "金额（元）,资产名称",
      "123456789012345678.129,A",
    ]);

    const { jobId: xlsxJob } = await api<{ jobId: string }>(
      "POST",
      `/projects/s1/query/${started.queryUuid}/schedule-download`,
      {
        type: "xlsx",
        onlyRaw: true,
        columnOrder: ["asset_view_book_value", "asset_view_asset_name"],
        hiddenFields: [],
        customLabels: { asset_view_book_value: "金额（元）" },
      },
    );
    const xlsxStatus = await api<{ details: { fileUrl: string } }>(
      "GET",
      `/schedulers/job/${xlsxJob}/status`,
    );
    const xlsxBlob = resolveObjectURL(xlsxStatus.details.fileUrl)!;
    expect(xlsxBlob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const { unzipSync, strFromU8 } = await import("fflate");
    const files = unzipSync(new Uint8Array(await xlsxBlob.arrayBuffer()));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain("金额（元）");
    expect(sheet).toContain("123456789012345678.129");
    await expect(
      api("POST", `/projects/s1/query/${started.queryUuid}/schedule-download`, { type: "pdf" }),
    ).rejects.toMatchObject({ error: { name: "NotSupportedError" } });
  });

  it("已有查询切换语言后导出当前语言表头，保留原值、自定义标签和查询缓存", async () => {
    const column = MODEL.members[0].dimensions[0];
    const original = column.localizations;
    column.localizations = { en: { label: "Asset name" } };
    setRuntimeLocale("zh-CN");
    try {
      const started = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
        query: METRIC_QUERY,
      });
      await settle(
        () => api<{ status: string }>("GET", `/projects/s1/query/${started.queryUuid}`),
        (p) => p.status === QueryHistoryStatus.READY,
      );
      const queries = calls.filter((c) => c.path === "/query").length;
      setRuntimeLocale("en");
      const { jobId } = await api<{ jobId: string }>(
        "POST",
        `/projects/s1/query/${started.queryUuid}/schedule-download`,
        {
          type: "csv",
          onlyRaw: true,
          columnOrder: ["asset_view_book_value", "asset_view_asset_name"],
          customLabels: { asset_view_book_value: "Custom amount" },
        },
      );
      const status = await api<{ details: { fileUrl: string } }>(
        "GET",
        `/schedulers/job/${jobId}/status`,
      );
      expect(
        (await resolveObjectURL(status.details.fileUrl)!.text()).split("\r\n").slice(0, 2),
      ).toEqual(["Custom amount,Asset name", "123456789012345678.129,A"]);
      expect(calls.filter((c) => c.path === "/query")).toHaveLength(queries);
    } finally {
      column.localizations = original;
      setRuntimeLocale("zh-CN");
    }
  });

  it("失败与取消", async () => {
    fail = true;
    const started = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    const failed = await settle(
      () =>
        api<{ status: string; error?: string }>("GET", `/projects/s1/query/${started.queryUuid}`),
      (p) => p.status === QueryHistoryStatus.ERROR,
    );
    expect(failed.error).toContain("Cube 超时");
    fail = false;
    hang = true;
    const again = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    await api("POST", `/projects/s1/query/${again.queryUuid}/cancel`);
    expect(
      (await api<{ status: string }>("GET", `/projects/s1/query/${again.queryUuid}`)).status,
    ).toBe(QueryHistoryStatus.CANCELLED);
  });

  it("合计走补充查询，值保持十进制字符串", async () => {
    const started = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    const total = await api<{ queryUuid: string }>(
      "POST",
      `/projects/s1/query/${started.queryUuid}/calculate-total`,
      { kind: "grandTotal" },
    );
    const page = await settle(
      () =>
        api<{ status: string; rows: Record<string, { value: { raw: string } }>[] }>(
          "GET",
          `/projects/s1/query/${total.queryUuid}`,
        ),
      (p) => p.status === QueryHistoryStatus.READY,
    );
    expect(page.rows[0].asset_view_book_value.value.raw).toBe("123456789012345683.129");
    const totalCall = calls.filter((c) => c.path === "/query").at(-1)!.body as {
      query: { dimensions: string[] };
    };
    expect(totalCall.query.dimensions).toEqual([]);
  });

  it("透视时的合计明确不支持（上游按透视列分别合计）", async () => {
    const started = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
      pivotConfiguration: {
        indexColumn: [],
        valuesColumns: [{ reference: "asset_view_book_value", aggregation: "any" }],
        groupByColumns: [{ reference: "asset_view_asset_name" }],
        sortBy: undefined,
      },
    });
    await settle(
      () => api<{ status: string }>("GET", `/projects/s1/query/${started.queryUuid}`),
      (p) => p.status === QueryHistoryStatus.READY,
    );
    await expect(
      api("POST", `/projects/s1/query/${started.queryUuid}/calculate-total`, {}),
    ).rejects.toMatchObject({ error: { name: "NotSupportedError" } });
  });
});


const OTHER_MODEL = { ...MODEL, id: "other", name: "测试模型", release_id: "rel2" };

const markdown = (uuid: string, content: string) => ({
  uuid,
  type: "markdown",
  x: 0,
  y: 0,
  w: 6,
  h: 3,
  tabUuid: null,
  properties: { title: "说明", content },
});
const chartBody = (dimensions: string[]) => ({
  tableName: "valuation__asset_view",
  metricQuery: { ...METRIC_QUERY, dimensions },
  chartConfig: { type: "table" },
  tableConfig: { columnOrder: [] },
});
const chartTile = (uuid: string, savedChartUuid: string) => ({
  uuid,
  type: "saved_chart",
  x: 0,
  y: 0,
  w: 6,
  h: 3,
  tabUuid: null,
  properties: { belongsToDashboard: true, savedChartUuid, chartName: "内嵌图" },
});
const EMPTY_FILTERS = { dimensions: [], metrics: [], tableCalculations: [] };
const idOf = (kind: "chart" | "dashboard", code: string) => reportId("s1", kind, code);



function memoryRepo(models = [MODEL]) {
  type Kind = "chart" | "dashboard";
  type Stored = {
    kind: Kind;
    name: string;
    definition: unknown;
    files: Record<string, string>;
    issues: { severity: "error" | "warning"; path: string; message: string }[];
    directory?: string;
  };
  type Deployed = {
    id: string;
    kind: Kind;
    name: string;
    document: unknown;
    versions: { version: number; document: unknown }[];
  };
  const now = "2026-09-25T00:00:00Z";
  const main = new Map<string, Stored>();
  let change: Map<string, Stored> | null = null;
  let seq = 0;
  const shown = new Map<string, Deployed>();
  const created: string[] = [];
  const state = {
    level: "edit",
    big: false,
    current: null as { id: string; title: string } | null,

    changed: 0,
  };
  const access = {
    current: () => state.current,
    changed: () => void state.changed++,
    ensure: async (title: string) => {
      if (!state.current) {
        state.current = { id: "c1", title };
        change = new Map([...main].map(([code, r]) => [code, structuredClone(r)]));
        created.push(title);
      }
      return state.current;
    },
  };
  const view = () => change ?? main;
  const failure = (status: number, message: string, code?: string) =>
    Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
  const bump = (r: Stored) => {
    r.files = { [`${r.kind}.yaml`]: `b${++seq}` };
  };
  const document = (code: string, r: Stored) => ({
    code,
    kind: r.kind,
    name: r.name,
    directory: r.directory ?? code,
    definition: r.definition,
    files: r.files,
    issues: r.issues,
  });
  const list = (map: Map<string, Stored>) =>
    [...map].map(([code, r]) => ({
      kind: r.kind,
      code,
      directory: r.directory ?? code,
      name: r.name,
      errors: 0,
      warnings: 0,
    }));
  const target = (path: string) => {
    const [kind, code] = path.split("?")[0].split("/").slice(-2);
    return { kind: kind as Kind, code: decodeURIComponent(code) };
  };
  const entry = (d: Deployed) => ({
    id: d.id,
    space_id: "s1",
    parent_id: null,
    name: d.name,
    kind: d.kind,
    path: `/${d.name}`,
    revision: 1,
    latest_version: d.versions.length,
    published_version: d.versions.length,
    created_by: "u1",
    updated_by: "u1",
    created_at: now,
    updated_at: now,
    deleted_at: null,
    expires_at: null,
    trash_root_id: null,
    source_file_id: null,
    document: d.document,
  });
  const found = (id: string) => {
    const d = shown.get(id);
    if (!d) throw failure(404, "not found");
    return d;
  };
  const folders: {
    id: string;
    kind: string;
    name: string;
    parent_id: string | null;
    path: string;
  }[] = [];
  const queries: {
    dimensions: string[];
    filters: unknown[];
    order: [string, string][];
    limit: number;
  }[] = [];
  return {
    access,
    state,
    created,
    queries,
    folders,

    seed(kind: Kind, code: string, definition: unknown, extra: Partial<Stored> = {}) {
      const r: Stored = {
        kind,
        name: code,
        definition: structuredClone(definition),
        files: {},
        issues: [],
        ...extra,
      };
      bump(r);
      (change ?? main).set(code, r);
    },

    deploy(id: string, kind: Kind, name: string, document: unknown, versions = 1) {
      shown.set(id, {
        id,
        kind,
        name,
        document,
        versions: Array.from({ length: versions }, (_, i) => ({ version: i + 1, document })),
      });
    },

    edit(code: string, mutate: (definition: any) => void) {
      const r = view().get(code)!;
      mutate(r.definition);
      bump(r);
    },
    get: (code: string) => view().get(code),
    has: (code: string) => view().has(code),
    codes: () => [...view().keys()],
    routes: {
      "POST /query": (c: Call) => {
        const q = (c.body as { query: (typeof queries)[number] }).query;
        queries.push(q);
        return {
          data: state.big
            ? Array.from({ length: q.limit + 1 }, (_, i) => ({
                "asset_view.asset_name": `A${i}`,
                "asset_view.book_value": "1",
              }))
            : CUBE_ROWS,
          annotation: {},
          release_id: "rel1",
          snapshot_set_id: "a".repeat(64),

          next_cursor: q.limit < CUBE_ROWS.length ? "more" : null,
        };
      },
      "GET /semantic-models/published": () => models,
      "GET /schema\\?.*": (c: Call) => ({
        ...models.find((m) => c.path.includes(`model_id=${m.id}&`))!,
        snapshot_set_id: "a".repeat(64),
      }),

      "POST /codes": (c: Call) => {
        const name = (c.body as { names: string[] }).names[0]!.replaceAll(" ", "_");
        let code = name;
        for (let n = 2; view().has(code); n++) code = `${name}_${n}`;
        return { codes: [code] };
      },

      "GET /spaces/s1/code": () => ({ level: state.level }),
      "GET /spaces/s1/code/resources": () => list(main),
      "GET /spaces/s1/code/changes/c1/resources": () => list(change!),
      "GET /spaces/s1/code/(?:changes/c1/)?resources/(?:chart|dashboard)/[^/]+": (c: Call) => {
        const { code } = target(c.path);
        const r = (c.path.includes("/changes/") ? change! : main).get(code);
        if (!r) throw failure(404, "资源不存在");
        return document(code, r);
      },
      "PUT /spaces/s1/code/changes/c1/resources/(?:chart|dashboard)/[^/]+": (c: Call) => {
        const { kind, code } = target(c.path);
        const body = c.body as {
          definition: unknown;
          base: Record<string, string>;
          name?: string;
          directory?: string;
        };
        const current = change!.get(code);
        if (
          current
            ? JSON.stringify(body.base) !== JSON.stringify(current.files)
            : Object.keys(body.base).length
        )
          throw failure(409, "资源已被其他人修改，请重新读取后再保存", "EDIT_CONFLICT");
        if (!current && [...change!.keys()].includes(code)) throw failure(409, "目录已存在");
        const next: Stored = {
          kind,
          name: body.name ?? current?.name ?? code,
          definition: structuredClone(body.definition),
          files: {},
          issues: [],
          directory: current?.directory ?? body.directory,
        };
        bump(next);
        change!.set(code, next);
        return document(code, next);
      },
      "DELETE /spaces/s1/code/changes/c1/resources/(?:chart|dashboard)/[^/]+": (c: Call) => {
        const { code } = target(c.path);
        const current = change!.get(code);
        if (!current) throw failure(404, "资源不存在");
        if (JSON.stringify((c.body as { base: unknown }).base) !== JSON.stringify(current.files))
          throw failure(409, "资源已被其他人修改，请重新读取后再删除", "EDIT_CONFLICT");
        change!.delete(code);
        return undefined;
      },
      "POST /spaces/s1/code/changes/c1/resources/(?:chart|dashboard)/[^/]+/move": (c: Call) => {
        const code = decodeURIComponent(c.path.split("/").at(-2)!);
        const current = change!.get(code)!;
        const { parent } = c.body as { parent: string };
        current.directory = parent ? `${parent}/${code}` : code;
        return document(code, current);
      },

      "GET /spaces/s1/files/folders": () => folders,
      "POST /spaces/s1/files": (c: Call) => {
        const body = c.body as { name: string; parent_id: string | null };
        const parent = folders.find((f) => f.id === body.parent_id);
        const folder = {
          id: `fold${folders.length + 1}`,
          kind: "folder",
          name: body.name,
          parent_id: body.parent_id,
          path: `${parent?.path ?? ""}/${body.name}`,
        };
        folders.push(folder);
        return folder;
      },
      "GET /spaces/s1/files\\?.*": (c: Call) => {
        const q = new URL(`http://x${c.path}`).searchParams;
        const [kind, search] = [q.get("kind"), q.get("search") ?? ""];
        const items = [...shown.values()]
          .filter((d) => (!kind || d.kind === kind) && d.name.includes(search))
          .map(entry);
        return { items, total: items.length, offset: 0, limit: 200 };
      },
      "GET /spaces/s1/files/[^/?]+": (c: Call) => entry(found(c.path.split("/").pop()!)),
      "GET /spaces/s1/files/[^/]+/versions": (c: Call) =>
        found(c.path.split("/")[4])
          .versions.map((v) => ({
            version: v.version,
            note: "",
            actor_id: "u1",
            actor_name: "张三",
            created_at: now,
            reason: "publish",
          }))
          .reverse(),
      "GET /spaces/s1/files/[^/]+/versions/[0-9]+": (c: Call) => {
        const parts = c.path.split("/");
        const v = found(parts[4]).versions.find((x) => x.version === Number(parts[6]))!;
        return {
          version: v.version,
          note: "",
          actor_id: "u1",
          created_at: now,
          reason: "publish",
          document: v.document,
        };
      },
    },
  };
}

type Repo = ReturnType<typeof memoryRepo>;

const inRepo = (repo: Repo) => () => ({ space: SPACE, userId: "u1", change: repo.access });

describe("图表", () => {
  let repo: Repo;
  let calls: Call[];
  const body = {
    name: "估值图",
    ...chartBody(["asset_view_asset_name"]),
    spaceUuid: "root",
  };
  const DOC = {
    kind: "chart",
    binding: { kind: "cube", model: MODEL, view_name: "asset_view" },
    config: chartBody(["asset_view_asset_name"]),
  };
  const install = () => {
    uninstall();
    const fake = fakeBackend(repo.routes);
    calls = fake.calls;
    uninstall = installHandlers(fake.backend, inRepo(repo));
  };
  const puts = () => calls.filter((c) => c.method === "PUT");
  beforeEach(() => {
    repo = memoryRepo();
    install();
  });

  it("新建：编码取自名字，ID 能提前算出；没有变更先建一个，整份定义连同空基线写进变更", async () => {
    const chart = await api<SavedChart>("POST", "/projects/s1/saved", body);
    expect(chart.uuid).toBe(await idOf("chart", "估值图"));
    expect(repo.created).toHaveLength(1);
    expect(repo.created[0]).toContain("估值图");
    expect(puts()).toHaveLength(1);
    expect(puts()[0]).toMatchObject({
      path: `/spaces/s1/code/changes/c1/resources/chart/${encodeURIComponent("估值图")}`,
      body: {
        base: {},
        name: "估值图",
        definition: { kind: "chart", binding: { model: { release_id: "rel1" } } },
      },
    });
    expect(repo.get("估值图")?.definition).toMatchObject({ config: { tableName: body.tableName } });

    expect(
      calls.filter((c) => c.method !== "GET" && c.path.startsWith("/spaces/s1/files")),
    ).toEqual([]);
  });

  it("存进草稿、删掉之后告诉外壳重读：外壳的报表清单和草稿状态不经适配层，不说一声就停在写之前", async () => {

    const chart = await api<SavedChart>("POST", "/projects/s1/saved", body);
    expect(repo.state.changed).toBe(1);
    await api("DELETE", `/projects/s1/saved/${chart.uuid}`);
    expect(repo.state.changed).toBe(2);
  });

  it("试查询里存图表：绑定已发布的模型，表名去掉草稿前缀，离开试查询也打得开", async () => {
    uninstall();
    const fake = fakeBackend(repo.routes);
    const preview = {
      model: MODEL,
      path: "/spaces/s1/code/changes/c1/preview",
      artifactId: "b".repeat(64),
    };
    uninstall = installHandlers(fake.backend, () => ({ ...inRepo(repo)(), preview }));
    const ability = new Ability((await api<{ abilityRules: never }>("GET", "/user")).abilityRules);
    expect(ability.can("create", subject("SavedChart", { projectUuid: "s1" }))).toBe(true);
    const draft = "draft~valuation__asset_view";
    await api<SavedChart>("POST", "/projects/s1/saved", {
      ...body,
      tableName: draft,
      metricQuery: { ...body.metricQuery, exploreName: draft },
    });
    expect(repo.get("估值图")?.definition).toMatchObject({
      binding: { model: { id: "valuation", release_id: "rel1" }, view_name: "asset_view" },
      config: {
        tableName: "valuation__asset_view",
        metricQuery: { exploreName: "valuation__asset_view" },
      },
    });
  });

  it("试查询里用了草稿里还没发布的字段：保存时说出是哪个，先发布模型再存", async () => {
    uninstall();
    const fake = fakeBackend(repo.routes);
    const view = MODEL.members[0];
    const draftModel = {
      ...MODEL,
      members: [
        {
          ...view,
          measures: [
            ...view.measures,
            { name: "draft_only", label: "草稿里新加的指标", type: "number", agg_type: "number" },
          ],
        },
      ],
    };
    const preview = {
      model: draftModel,
      path: "/spaces/s1/code/changes/c1/preview",
      artifactId: "b".repeat(64),
    };
    uninstall = installHandlers(fake.backend, () => ({ ...inRepo(repo)(), preview }));
    const draft = "draft~valuation__asset_view";
    await expect(
      api("POST", "/projects/s1/saved", {
        ...body,
        tableName: draft,
        metricQuery: {
          ...body.metricQuery,
          exploreName: draft,
          metrics: [...body.metricQuery.metrics, "asset_view_draft_only"],
        },
      }),
    ).rejects.toMatchObject({ error: { message: expect.stringContaining("草稿里新加的指标") } });
    expect(repo.get("估值图")).toBeUndefined();
  });

  it("同名再建一张：编码加后缀；别种资源占着的目录也避开", async () => {
    repo.seed("dashboard", "月度", { kind: "dashboard", binding: null, config: { tiles: [] } });
    const first = await api<SavedChart>("POST", "/projects/s1/saved", { ...body, name: "月度" });
    const second = await api<SavedChart>("POST", "/projects/s1/saved", { ...body, name: "月度" });
    expect(first.uuid).toBe(await idOf("chart", "月度_2"));
    expect(second.uuid).toBe(await idOf("chart", "月度_3"));
    expect(repo.codes()).toEqual(["月度", "月度_2", "月度_3"]);

    expect(repo.created).toHaveLength(1);
  });

  it("重新打开页面（新会话）：按 ID 反查编码读到变更里的图表，保存带上读到时的基线，成功后换成响应里的", async () => {
    const chart = await api<SavedChart>("POST", "/projects/s1/saved", body);
    install();
    const files = repo.get("估值图")!.files;
    expect(await api<SavedChart>("GET", `/saved/${chart.uuid}`)).toMatchObject({
      uuid: chart.uuid,
      name: "估值图",
      tableName: "valuation__asset_view",
    });
    const save = (limit: number) =>
      api("POST", `/saved/${chart.uuid}/version`, {
        ...chartBody(["asset_view_asset_name"]),
        metricQuery: { ...METRIC_QUERY, limit },
      });
    await save(10);
    expect(puts().at(-1)).toMatchObject({
      path: `/spaces/s1/code/changes/c1/resources/chart/${encodeURIComponent("估值图")}`,
      body: { base: files, name: "估值图" },
    });

    const after = repo.get("估值图")!.files;
    expect(after).not.toEqual(files);
    await save(20);
    expect(puts().at(-1)!.body).toMatchObject({ base: after });
    expect(repo.get("估值图")!.definition).toMatchObject({
      config: { metricQuery: { limit: 20 } },
    });
  });

  it("别处改过：保存被拒绝成「已被他人修改」，不覆盖别人的改动", async () => {
    const chart = await api<SavedChart>("POST", "/projects/s1/saved", body);
    install();
    await api("GET", `/saved/${chart.uuid}`);
    repo.edit("估值图", (d) => (d.config.metricQuery.limit = 7));
    await expect(
      api("POST", `/saved/${chart.uuid}/version`, {
        ...chartBody([]),
        metricQuery: { ...METRIC_QUERY, limit: 99 },
      }),
    ).rejects.toMatchObject({ error: { name: "ConflictError", statusCode: 409 } });
    expect(repo.get("估值图")!.definition).toMatchObject({ config: { metricQuery: { limit: 7 } } });

    await expect(api("DELETE", `/saved/${chart.uuid}`)).rejects.toMatchObject({
      error: { name: "ConflictError", statusCode: 409 },
    });
    expect(repo.has("估值图")).toBe(true);
  });

  it("没有当前变更读主线；有变更读变更里的", async () => {
    repo.seed("chart", "估值图", DOC);
    const id = await idOf("chart", "估值图");
    expect(await api<SavedChart>("GET", `/saved/${id}`)).toMatchObject({ name: "估值图" });
    expect(calls.map((c) => c.path)).toContain(
      `/spaces/s1/code/resources/chart/${encodeURIComponent("估值图")}`,
    );
    await repo.access.ensure("改估值图");
    repo.edit("估值图", (d) => (d.config.metricQuery.limit = 7));
    install();
    expect((await api<SavedChart>("GET", `/saved/${id}`)).metricQuery.limit).toBe(7);
  });

  it("变更里新建、还没部署的图表：打开得了，也出现在图表选单与看板列表里，标成未部署", async () => {
    repo.seed("chart", "已部署的图", DOC);
    repo.deploy(await idOf("chart", "已部署的图"), "chart", "已部署的图", DOC);
    await repo.access.ensure("t");
    repo.seed("chart", "新图", DOC);
    repo.seed("dashboard", "新看板", { kind: "dashboard", binding: null, config: { tiles: [] } });
    install();
    const id = await idOf("chart", "新图");
    expect(await api<SavedChart>("GET", `/saved/${id}`)).toMatchObject({ name: "新图" });
    const page = await api<{ data: { name: string; description: string | null }[] }>(
      "GET",
      "/content?projectUuids=s1&contentTypes=chart&pageSize=25&page=1&search=",
    );
    expect(page.data.map((c) => c.name)).toEqual(["已部署的图", "新图"]);
    expect(page.data[0].description).toBeNull();
    expect(page.data[1].description).toBeTruthy();
    expect(
      (await api<{ name: string }[]>("GET", "/projects/s1/dashboards")).map((d) => d.name),
    ).toEqual(["新看板"]);

    const found = await api<{ data: { name: string }[] }>(
      "GET",
      "/content?projectUuids=s1&contentTypes=chart&pageSize=25&page=1&search=新",
    );
    expect(found.data.map((c) => c.name)).toEqual(["新图"]);
  });

  it("模型还没部署（定义为空）：打不开，错误里写明原因", async () => {
    repo.seed("chart", "孤图", null, {
      issues: [
        {
          severity: "warning",
          path: "孤图/chart.yaml",
          message: "模型 valuation 还没有部署，暂时不能预览",
        },
      ],
    });
    await expect(api("GET", `/saved/${await idOf("chart", "孤图")}`)).rejects.toMatchObject({
      error: { message: expect.stringContaining("模型 valuation 还没有部署") },
    });
  });

  it("没有编辑权限：写操作直接给明确的错误，不建变更、不发写请求", async () => {
    repo.state.level = "view";
    repo.seed("chart", "估值图", DOC);
    const id = await idOf("chart", "估值图");
    await api("GET", `/saved/${id}`);
    await expect(api("POST", "/projects/s1/saved", body)).rejects.toMatchObject({
      error: { name: "ForbiddenError", statusCode: 403 },
    });
    await expect(
      api("POST", `/saved/${id}/version`, {
        ...chartBody([]),
        metricQuery: { ...METRIC_QUERY, limit: 9 },
      }),
    ).rejects.toMatchObject({ error: { name: "ForbiddenError" } });
    await expect(api("DELETE", `/saved/${id}`)).rejects.toMatchObject({
      error: { name: "ForbiddenError" },
    });
    expect(repo.created).toEqual([]);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("改名与说明合并成一次保存，编码（目录）不变", async () => {
    const chart = await api<SavedChart>("POST", "/projects/s1/saved", body);
    const before = puts().length;
    const renamed = await api<SavedChart>("PATCH", `/saved/${chart.uuid}`, {
      name: "新名字",
      description: "说明",
    });
    expect(renamed).toMatchObject({ uuid: chart.uuid, name: "新名字" });
    expect(puts()).toHaveLength(before + 1);
    expect(puts().at(-1)).toMatchObject({
      path: `/spaces/s1/code/changes/c1/resources/chart/${encodeURIComponent("估值图")}`,
      body: { name: "新名字", definition: { config: { description: "说明" } } },
    });
    expect(repo.codes()).toEqual(["估值图"]);
    expect(repo.get("估值图")!.name).toBe("新名字");
  });

  it("内容没变的保存不写，也不会为它新建变更", async () => {
    repo.seed("chart", "估值图", DOC);
    const id = await idOf("chart", "估值图");
    await api("GET", `/saved/${id}`);
    await api("POST", `/saved/${id}/version`, chartBody(["asset_view_asset_name"]));
    expect(repo.created).toEqual([]);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("删除：带读到时的基线，从变更里删掉；旧的目录写接口不碰", async () => {
    const chart = await api<SavedChart>("POST", "/projects/s1/saved", body);
    install();
    const files = repo.get("估值图")!.files;
    await api("DELETE", `/projects/s1/saved/${chart.uuid}`);
    expect(calls.filter((c) => c.method !== "GET").at(-1)).toMatchObject({
      method: "DELETE",
      path: `/spaces/s1/code/changes/c1/resources/chart/${encodeURIComponent("估值图")}`,
      body: { base: files },
    });
    expect(repo.has("估值图")).toBe(false);
    expect(
      calls.filter((c) => c.method !== "GET" && c.path.startsWith("/spaces/s1/files")),
    ).toEqual([]);
  });

  it("文件夹：选单里列出目录的文件夹，新建走目录接口；存进 / 移到文件夹 = 资源目录放到对应路径", async () => {
    repo.folders.push({
      id: "sales",
      kind: "folder",
      name: "销售",
      parent_id: null,
      path: "/销售",
    });
    const spaces = await api<{ uuid: string }[]>("GET", "/projects/s1/spaces");
    expect(spaces.map((s) => s.uuid)).toEqual(["root", "sales"]);
    const monthly = await api<{ uuid: string; parentSpaceUuid: string }>(
      "POST",
      "/projects/s1/spaces",
      { name: "月度", parentSpaceUuid: "sales" },
    );
    expect(monthly.parentSpaceUuid).toBe("sales");
    expect(calls.at(-1)).toMatchObject({
      method: "POST",
      path: "/spaces/s1/files",
      body: { kind: "folder", name: "月度", parent_id: "sales" },
    });


    const chart = await api<SavedChart>("POST", "/projects/s1/saved", {
      ...body,
      spaceUuid: monthly.uuid,
    });
    expect(puts().at(-1)!.body).toMatchObject({ directory: "销售/月度/估值图" });
    expect(chart.spaceUuid).toBe(monthly.uuid);


    const before = puts().length;
    const moved = await api<SavedChart>("PATCH", `/saved/${chart.uuid}`, { spaceUuid: "root" });
    expect(calls.filter((c) => c.method === "POST").at(-1)).toMatchObject({
      path: `/spaces/s1/code/changes/c1/resources/chart/${encodeURIComponent("估值图")}/move`,
      body: { parent: "" },
    });
    expect(repo.get("估值图")!.directory).toBe("估值图");
    expect(moved.spaceUuid).toBe("root");
    expect(puts().length).toBeLessThanOrEqual(before + 1);


    await expect(api("POST", `/saved/${chart.uuid}/rollback/1`)).rejects.toMatchObject({
      error: { name: "NotSupportedError" },
    });
  });

  it("不在仓库里的旧报表（只在最近一次部署里）：能打开，不能改", async () => {
    repo.deploy("legacy-id", "chart", "旧图", DOC);
    expect(await api<SavedChart>("GET", "/saved/legacy-id")).toMatchObject({
      uuid: "legacy-id",
      name: "旧图",
    });
    await expect(api("POST", "/saved/legacy-id/version", chartBody([]))).rejects.toMatchObject({
      error: { name: "NotSupportedError" },
    });
    await expect(api("DELETE", "/saved/legacy-id")).rejects.toMatchObject({
      error: { name: "NotSupportedError" },
    });
    expect(repo.created).toEqual([]);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("历史是各次部署的版本，只读；还没部署过就没有历史", async () => {
    const id = await idOf("chart", "估值图");
    repo.seed("chart", "估值图", DOC);
    repo.deploy(id, "chart", "估值图", DOC, 2);
    const history = await api<{
      history: { versionUuid: string; createdBy: { firstName: string } }[];
    }>("GET", `/saved/${id}/history`);
    expect(history.history.map((h) => h.versionUuid)).toEqual(["2", "1"]);
    expect(history.history.map((h) => h.createdBy.firstName)).toEqual(["张三", "张三"]);
    const old = await api<{ chart: SavedChart }>("GET", `/saved/${id}/version/1`);
    expect(old.chart.metricQuery.limit).toBe(500);

    const fresh = await api<SavedChart>("POST", "/projects/s1/saved", { ...body, name: "新图" });
    expect(await api("GET", `/saved/${fresh.uuid}/history`)).toEqual({ history: [] });
  });

  it("GUI 保存保留代码扩展配置与原模型发布绑定，不隐式升级", async () => {
    const pinned = { ...MODEL, release_id: "old-release", artifact_id: "old-artifact" };
    repo.seed("chart", "估值图", {
      ...DOC,
      binding: { ...DOC.binding, model: pinned },
      config: {
        ...DOC.config,
        description: "旧说明",
        customDisplay: { amount: "123456789012345678.12" },
        pivotConfig: { columns: ["old"] },
      },
    });
    await api("POST", `/saved/${await idOf("chart", "估值图")}/version`, {
      tableName: "valuation__asset_view",
      metricQuery: { ...METRIC_QUERY, limit: 100 },
      chartConfig: { type: "table" },
      tableConfig: { columnOrder: [] },
      description: "",
    });
    const written = puts()[0].body as {
      definition: { binding: unknown; config: Record<string, unknown> };
    };
    expect(written.definition.binding).toEqual({
      kind: "cube",
      model: pinned,
      view_name: "asset_view",
    });
    expect(written.definition.config.customDisplay).toEqual({ amount: "123456789012345678.12" });
    expect(written.definition.config.metricQuery).toMatchObject({ limit: 100 });
    expect(written.definition.config).not.toHaveProperty("pivotConfig");
    expect(written.definition.config).not.toHaveProperty("description");
  });

  it("收藏与浏览统计不在范围，但打开图表时上游必调：静默空实现，不刷错误", async () => {
    expect(await api("GET", "/projects/s1/favorites")).toEqual([]);

    expect(await api("GET", "/saved/f1/views")).toEqual({ views: 0, firstViewedAt: null });
  });

  it("空间：根目录固定为 root", async () => {
    const spaces = await api<{ uuid: string; name: string }[]>("GET", "/projects/s1/spaces");
    expect(spaces[0]).toMatchObject({ uuid: "root", name: "估值组" });
  });
});

describe("看板（1c）", () => {
  let lib: Repo;
  let calls: Call[];
  const install = () => {
    uninstall();
    const fake = fakeBackend(lib.routes);
    calls = fake.calls;
    uninstall = installHandlers(fake.backend, inRepo(lib));
  };
  beforeEach(() => {
    lib = memoryRepo();
    install();
  });
  type Dash = {
    uuid: string;
    name: string;
    tiles: { uuid: string }[];
    spaceUuid: string;
    filters: unknown;
  };
  type Doc = {
    config: {
      tiles: { uuid: string; properties: { savedChartUuid?: string } }[];
      charts: Record<string, { config: { metricQuery: { dimensions: string[] } } }>;
    };
  };
  const dashboard = (name: string, tiles: unknown[] = [], extra = {}) =>
    api<Dash>("POST", "/projects/s1/dashboards", { name, tiles, tabs: [], ...extra });
  const defOf = (code: string) => lib.get(code)!.definition as Doc;

  it("建 → 读 → 改图块、改名 → 列表 → 复制 → 删除：都写进当前变更", async () => {
    const created = await dashboard("估值看板", [markdown("t1", "第一版")], { spaceUuid: "root" });
    expect(created).toMatchObject({ name: "估值看板", spaceUuid: "root" });
    expect(created.uuid).toBe(await idOf("dashboard", "估值看板"));
    expect(lib.get("估值看板")).toMatchObject({ kind: "dashboard" });
    expect(lib.get("估值看板")!.definition).toMatchObject({ kind: "dashboard", binding: null });

    const read = await api<Dash>("GET", `/projects/s1/dashboards/${created.uuid}`);
    expect(read.tiles.map((t) => t.uuid)).toEqual(["t1"]);

    await api("PATCH", `/projects/s1/dashboards/${created.uuid}`, {
      tiles: [markdown("t1", "第二版"), markdown("t2", "新增")],
      filters: EMPTY_FILTERS,
      tabs: [],
    });
    expect(defOf("估值看板").config.tiles.map((t) => t.uuid)).toEqual(["t1", "t2"]);

    const renamed = await api<Dash>("PATCH", `/projects/s1/dashboards/${created.uuid}`, {
      name: "估值看板（新）",
    });
    expect(renamed.name).toBe("估值看板（新）");
    expect(lib.codes()).toEqual(["估值看板"]);
    expect(lib.get("估值看板")!.name).toBe("估值看板（新）");

    await dashboard("另一个看板");
    const list = await api<{ uuid: string; name: string }[]>("GET", "/projects/s1/dashboards");
    expect(list.map((d) => d.name).sort()).toEqual(["估值看板（新）", "另一个看板"]);

    const copy = await api<Dash>("POST", `/projects/s1/dashboards?duplicateFrom=${created.uuid}`, {
      dashboardName: "估值看板 副本",
      dashboardDesc: "",
    });
    expect(copy.uuid).not.toBe(created.uuid);
    expect(copy.tiles.map((t) => t.uuid)).toEqual(["t1", "t2"]);
    expect(lib.codes()).toContain("估值看板_副本");

    await api("DELETE", `/projects/s1/dashboards/${created.uuid}`);
    expect(lib.has("估值看板")).toBe(false);

    expect(
      calls.filter((c) => c.method !== "GET" && c.path.startsWith("/spaces/s1/files")),
    ).toEqual([]);
  });

  it("别处改过：保存、删除被拒绝成「已被他人修改」；自己接着改认得自己写下的", async () => {
    const dash = await dashboard("看板");
    await api("GET", `/projects/s1/dashboards/${dash.uuid}`);
    const save = (content: string) =>
      api("PATCH", `/projects/s1/dashboards/${dash.uuid}`, {
        tiles: [markdown("t1", content)],
        filters: EMPTY_FILTERS,
        tabs: [],
      });
    await save("我的第一版");
    await save("我的第二版");

    lib.edit("看板", (d) => (d.config.tiles = [markdown("t9", "别人的")]));
    await expect(save("我的第三版")).rejects.toMatchObject({
      error: { name: "ConflictError", statusCode: 409 },
    });
    await expect(api("DELETE", `/projects/s1/dashboards/${dash.uuid}`)).rejects.toMatchObject({
      error: { statusCode: 409 },
    });
    expect(defOf("看板").config.tiles[0].uuid).toBe("t9");
    expect(lib.has("看板")).toBe(true);
  });

  it("保存图表、看板布局与说明、复制和内嵌图表均保留拥有者的翻译", async () => {
    const translations = {
      en: { name: "Valuation", description: "Published labels" },
      "zh-CN": { name: "估值" },
    };
    const body = { name: "估值图", ...chartBody(["asset_view_asset_name"]), spaceUuid: "root" };
    const chart = await api<SavedChart>("POST", "/projects/s1/saved", body);
    lib.edit("估值图", (d) => Object.assign(d, { localizations: translations }));
    install();
    await api("POST", `/saved/${chart.uuid}/version`, {
      ...body,
      metricQuery: { ...METRIC_QUERY, limit: 9 },
    });
    expect(lib.get("估值图")!.definition).toMatchObject({ localizations: translations });
    const dash = await dashboard("估值看板", [], { spaceUuid: "root" });
    lib.edit("估值看板", (d) => Object.assign(d, { localizations: translations }));
    install();
    await api("PATCH", `/dashboards/${dash.uuid}`, { tiles: [markdown("t1", "新图块")], tabs: [] });
    expect(lib.get("估值看板")!.definition).toMatchObject({
      localizations: translations,
      config: { tiles: [{ uuid: "t1" }] },
    });
    const duplicate = await api<Dash>(
      "POST",
      `/projects/s1/dashboards?duplicateFrom=${dash.uuid}`,
      {
        dashboardName: "副本",
      },
    );

    expect(lib.get("副本")!.definition).toMatchObject({
      localizations: { en: { description: "Published labels" } },
    });
    expect(lib.get("副本")!.definition).not.toMatchObject({
      localizations: { en: { name: expect.anything() } },
    });
    expect(duplicate.name).toBe("副本");

    await api("PATCH", `/dashboards/${dash.uuid}`, { description: "新说明" });
    expect(lib.get("估值看板")!.definition).toMatchObject({
      localizations: { en: { name: "Valuation" }, "zh-CN": { name: "估值" } },
      config: { description: "新说明" },
    });
    expect(lib.get("估值看板")!.definition).not.toMatchObject({
      localizations: { en: { description: expect.anything() } },
    });
    const embedded = await api<SavedChart>("POST", "/projects/s1/saved", {
      ...body,
      dashboardUuid: dash.uuid,
    });
    const key = embedded.uuid.split("~")[1];
    lib.edit("估值看板", (d) =>
      Object.assign(d.config.charts[key], { localizations: translations }),
    );
    install();
    await api("POST", `/saved/${embedded.uuid}/version`, {
      ...body,
      metricQuery: { ...METRIC_QUERY, limit: 11 },
    });
    expect(defOf("估值看板").config.charts[key]).toMatchObject({ localizations: translations });
    await api("PATCH", `/saved/${embedded.uuid}`, { description: "嵌入说明" });
    expect(defOf("估值看板").config.charts[key]).toMatchObject({ localizations: translations });
  });

  it("看板说明的译文：英文界面显示译文，原样带回存原文，真改了显示新说明", async () => {
    const dash = await dashboard("说明看板", [], { spaceUuid: "root", description: "原说明" });
    lib.edit("说明看板", (d) =>
      Object.assign(d, { localizations: { en: { description: "Original" } } }),
    );
    install();
    setRuntimeLocale("en");
    try {
      const shown = await api<{ description?: string }>(
        "GET",
        `/projects/s1/dashboards/${dash.uuid}`,
      );
      expect(shown.description).toBe("Original");
      await api("PATCH", `/dashboards/${dash.uuid}`, { description: "Original" });
      expect(defOf("说明看板")).toMatchObject({
        config: { description: "原说明" },
        localizations: { en: { description: "Original" } },
      });
      await api("PATCH", `/dashboards/${dash.uuid}`, { description: "Changed" });
      expect(defOf("说明看板")).toMatchObject({ config: { description: "Changed" } });
      const changed = await api<{ description?: string }>(
        "GET",
        `/projects/s1/dashboards/${dash.uuid}`,
      );
      expect(changed.description).toBe("Changed");
    } finally {
      setRuntimeLocale("zh-CN");
    }
  });

  it("表格字号：独立与看板内嵌图表保存、重开后都保留", async () => {
    const dash = await dashboard("字号看板", [], { spaceUuid: "root" });
    for (const dashboardUuid of [undefined, dash.uuid]) {
      const body = {
        ...chartBody(["asset_view_asset_name"]),
        chartConfig: { type: "table", config: { fontSize: 10 } },
      };
      const chart = await api<SavedChart>("POST", "/projects/s1/saved", {
        name: "紧凑表格",
        ...body,
        ...(dashboardUuid ? { dashboardUuid } : {}),
      });
      expect(await api<SavedChart>("GET", `/projects/s1/saved/${chart.uuid}`)).toMatchObject({
        chartConfig: { type: "table", config: { fontSize: 10 } },
      });
      await api("POST", `/saved/${chart.uuid}/version`, {
        ...body,
        chartConfig: { type: "table", config: { fontSize: 20 } },
      });
      install();
      expect(await api<SavedChart>("GET", `/projects/s1/saved/${chart.uuid}`)).toMatchObject({
        chartConfig: { type: "table", config: { fontSize: 20 } },
      });
    }
  });

  it("内嵌图表：保存到看板 → 不单独成资源、存在看板文档里；打开 / 改 / 查询 / 删除都按看板文档", async () => {
    const dash = await dashboard("看板", [], { spaceUuid: "root" });
    const chart = await api<SavedChart>("POST", "/projects/s1/saved", {
      name: "内嵌图",
      ...chartBody(["asset_view_asset_name"]),
      dashboardUuid: dash.uuid,
    });
    expect(chart).toMatchObject({
      name: "内嵌图",
      dashboardUuid: dash.uuid,
      dashboardName: "看板",
    });
    expect(chart.uuid.startsWith(`${dash.uuid}~`)).toBe(true);
    const key = chart.uuid.slice(dash.uuid.length + 1);

    expect(lib.codes()).toEqual(["看板"]);
    expect(Object.keys(defOf("看板").config.charts)).toEqual([key]);


    const withTile = await api<{ tiles: { properties: { savedChartUuid: string } }[] }>(
      "PATCH",
      `/projects/s1/dashboards/${dash.uuid}`,
      { tiles: [chartTile("t1", chart.uuid)], filters: EMPTY_FILTERS, tabs: [] },
    );
    expect(withTile.tiles[0].properties.savedChartUuid).toBe(chart.uuid);
    expect(defOf("看板").config.tiles[0].properties.savedChartUuid).toBe(`~${key}`);

    expect(await api<SavedChart>("GET", `/projects/s1/saved/${chart.uuid}`)).toMatchObject({
      uuid: chart.uuid,
      tableName: "valuation__asset_view",
      dashboardUuid: dash.uuid,
    });

    await api("POST", `/saved/${chart.uuid}/version`, chartBody([]));
    expect(defOf("看板").config.charts[key].config.metricQuery.dimensions).toEqual([]);
    await api("POST", "/projects/s1/query/chart", { chartUuid: chart.uuid });
    const q = await settle(
      async () => lib.queries,
      (x) => x.length > 0,
    );
    expect(q[0].dimensions).toEqual([]);


    await api("DELETE", `/projects/s1/saved/${chart.uuid}`);
    expect(defOf("看板").config).toMatchObject({ charts: {}, tiles: [] });
  });

  it("同时打开多个图块只读一次看板文档（1c 终审 I5）", async () => {
    const dash = await dashboard("看板");
    const make = (name: string) =>
      api<SavedChart>("POST", "/projects/s1/saved", {
        name,
        ...chartBody(["asset_view_asset_name"]),
        dashboardUuid: dash.uuid,
      });
    const [a, b] = [await make("甲"), await make("乙")];

    install();
    await Promise.all([
      api("GET", `/saved/${a.uuid}`),
      api("GET", `/saved/${b.uuid}`),
      api("POST", "/dashboards/availableFilters", [
        { tileUuid: "ta", savedChartUuid: a.uuid },
        { tileUuid: "tb", savedChartUuid: b.uuid },
      ]),
      api("POST", "/projects/s1/query/dashboard-chart", {
        tileUuid: "ta",
        chartUuid: a.uuid,
        dashboardUuid: dash.uuid,
        dashboardFilters: EMPTY_FILTERS,
        dashboardSorts: [],
      }),
    ]);
    const reads = calls.filter(
      (c) =>
        c.method === "GET" &&
        c.path === `/spaces/s1/code/changes/c1/resources/dashboard/${encodeURIComponent("看板")}`,
    );
    expect(reads).toHaveLength(1);
  });

  it("含某张图表的看板只列引用了它的；删图表时从这些看板里移除它的图块（上游删除弹窗这样承诺，1c 终审 I1）", async () => {
    const standalone = async (name: string) =>
      (
        await api<SavedChart>("POST", "/projects/s1/saved", {
          name,
          ...chartBody(["asset_view_asset_name"]),
          spaceUuid: "root",
        })
      ).uuid;
    const [a, b] = [await standalone("甲"), await standalone("乙")];
    const board = (name: string, chart: string) =>
      dashboard(name, [chartTile("t1", chart), markdown("t2", "说明")]);
    const [withA, withB] = [await board("用甲", a), await board("用乙", b)];
    const hit = await api<{ uuid: string }[]>(
      "GET",
      `/projects/s1/dashboards?chartUuid=${a}&includePrivate=false`,
    );
    expect(hit.map((d) => d.uuid)).toEqual([withA.uuid]);
    await api("DELETE", `/projects/s1/saved/${a}`);
    const tiles = (code: string) => defOf(code).config.tiles.map((t) => t.uuid);
    expect(tiles("用甲")).toEqual(["t2"]);
    expect(tiles("用乙")).toEqual(["t1", "t2"]);
    expect(lib.has("甲")).toBe(false);
    expect(lib.has("乙")).toBe(true);
    expect(
      calls.some((c) => c.method === "PUT" && c.path.includes(encodeURIComponent("用甲"))),
    ).toBe(true);
    expect(withB.uuid).toBe(await idOf("dashboard", "用乙"));
  });

  it("图块菜单「复制图表」：内嵌图表复制成同一看板里的新图表，独立图表复制成新的图表资源（1c 终审 I2）", async () => {
    const dash = await dashboard("看板");
    const embedded = await api<SavedChart>("POST", "/projects/s1/saved", {
      name: "甲",
      ...chartBody(["asset_view_asset_name"]),
      dashboardUuid: dash.uuid,
    });
    const copy = await api<SavedChart>(
      "POST",
      `/projects/s1/saved?duplicateFrom=${encodeURIComponent(embedded.uuid)}`,
      { chartName: "Copy of 甲", chartDesc: "" },
    );
    expect(copy.uuid.startsWith(`${dash.uuid}~`)).toBe(true);
    expect(copy.uuid).not.toBe(embedded.uuid);
    expect(copy).toMatchObject({ name: "Copy of 甲", dashboardUuid: dash.uuid });
    expect(copy.metricQuery.dimensions).toEqual(["asset_view_asset_name"]);

    const standalone = await api<SavedChart>("POST", "/projects/s1/saved", {
      name: "乙",
      ...chartBody([]),
      spaceUuid: "root",
    });
    const copied = await api<SavedChart>(
      "POST",
      `/projects/s1/saved?duplicateFrom=${standalone.uuid}`,
      { chartName: "Copy of 乙", chartDesc: "" },
    );
    expect(copied.uuid).toBe(await idOf("chart", "Copy_of_乙"));
    expect(lib.get("Copy_of_乙")).toMatchObject({ kind: "chart", name: "Copy of 乙" });
  });

  it("复制看板：内嵌图表随文档深拷贝、与原看板互不影响，独立图表保持引用（Review Focus 3）", async () => {
    const standalone = (
      await api<SavedChart>("POST", "/projects/s1/saved", {
        name: "独立",
        ...chartBody([]),
        spaceUuid: "root",
      })
    ).uuid;
    const dash = await dashboard("原看板");
    const inner = await api<SavedChart>("POST", "/projects/s1/saved", {
      name: "内嵌",
      ...chartBody(["asset_view_asset_name"]),
      dashboardUuid: dash.uuid,
    });
    await api("PATCH", `/projects/s1/dashboards/${dash.uuid}`, {
      tiles: [chartTile("t1", inner.uuid), chartTile("t2", standalone)],
      filters: EMPTY_FILTERS,
      tabs: [],
    });
    const copy = await api<{ uuid: string; tiles: { properties: { savedChartUuid: string } }[] }>(
      "POST",
      `/projects/s1/dashboards?duplicateFrom=${dash.uuid}`,
      { dashboardName: "副本", dashboardDesc: "" },
    );
    const key = inner.uuid.split("~")[1];
    expect(copy.tiles.map((t) => t.properties.savedChartUuid)).toEqual([
      `${copy.uuid}~${key}`,
      standalone,
    ]);

    await api("POST", `/saved/${inner.uuid}/version`, chartBody([]));
    const dims = async (id: string) =>
      (await api<SavedChart>("GET", `/saved/${id}`)).metricQuery.dimensions;
    expect(await dims(inner.uuid)).toEqual([]);
    expect(await dims(`${copy.uuid}~${key}`)).toEqual(["asset_view_asset_name"]);
  });

  it("保存看板时，没有图块再引用的内嵌图表一并删掉（上游同：看板图表随图块删除）", async () => {
    const dash = await dashboard("看板");
    const a = await api<SavedChart>("POST", "/projects/s1/saved", {
      name: "甲",
      ...chartBody([]),
      dashboardUuid: dash.uuid,
    });
    const b = await api<SavedChart>("POST", "/projects/s1/saved", {
      name: "乙",
      ...chartBody([]),
      dashboardUuid: dash.uuid,
    });
    await api("PATCH", `/projects/s1/dashboards/${dash.uuid}`, {
      tiles: [chartTile("t1", a.uuid)],
      filters: EMPTY_FILTERS,
      tabs: [],
    });
    expect(Object.keys(defOf("看板").config.charts)).toEqual([a.uuid.split("~")[1]]);
    await expect(api("GET", `/saved/${b.uuid}`)).rejects.toMatchObject({
      error: { name: "NotFoundError" },
    });
  });

  it("历史是各次部署的版本，只读：回滚明确拒绝，没有部署过就没有历史", async () => {
    const dash = await dashboard("看板");
    expect(await api("GET", `/dashboards/${dash.uuid}/history`)).toEqual({ history: [] });
    lib.deploy(dash.uuid, "dashboard", "看板", lib.get("看板")!.definition, 2);
    const history = await api<{ history: { versionUuid: string }[] }>(
      "GET",
      `/dashboards/${dash.uuid}/history`,
    );
    expect(history.history.map((h) => h.versionUuid)).toEqual(["2", "1"]);
    const v1 = await api<{ dashboard: Dash }>("GET", `/dashboards/${dash.uuid}/version/1`);
    expect(v1.dashboard.uuid).toBe(dash.uuid);
    const before = calls.filter((c) => c.method !== "GET").length;
    await expect(api("POST", `/dashboards/${dash.uuid}/rollback/1`, {})).rejects.toMatchObject({
      error: { name: "NotSupportedError" },
    });
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(before);
  });

  it("没有编辑权限：保存、删除直接给明确的错误，不发写请求", async () => {
    lib.state.level = "view";
    await expect(dashboard("看板")).rejects.toMatchObject({ error: { name: "ForbiddenError" } });
    expect(lib.created).toEqual([]);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});

describe("看板图块取数与筛选（1c）", () => {
  let lib: Repo;
  beforeEach(() => {
    lib = memoryRepo([MODEL, OTHER_MODEL]);
    uninstall = installHandlers(fakeBackend(lib.routes).backend, inRepo(lib));
  });
  const EMPTY = EMPTY_FILTERS;
  const chart = async (explore: string) =>
    (
      await api<SavedChart>("POST", "/projects/s1/saved", {
        name: explore,
        tableName: explore,
        metricQuery: { ...METRIC_QUERY, exploreName: explore },
        chartConfig: { type: "table" },
        tableConfig: { columnOrder: [] },
        spaceUuid: "root",
      })
    ).uuid;
  const tile = (uuid: string, savedChartUuid: string) => ({
    uuid,
    type: "saved_chart",
    x: 0,
    y: 0,
    w: 6,
    h: 3,
    tabUuid: null,
    properties: { savedChartUuid, belongsToDashboard: false },
  });
  const rule = (tileTargets?: Record<string, unknown>) => ({
    id: "f1",
    label: undefined,
    target: { fieldId: "asset_view_asset_name", tableName: "asset_view" },
    operator: "equals",
    values: ["债券A"],
    ...(tileTargets ? { tileTargets } : {}),
  });

  const run = async (tileUuid: string, chartUuid: string, body: Record<string, unknown> = {}) => {
    const before = lib.queries.length;
    await api("POST", "/projects/s1/query/dashboard-chart", {
      tileUuid,
      chartUuid,
      dashboardUuid: "d",
      dashboardFilters: EMPTY,
      dashboardSorts: [],
      ...body,
    });
    return (
      await settle(
        async () => lib.queries,
        (q) => q.length > before,
      )
    ).at(-1)!;
  };
  const filtered = (q: { filters: unknown[] }) => JSON.stringify(q.filters).includes("债券A");

  it("显式映射优先：映射到的字段生效、false 不生效、映射字段不在图块视图里明确报错", async () => {
    const a = await chart("valuation__asset_view");
    const c = await chart("other__asset_view");
    const filters = (tileTargets: Record<string, unknown>) => ({
      dashboardFilters: { ...EMPTY, dimensions: [rule(tileTargets)] },
    });

    expect(filtered(await run("tc", c, filters({ tc: rule().target })))).toBe(true);
    expect(filtered(await run("ta", a, filters({ ta: false })))).toBe(false);
    await expect(
      api("POST", "/projects/s1/query/dashboard-chart", {
        tileUuid: "ta",
        chartUuid: a,
        dashboardUuid: "d",
        dashboardSorts: [],
        ...filters({ ta: { fieldId: "asset_view_nope", tableName: "asset_view" } }),
      }),
    ).rejects.toMatchObject({ error: { message: expect.stringContaining("asset_view_nope") } });
  });

  it("无映射：保存看板时按筛选来源定下来——同模型同视图生效，异模型同名视图不生效", async () => {
    const a = await chart("valuation__asset_view");
    const b = await chart("valuation__asset_view");
    const c = await chart("other__asset_view");
    const dash = await api<{ uuid: string }>("POST", "/projects/s1/dashboards", {
      name: "看板",
      tiles: [],
      tabs: [],
    });

    const saved = await api<{
      filters: { dimensions: { tileTargets: Record<string, unknown> }[] };
    }>("PATCH", `/projects/s1/dashboards/${dash.uuid}`, {
      tiles: [tile("ta", a), tile("tb", b), tile("tc", c)],
      filters: { ...EMPTY, dimensions: [rule({ ta: rule().target })] },
      tabs: [],
    });
    const targets = saved.filters.dimensions[0].tileTargets;
    expect(targets).toEqual({ ta: rule().target, tb: rule().target, tc: false });
    const persisted = { dashboardFilters: saved.filters };
    expect(filtered(await run("tb", b, persisted))).toBe(true);
    expect(filtered(await run("tc", c, persisted))).toBe(false);

    const unsaved = { dashboardFilters: { ...EMPTY, dimensions: [rule({ ta: rule().target })] } };
    expect(filtered(await run("tc", c, unsaved))).toBe(false);
  });

  it("看板排序替换图表排序；limit：null 取到上限、超上限钳到上限，/query/chart 同", async () => {
    const a = await chart("valuation__asset_view");
    const sorted = await run("ta", a, {
      dashboardSorts: [{ fieldId: "asset_view_book_value", descending: true }],
    });
    expect(sorted.order).toEqual([["asset_view.book_value", "desc"]]);
    expect((await run("ta", a, { limit: null })).limit).toBe(100_000);
    expect((await run("ta", a, { limit: 5_000_000 })).limit).toBe(100_000);
    expect((await run("ta", a)).limit).toBe(500);
    const before = lib.queries.length;
    await api("POST", "/projects/s1/query/chart", { chartUuid: a, limit: null });
    expect(
      (
        await settle(
          async () => lib.queries,
          (q) => q.length > before,
        )
      ).at(-1)!.limit,
    ).toBe(100_000);
  });

  it("导出只在撞上 10 万行上限、Cube 那边还有时标截断；图表自己的行数上限不算（1c 终审 M1）", async () => {
    const a = await chart("valuation__asset_view");
    const exported = async (limit: number | null) => {
      const { queryUuid } = await api<{ queryUuid: string }>(
        "POST",
        "/projects/s1/query/dashboard-chart",
        {
          tileUuid: "ta",
          chartUuid: a,
          dashboardUuid: "d",
          dashboardFilters: EMPTY,
          dashboardSorts: [],
          limit,
        },
      );
      for (let i = 0; i < 400; i++) {
        const r = await api<{ status: string }>(
          "GET",
          `/projects/s1/query/${queryUuid}?page=1&pageSize=10`,
        );
        if (r.status === "ready") break;
        await new Promise((ok) => setTimeout(ok, 25));
      }
      const { jobId } = await api<{ jobId: string }>(
        "POST",
        `/projects/s1/query/${queryUuid}/schedule-download`,
        { type: "csv", onlyRaw: true },
      );
      return (
        await api<{ details: { truncated: boolean } }>("GET", `/schedulers/job/${jobId}/status`)
      ).details.truncated;
    };

    expect(await exported(2)).toBe(false);
    lib.state.big = true;
    expect(await exported(null)).toBe(true);
  }, 30_000);

  it("看板添加图表的选单（GET /content 只列图表）：整个空间、按名称搜、分页", async () => {
    await chart("valuation__asset_view");
    await api("POST", "/projects/s1/saved", {
      name: "第二张图",
      tableName: "valuation__asset_view",
      metricQuery: METRIC_QUERY,
      chartConfig: { type: "table" },
      tableConfig: { columnOrder: [] },
      spaceUuid: "root",
    });
    const page = await api<{
      data: { name: string; contentType: string; space: { uuid: string } }[];
      pagination: { totalResults: number; totalPageCount: number };
    }>("GET", "/content?projectUuids=s1&contentTypes=chart&pageSize=1&page=2&search=");
    expect(page.pagination).toMatchObject({ totalResults: 2, totalPageCount: 2 });
    expect(page.data).toHaveLength(1);
    const found = await api<{ data: { name: string; space: { uuid: string } }[] }>(
      "GET",
      "/content?projectUuids=s1&contentTypes=chart&pageSize=25&page=1&search=第二",
    );
    expect(found.data).toMatchObject([{ name: "第二张图", space: { uuid: "root" } }]);
    await expect(
      api("GET", "/content?projectUuids=s1&contentTypes=dashboard&pageSize=25&page=1"),
    ).rejects.toMatchObject({ error: { name: "NotSupportedError" } });
  });

  it("可用筛选：按 Explore 列，不按同名合并；同名冲突时表名带上模型名，下标对应各图块", async () => {
    const a = await chart("valuation__asset_view");
    const b = await chart("valuation__asset_view");
    const c = await chart("other__asset_view");
    const out = await api<{
      allFilterableFields: { name: string; table: string; tableLabel: string }[];
      savedQueryFilters: Record<string, number[]>;
      allFilterableMetrics: unknown[];
      savedQueryMetricFilters: Record<string, number[]>;
    }>("POST", "/dashboards/availableFilters", [
      { tileUuid: "ta", savedChartUuid: a },
      { tileUuid: "tb", savedChartUuid: b },
      { tileUuid: "tc", savedChartUuid: c },
    ]);
    const { savedQueryFilters: idx, allFilterableFields: fields } = out;
    expect(idx.ta).toEqual(idx.tb);
    expect(idx.tc.some((i) => idx.ta.includes(i))).toBe(false);
    const name = (i: number) => fields[i].name;
    expect(idx.ta.map(name)).toContain("asset_name");
    expect(idx.tc.map(name)).toContain("asset_name");
    expect(fields[idx.tc[0]].tableLabel).toContain("测试模型");
    expect(fields[idx.ta[0]].tableLabel).toContain("估值模型");
    expect(out.savedQueryMetricFilters.ta.length).toBeGreaterThan(0);
  });
});

describe("问 AI：记下每张图实际执行的查询（二期 2a 计划 2）", () => {
  let lib: Repo;
  beforeEach(() => {
    resetAskAi();
    lib = memoryRepo([MODEL, OTHER_MODEL]);
    uninstall = installHandlers(fakeBackend(lib.routes).backend, inRepo(lib));
  });
  afterEach(resetAskAi);
  const EMPTY = EMPTY_FILTERS;
  const made = async (name: string) =>
    (
      await api<SavedChart>("POST", "/projects/s1/saved", {
        name,
        tableName: "valuation__asset_view",
        metricQuery: METRIC_QUERY,
        chartConfig: { type: "table" },
        tableConfig: { columnOrder: [] },
        spaceUuid: "root",
      })
    ).uuid;
  const sent = async (before: number) =>
    (
      await settle(
        async () => lib.queries,
        (q) => q.length > before,
      )
    ).at(-1)!;
  const filterOn = {
    id: "f1",
    label: undefined,
    target: { fieldId: "asset_view_asset_name", tableName: "asset_view" },
    operator: "equals",
    values: ["债券A"],

    tileTargets: { t1: { fieldId: "asset_view_asset_name", tableName: "asset_view" } },
  };

  it("看板图块：记的是叠加了看板筛选之后真正发给后端的那份，不是保存的默认查询", async () => {
    const chartUuid = await made("资产总览");
    const before = lib.queries.length;
    await api("POST", "/projects/s1/query/dashboard-chart", {
      tileUuid: "t1",
      chartUuid,
      dashboardUuid: "d",
      dashboardFilters: { ...EMPTY, dimensions: [filterOn] },
      dashboardSorts: [],
    });
    const backendQuery = await sent(before);
    const recorded = lastChartQuery(chartUuid, "d");
    expect(JSON.stringify(recorded?.query.filters)).toContain("债券A");
    expect(recorded?.query).toEqual(backendQuery);
    expect(recorded?.model_id).toBe("valuation");
    expect(dashboardQueries("d")).toEqual([{ chartUuid, label: "资产总览", query: recorded }]);
  });

  it("再改一次看板筛选重新问：取到的是最近一次", async () => {
    const chartUuid = await made("资产总览");
    const run = async (values: string[]) => {
      const before = lib.queries.length;
      await api("POST", "/projects/s1/query/dashboard-chart", {
        tileUuid: "t1",
        chartUuid,
        dashboardUuid: "d",
        dashboardFilters: { ...EMPTY, dimensions: [{ ...filterOn, values }] },
        dashboardSorts: [],
      });
      await sent(before);
    };
    await run(["债券A"]);
    await run(["债券B"]);
    const filters = JSON.stringify(lastChartQuery(chartUuid, "d")?.query.filters);
    expect(filters).toContain("债券B");
    expect(filters).not.toContain("债券A");
    expect(dashboardQueries("d")).toHaveLength(1);
  });

  it("图表页：不带看板记在图表自己名下；看板键查不到时退回它", async () => {
    const chartUuid = await made("资产总览");
    const before = lib.queries.length;
    await api("POST", "/projects/s1/query/chart", { chartUuid });
    const backendQuery = await sent(before);
    expect(lastChartQuery(chartUuid)?.query).toEqual(backendQuery);
    expect(lastChartQuery(chartUuid, "never-opened")?.query).toEqual(backendQuery);
    expect(dashboardQueries("d")).toEqual([]);
  });

  it("读看板时记下它的名字（上游的“问 AI”按钮只给编号，看板标签靠它）", async () => {
    const dash = await api<{ uuid: string }>("POST", "/projects/s1/dashboards", {
      name: "售后看板",
      tiles: [],
      tabs: [],
    });
    resetAskAi();
    expect(dashboardNameOf(dash.uuid)).toBeUndefined();
    await api("GET", `/dashboards/${dash.uuid}`);
    expect(dashboardNameOf(dash.uuid)).toBe("售后看板");
  });

  it("探索页：正在拼的查询记成探索查询，换了模型 / 视图就取不到", async () => {
    const before = lib.queries.length;
    await api("POST", "/projects/s1/query/metric-query", { query: METRIC_QUERY });
    const backendQuery = await sent(before);
    expect(exploreQueryFor("valuation", "asset_view")?.query).toEqual(backendQuery);
    expect(exploreQueryFor("valuation", "other_view")).toBeUndefined();
    expect(exploreQueryFor("other", "asset_view")).toBeUndefined();
  });
});

describe("查询性能：记下每张图最近一次取数的分段（查询性能分析 阶段一）", () => {
  let lib: Repo;
  let delivered: string[];

  let sentHeaders: Record<string, string>[];
  beforeEach(() => {
    resetAskAi();
    resetPerf();
    vi.mocked(reportClientTiming).mockClear();
    lib = memoryRepo([MODEL]);
    delivered = [];
    sentHeaders = [];
    const base = fakeBackend(lib.routes).backend;

    const backend: Backend = {
      ...base,
      send: async <T>(
        method: "POST" | "PUT" | "PATCH" | "DELETE",
        path: string,
        body?: unknown,
        onMeta?: (meta: ResponseMeta) => void,
        headers?: Record<string, string>,
      ) => {
        const result = await base.send<T>(method, path, body);
        if (path === "/query") {
          sentHeaders.push(headers ?? {});
          const n = delivered.push(`r${delivered.length + 1}`);
          onMeta?.({
            requestId: `r${n}`,
            perfRecorded: true,
            serverTiming: { resolve: 2, cube_load: 40, total: 50 },
            bytes: 1234,
            startedAt: 1000,
            finishedAt: 1080,
          });
        }
        return result;
      },
    };
    uninstall = installHandlers(backend, inRepo(lib));
  });
  afterEach(() => {
    resetAskAi();
    resetPerf();
  });
  const made = async (name: string) =>
    (
      await api<SavedChart>("POST", "/projects/s1/saved", {
        name,
        tableName: "valuation__asset_view",
        metricQuery: METRIC_QUERY,
        chartConfig: { type: "table" },
        tableConfig: { columnOrder: [] },
        spaceUuid: "root",
      })
    ).uuid;
  const ready = async (queryUuid: string) =>
    settle(
      () => api<{ status: string }>("GET", `/projects/s1/query/${queryUuid}`),
      (p) => p.status === QueryHistoryStatus.READY,
    );

  it("看板图块：结果交给上游之后才有记录，带分段、行数和渲染耗时，名字取图表名", async () => {
    const chartUuid = await made("资产总览");
    const { queryUuid } = await api<{ queryUuid: string }>(
      "POST",
      "/projects/s1/query/dashboard-chart",
      {
        tileUuid: "t1",
        chartUuid,
        dashboardUuid: "d",
        dashboardFilters: { dimensions: [], metrics: [], tableCalculations: [] },
        dashboardSorts: [],
      },
    );
    await ready(queryUuid);
    const timing = lastQueryTiming(chartUuid, "d");
    expect(timing).toMatchObject({
      networkMs: 30,
      serverMs: { resolve: 2, cube_load: 40, total: 50 },
      requestIds: ["r1"],
      bytes: 1234,
      rows: 3,
    });
    expect(timing?.prepareMs).toBeGreaterThanOrEqual(0);
    expect(timing?.renderMs).toBeGreaterThanOrEqual(0);
    expect(dashboardTimings("d").map((t) => [t.chartUuid, t.label])).toEqual([
      [chartUuid, "资产总览"],
    ]);
  });

  it("图表页记在图表名下、探索页记探索那份，互不串", async () => {
    const chartUuid = await made("资产总览");
    const chart = await api<{ queryUuid: string }>("POST", "/projects/s1/query/chart", {
      chartUuid,
    });
    await ready(chart.queryUuid);
    expect(lastQueryTiming(chartUuid)?.requestIds).toEqual(["r1"]);
    expect(dashboardTimings("d")).toEqual([]);

    expect(lastExploreTiming()).toBeUndefined();
    const explore = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    await ready(explore.queryUuid);
    await api("GET", `/projects/s1/query/${explore.queryUuid}?page=1&pageSize=1`);
    expect(lastExploreTiming()).toMatchObject({ requestIds: ["r2"], rows: 3 });
    expect(lastQueryTiming(chartUuid)?.requestIds).toEqual(["r1"]);
  });

  it("取数带来源与归属头：图表页 chart、看板图块 dashboard（报表是看板、图块是图表）、探索页 explore", async () => {
    const chartUuid = await made("资产总览");
    const chart = await api<{ queryUuid: string }>("POST", "/projects/s1/query/chart", {
      chartUuid,
    });
    await ready(chart.queryUuid);
    const tile = await api<{ queryUuid: string }>("POST", "/projects/s1/query/dashboard-chart", {
      tileUuid: "t1",
      chartUuid,
      dashboardUuid: "d",
      dashboardFilters: { dimensions: [], metrics: [], tableCalculations: [] },
      dashboardSorts: [],
    });
    await ready(tile.queryUuid);
    const explore = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    await ready(explore.queryUuid);
    expect(sentHeaders).toEqual([
      { "X-Shuzi-Query-Source": "chart", "X-Shuzi-Report": chartUuid },
      {
        "X-Shuzi-Query-Source": "dashboard",
        "X-Shuzi-Report": "d",
        "X-Shuzi-Tile": chartUuid,
      },
      { "X-Shuzi-Query-Source": "explore" },
    ]);
  });

  it("被监控记下的取数：结果交给上游时补报一次（带渲染耗时），再轮询不重复报", async () => {
    const chartUuid = await made("资产总览");
    const { queryUuid } = await api<{ queryUuid: string }>("POST", "/projects/s1/query/chart", {
      chartUuid,
    });
    expect(reportClientTiming).not.toHaveBeenCalled();
    await ready(queryUuid);
    await api("GET", `/projects/s1/query/${queryUuid}?page=1&pageSize=1`);
    expect(reportClientTiming).toHaveBeenCalledTimes(1);
    expect(reportClientTiming).toHaveBeenCalledWith(
      expect.objectContaining({
        recordedPages: [{ requestId: "r1", networkMs: 30 }],
        renderMs: expect.any(Number),
      }),
    );
  });

  it("试查询（草稿预览）的取数记在草稿那一份，线上探索页的不被它盖掉", async () => {
    uninstall();
    const preview = {
      model: MODEL,
      path: "/spaces/s1/code/changes/c1/preview",
      artifactId: "b".repeat(64),
    };
    const base = fakeBackend({
      ...lib.routes,
      "POST /spaces/s1/code/changes/c1/preview/query": () => ({
        data: CUBE_ROWS,
        annotation: {},
        release_id: "",
        snapshot_set_id: "a".repeat(64),
        next_cursor: null,
      }),
    }).backend;
    const backend: Backend = {
      ...base,
      send: async <T>(
        method: "POST" | "PUT" | "PATCH" | "DELETE",
        path: string,
        body?: unknown,
        onMeta?: (meta: ResponseMeta) => void,
      ) => {
        const result = await base.send<T>(method, path, body);
        onMeta?.({
          requestId: path.endsWith("/preview/query") ? "draft1" : "live1",
          perfRecorded: false,
          serverTiming: { total: 50 },
          bytes: 10,
          startedAt: 0,
          finishedAt: 60,
        });
        return result;
      },
    };
    uninstall = installHandlers(backend, () => ({ ...inRepo(lib)(), preview }));
    const run = async (query: typeof METRIC_QUERY) => {
      const { queryUuid } = await api<{ queryUuid: string }>(
        "POST",
        "/projects/s1/query/metric-query",
        { query },
      );
      await ready(queryUuid);
      await api("GET", `/projects/s1/query/${queryUuid}?page=1&pageSize=1`);
    };
    await run(METRIC_QUERY);
    expect(lastExploreTiming()).toMatchObject({ requestIds: ["live1"] });
    expect(lastExploreTiming(true)).toBeUndefined();
    await run({ ...METRIC_QUERY, exploreName: "draft~valuation__asset_view" });
    expect(lastExploreTiming(true)).toMatchObject({ requestIds: ["draft1"] });
    expect(lastExploreTiming()).toMatchObject({ requestIds: ["live1"] });
  });

  it("合计带着图表的来源与归属头（不记成接口调用），但不记分段、不盖掉图表那次", async () => {
    const chartUuid = await made("资产总览");
    const chart = await api<{ queryUuid: string }>("POST", "/projects/s1/query/chart", {
      chartUuid,
    });
    await ready(chart.queryUuid);
    await api("GET", `/projects/s1/query/${chart.queryUuid}?page=1&pageSize=1`);
    const total = await api<{ queryUuid: string }>(
      "POST",
      `/projects/s1/query/${chart.queryUuid}/calculate-total`,
      {},
    );
    await ready(total.queryUuid);
    await api("GET", `/projects/s1/query/${total.queryUuid}?page=1&pageSize=1`);
    expect(sentHeaders).toEqual([
      { "X-Shuzi-Query-Source": "chart", "X-Shuzi-Report": chartUuid },
      { "X-Shuzi-Query-Source": "chart", "X-Shuzi-Report": chartUuid },
    ]);
    expect(lastQueryTiming(chartUuid)?.requestIds).toEqual(["r1"]);
    expect(reportClientTiming).toHaveBeenCalledTimes(1);
  });

  it("分页取数里有一页没拿到响应元数据（共用了别人在飞的请求）：整次不记，不记一个偏小的数", async () => {
    uninstall();
    const base = fakeBackend(lib.routes).backend;
    const backend: Backend = {
      ...base,
      send: async <T>(
        method: "POST" | "PUT" | "PATCH" | "DELETE",
        path: string,
        body?: unknown,
        onMeta?: (meta: ResponseMeta) => void,
      ) => {
        if (path !== "/query") return base.send<T>(method, path, body);
        const first = !(body as { cursor?: string | null }).cursor;
        if (first)
          onMeta?.({
            requestId: "p1",
            perfRecorded: false,
            serverTiming: { total: 10 },
            bytes: 1,
            startedAt: 0,
            finishedAt: 20,
          });
        return {
          data: first ? CUBE_ROWS.slice(0, 1) : CUBE_ROWS.slice(1),
          annotation: {},
          release_id: "rel1",
          snapshot_set_id: "a".repeat(64),
          next_cursor: first ? "p2" : null,
        } as T;
      },
    };
    uninstall = installHandlers(backend, inRepo(lib));
    const { queryUuid } = await api<{ queryUuid: string }>(
      "POST",
      "/projects/s1/query/metric-query",
      { query: METRIC_QUERY },
    );
    await ready(queryUuid);
    await api("GET", `/projects/s1/query/${queryUuid}?page=1&pageSize=1`);
    expect(lastExploreTiming()).toBeUndefined();
  });

  it("没拿到响应元数据（共用了别人在飞的请求）就不记", async () => {
    uninstall();
    uninstall = installHandlers(fakeBackend(lib.routes).backend, inRepo(lib));
    const { queryUuid } = await api<{ queryUuid: string }>(
      "POST",
      "/projects/s1/query/metric-query",
      {
        query: METRIC_QUERY,
      },
    );
    await ready(queryUuid);
    expect(lastExploreTiming()).toBeUndefined();
  });
});

describe("试查询：草稿的预览产物", () => {
  const PREVIEW = {
    model: MODEL,
    path: "/spaces/s1/code/changes/c1/preview",
    artifactId: "b".repeat(64),
  };
  const DRAFT_QUERY = { ...METRIC_QUERY, exploreName: "draft~valuation__asset_view" };
  const page = () => ({
    data: CUBE_ROWS,
    annotation: {},
    release_id: "",
    snapshot_set_id: "a".repeat(64),
    next_cursor: null,
  });
  let calls: Call[];
  beforeEach(() => {
    resetAskAi();
    const fake = fakeBackend({
      "GET /semantic-models/published": () => [MODEL],
      "GET /schema\\?.*": () => ({ ...MODEL, snapshot_set_id: "a".repeat(64) }),
      "POST /query": page,
      "POST /query/sql": () => ({ sql: "SELECT 线上", params: [] }),
      "POST /spaces/s1/code/changes/c1/preview/query": page,
      "POST /spaces/s1/code/changes/c1/preview/sql": () => ({ sql: "SELECT 草稿", params: [] }),
    });
    calls = fake.calls;
    uninstall = installHandlers(fake.backend, () => ({
      space: SPACE,
      userId: "u1",
      preview: PREVIEW,
    }));
  });

  it("Explore 清单只有草稿的视图，打开不请求 /schema", async () => {
    expect(await api<{ name: string }[]>("GET", "/projects/s1/explores")).toEqual([
      expect.objectContaining({ name: "draft~valuation__asset_view" }),
    ]);
    const explore = await api<{ name: string; tables: Record<string, unknown> }>(
      "GET",
      "/projects/s1/explores/draft~valuation__asset_view",
    );
    expect(explore.name).toBe("draft~valuation__asset_view");
    expect(Object.keys(explore.tables)).toEqual(["asset_view"]);
    expect(calls).toEqual([]);
  });

  it("查询和编译 SQL 发到变更的预览接口、钉产物；同时在跑的线上视图照旧走 /query", async () => {
    const started = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: DRAFT_QUERY,
    });
    await settle(
      () => api<{ status: string }>("GET", `/projects/s1/query/${started.queryUuid}`),
      (p) => p.status === QueryHistoryStatus.READY,
    );
    const sql = await api<{ query: string }>(
      "POST",
      "/projects/s1/explores/draft~valuation__asset_view/compileQuery",
      DRAFT_QUERY,
    );
    expect(sql.query).toBe("SELECT 草稿");
    const draftCalls = calls.filter((c) => c.path.startsWith(PREVIEW.path));
    expect(draftCalls.map((c) => c.path)).toEqual([`${PREVIEW.path}/query`, `${PREVIEW.path}/sql`]);
    for (const call of draftCalls) {
      expect(call.body).toMatchObject({
        model_id: "valuation",
        view: "asset_view",
        artifact_id: PREVIEW.artifactId,
      });
      expect(call.body).not.toHaveProperty("view_as");
    }
    expect(calls.some((c) => c.path === "/query")).toBe(false);

    await api("POST", "/projects/s1/query/metric-query", { query: METRIC_QUERY });
    await settle(
      async () => calls.filter((c) => c.path === "/query").length,
      (n) => n === 1,
    );
    expect(
      (calls.find((c) => c.path === "/query")?.body as { artifact_id?: string }).artifact_id,
    ).toBeUndefined();
  });

  it("「以某人身份查看」：取数、编译 SQL、筛选值搜索都带 view_as，线上的 /query 永远不带", async () => {
    uninstall();
    const fake = fakeBackend({
      "GET /semantic-models/published": () => [MODEL],
      "GET /schema\\?.*": () => ({ ...MODEL, snapshot_set_id: "a".repeat(64) }),
      "POST /query": page,
      "POST /spaces/s1/code/changes/c1/preview/query": page,
      "POST /spaces/s1/code/changes/c1/preview/sql": () => ({ sql: "SELECT 草稿", params: [] }),
    });
    uninstall = installHandlers(fake.backend, () => ({
      space: SPACE,
      userId: "u1",
      preview: { ...PREVIEW, viewAs: "u-2" },
    }));
    const started = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: DRAFT_QUERY,
    });
    await settle(
      () => api<{ status: string }>("GET", `/projects/s1/query/${started.queryUuid}`),
      (p) => p.status === QueryHistoryStatus.READY,
    );
    await api(
      "POST",
      "/projects/s1/explores/draft~valuation__asset_view/compileQuery",
      DRAFT_QUERY,
    );
    await api("POST", "/projects/s1/field/asset_view_asset_name/search", {
      table: "asset_view",
      search: "A",
      limit: 10,
    });
    const draftCalls = fake.calls.filter((c) => c.path.startsWith(PREVIEW.path));
    expect(draftCalls.map((c) => c.path)).toEqual([
      `${PREVIEW.path}/query`,
      `${PREVIEW.path}/sql`,
      `${PREVIEW.path}/query`,
    ]);
    for (const call of draftCalls)
      expect(call.body).toMatchObject({ artifact_id: PREVIEW.artifactId, view_as: "u-2" });

    await api("POST", "/projects/s1/query/metric-query", { query: METRIC_QUERY });
    await settle(
      async () => fake.calls.filter((c) => c.path === "/query").length,
      (n) => n === 1,
    );
    expect(fake.calls.find((c) => c.path === "/query")?.body).not.toHaveProperty("view_as");
  });

  it("筛选值搜索按包含查草稿的预览，同名的线上视图也加载过时认草稿的", async () => {
    await api("GET", "/projects/s1/explores/valuation__asset_view");
    await api("GET", "/projects/s1/explores/draft~valuation__asset_view");
    const found = await api<{ results: string[] }>(
      "POST",
      "/projects/s1/field/asset_view_asset_name/search",
      { table: "asset_view", search: "A", limit: 10 },
    );
    expect(found.results).toEqual(["A", "B", "C"]);
    expect(calls.at(-1)).toMatchObject({
      path: `${PREVIEW.path}/query`,
      body: {
        artifact_id: PREVIEW.artifactId,
        query: {
          dimensions: ["asset_view.asset_name"],
          filters: [{ member: "asset_view.asset_name", operator: "contains", values: ["A"] }],
          limit: 10,
        },
      },
    });
  });

  it("另一个模型的试查询也加载过同名视图：字段搜索认眼下的产物", async () => {
    uninstall();
    const fake = fakeBackend({
      "POST /spaces/s1/code/changes/c1/preview/query": () => ({ data: [], next_cursor: null }),
      "POST /spaces/s1/code/changes/c2/preview/query": () => ({
        data: [{ "asset_view.asset_name": "乙" }],
        next_cursor: null,
      }),
    });
    const other = {
      model: { ...MODEL, id: "valuation2" },
      path: "/spaces/s1/code/changes/c2/preview",
      artifactId: "c".repeat(64),
    };
    let preview = PREVIEW;
    uninstall = installHandlers(fake.backend, () => ({ space: SPACE, userId: "u1", preview }));
    await api("GET", "/projects/s1/explores/draft~valuation__asset_view");
    preview = other;
    await api("GET", "/projects/s1/explores/draft~valuation2__asset_view");
    const found = await api<{ results: string[] }>(
      "POST",
      "/projects/s1/field/asset_view_asset_name/search",
      { table: "asset_view", search: "", limit: 10 },
    );
    expect(found.results).toEqual(["乙"]);
  });

  it("能拼查询、换图；存图表和取数页同一道权限（试查询完了应该能直接保存）", async () => {
    const ability = new Ability((await api<{ abilityRules: never }>("GET", "/user")).abilityRules);
    expect(ability.can("manage", subject("Explore", { projectUuid: "s1" }))).toBe(true);
    expect(ability.can("create", subject("SavedChart", { projectUuid: "s1" }))).toBe(true);
    uninstall();
    uninstall = installHandlers(fakeBackend({}).backend, () => ({
      space: { ...SPACE, permissions: ["reports.edit", "code.view"] },
      userId: "u1",
      preview: PREVIEW,
    }));
    const readOnly = new Ability((await api<{ abilityRules: never }>("GET", "/user")).abilityRules);

    expect(readOnly.can("manage", subject("Explore", { projectUuid: "s1" }))).toBe(true);
    expect(readOnly.can("create", subject("SavedChart", { projectUuid: "s1" }))).toBe(false);
    expect(readOnly.can("manage", subject("Dashboard", { projectUuid: "s1" }))).toBe(false);
  });

  it("草稿的查询另存：取数页的「数据流转」和助手上下文拿不到它", async () => {
    const started = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: DRAFT_QUERY,
    });
    await settle(
      () => api<{ status: string }>("GET", `/projects/s1/query/${started.queryUuid}`),
      (p) => p.status === QueryHistoryStatus.READY,
    );
    expect(exploreQueryFor("valuation", "asset_view")).toBeUndefined();
  });
});

describe("取数和报表都只用本空间的模型", () => {
  let uninstall = () => {};
  afterEach(() => uninstall());

  it("别的空间的模型不出现在探索器里；硬用它存图表被拒，本空间的照常能存", async () => {
    const other = { ...MODEL, id: "other", space_id: "s2", space_name: "乙空间" };
    const own = { ...MODEL, space_id: "s1", space_name: "甲空间" };
    const repo = memoryRepo([own, other]);
    const fake = fakeBackend(repo.routes);
    uninstall = installHandlers(fake.backend, inRepo(repo));
    const explores = await api<{ name: string; groupLabel: string }[]>(
      "GET",
      "/projects/s1/explores",
    );
    const labels = new Set(explores.map((e) => e.groupLabel));
    expect([...labels].some((l) => l.endsWith("（乙空间）"))).toBe(false);
    expect([...labels].some((l) => l.endsWith("（甲空间）"))).toBe(true);
    expect(explores.some((e) => e.name.startsWith("other__"))).toBe(false);

    const ownName = explores[0]!.name;
    const otherExplore = { name: ownName.replace(/^[^_]+(?=__)/, "other") };
    expect(otherExplore.name.startsWith("other__")).toBe(true);
    await expect(
      api("POST", "/projects/s1/saved", {
        name: "别的空间的图",
        ...chartBody(["asset_view_asset_name"]),
        tableName: otherExplore.name,
        metricQuery: {
          ...chartBody(["asset_view_asset_name"]).metricQuery,
          exploreName: otherExplore.name,
        },
        spaceUuid: "root",
      }),
    ).rejects.toMatchObject({ error: { statusCode: 403 } });
    const ownChart = await api<{ uuid: string }>("POST", "/projects/s1/saved", {
      name: "本空间的图",
      ...chartBody(["asset_view_asset_name"]),
      spaceUuid: "root",
    });
    expect(ownChart.uuid).toBeTruthy();
  });
});

describe("下钻与查看底层数据", () => {
  const abilityFor = async (permissions: string[]) => {
    uninstall();
    uninstall = installHandlers(fakeBackend({}).backend, () => ({
      space: { ...SPACE, permissions },
      userId: "u1",
    }));
    return new Ability((await api<{ abilityRules: never }>("GET", "/user")).abilityRules);
  };

  it("只读用户：能下钻（上游的 canDrillInto 改成看 view Explore），不能改、不能存图表", async () => {
    const ability = await abilityFor([]);
    expect(ability.can("view", subject("Explore", { projectUuid: "s1" }))).toBe(true);
    expect(ability.can("manage", subject("Explore", { projectUuid: "s1" }))).toBe(false);
    expect(ability.can("create", subject("SavedChart", { projectUuid: "s1" }))).toBe(false);
  });

  it("查看底层数据的菜单只给有模型导出权限的人；报表关了导出也不给", async () => {
    const can = (a: Ability) => a.can("view", subject("UnderlyingData", { projectUuid: "s1" }));
    expect(can(await abilityFor([]))).toBe(false);
    expect(can(await abilityFor(["reports.export"]))).toBe(false);
    expect(can(await abilityFor(["models.export"]))).toBe(true);
    setReportExport(false);
    try {
      expect(can(await abilityFor(["models.export"]))).toBe(false);
    } finally {
      setReportExport(null);
    }
  });

  it("按被点那张图的查询取逐行明细：经 POST /query、带 ungrouped、没有度量、封顶 5000 行", async () => {
    const fake = fakeBackend({
      "GET /semantic-models/published": () => [MODEL],
      "GET /schema\\?.*": () => ({ ...MODEL, snapshot_set_id: "a".repeat(64) }),
      "POST /query": (call) => ({
        data: (call.body as { query: { ungrouped?: boolean } }).query.ungrouped
          ? [
              {
                "asset_view.asset_name": "A",
                "asset_view.valuation_date": "2026-01-01T00:00:00.000",
                "asset_view.is_active": true,
              },
            ]
          : CUBE_ROWS,
        annotation: {},
        release_id: "rel1",
        snapshot_set_id: "a".repeat(64),
        next_cursor: null,
      }),
    });
    uninstall = installHandlers(fake.backend, () => ({ space: SPACE, userId: "u1" }));
    const source = await api<{ queryUuid: string }>("POST", "/projects/s1/query/metric-query", {
      query: METRIC_QUERY,
    });
    const filters = {
      dimensions: {
        id: "f",
        and: [
          {
            id: "c",
            target: { fieldId: "asset_view_asset_name" },
            operator: "equals",
            values: ["A"],
          },
        ],
      },
    };
    const detail = await api<{ queryUuid: string; metricQuery: { dimensions: string[] } }>(
      "POST",
      "/projects/s1/query/underlying-data",
      {
        underlyingDataSourceQueryUuid: source.queryUuid,
        underlyingDataItemId: "asset_view_book_value",
        filters,
        limit: 100_000,
      },
    );
    expect(detail.metricQuery.dimensions).toContain("asset_view_asset_name");
    const page = await settle(
      () =>
        api<{ status: string; error?: string }>("GET", `/projects/s1/query/${detail.queryUuid}`),
      (p) => p.status !== QueryHistoryStatus.PENDING,
    );
    expect(page, JSON.stringify(page)).toMatchObject({ status: QueryHistoryStatus.READY });
    const sent = fake.calls.filter((c) => c.method === "POST" && c.path === "/query");
    const last = sent[sent.length - 1].body as {
      query: { ungrouped?: boolean; measures?: string[]; limit: number; filters?: unknown[] };
    };
    expect(last.query.ungrouped).toBe(true);
    expect(last.query.measures ?? []).toEqual([]);
    expect(last.query.limit).toBeLessThanOrEqual(5000);
    expect(JSON.stringify(last.query.filters)).toContain("asset_view.asset_name");

    expect((sent[0].body as { query: { ungrouped?: boolean } }).query.ungrouped).toBeUndefined();
  });

  it("源查询不在（刷新过页面）或不是自己的：照上游报找不到，让它重查", async () => {
    uninstall = installHandlers(fakeBackend({}).backend, () => ({ space: SPACE, userId: "u1" }));
    await expect(
      api("POST", "/projects/s1/query/underlying-data", {
        underlyingDataSourceQueryUuid: "nope",
        filters: {},
      }),
    ).rejects.toMatchObject({ error: { statusCode: 404 } });
  });
});
