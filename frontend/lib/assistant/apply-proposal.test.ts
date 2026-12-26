import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../api";
import { applyProposal, undoApplied, type ProposedEdit, type UndoEntry } from "./apply-proposal";
import type { Compiled } from "./compile-source";


type Doc = { definition: unknown; files: Record<string, string>; issues: unknown[] };
const server = vi.hoisted(() => ({
  draftError: null as unknown,
  putError: null as unknown,
  issues: [] as unknown[],
  docs: new Map<string, unknown>(),
  puts: [] as {
    path: string;
    body: { definition: unknown; base: Record<string, string> };
    headers: Record<string, string>;
  }[],

  putErrorFor: {} as Record<string, unknown>,
  deleteError: null as unknown,
  deletes: [] as {
    path: string;
    body: { base: Record<string, string> };
    headers: Record<string, string>;
  }[],
  gets: [] as string[],
  posts: [] as string[],
  version: 0,
  draftNow: { id: "d1" } as { id: string } | null,
}));
const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), request: vi.fn() }));
vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: { ...actual.api, get: mocks.get, post: mocks.post, request: mocks.request },
  };
});

const SQL = "select 1 as id, 'a' as name";
const sha = (n: number) => String(n).repeat(40).slice(0, 40);
const key = (kind: string, code: string) => `${kind}/${code}`;
const doc = (definition: unknown, n = 1): Doc => ({
  definition,
  files: { "x.yaml": sha(n) },
  issues: [],
});
const dataset = () => ({
  id: "sales",
  name: "销售",
  tables: [{ id: "orders", source: { kind: "sql", sql: SQL } }],
});
const SQL_EDIT = {
  op: "replace_text",
  path: "/tables/0/source/sql",
  old: "select 1",
  new: "select 2",
} as const;
type EditItem = Extract<ProposedEdit, { ops: unknown }>;
const edit = (over: Partial<EditItem> = {}): ProposedEdit => ({
  kind: "dataset",
  code: "sales",
  base: { "x.yaml": sha(1) },
  ops: [SQL_EDIT],
  ...over,
});
const RATES = { name: "汇率", tables: [{ id: "rates", source: { kind: "sql", sql: "select 1" } }] };
type CreateItem = Extract<ProposedEdit, { create: unknown }>;
const creation = (over: Partial<CreateItem> = {}): ProposedEdit => ({
  kind: "dataset",
  code: "demo_rates",
  create: RATES,
  ...over,
});
const conflict = () => new ApiError("EDIT_CONFLICT", "资源已被其他人修改", 409, null);
const run = (edits: ProposedEdit[]) =>
  applyProposal({ spaceId: "sp", sessionId: "11111111-1111-4111-8111-111111111111", edits });

beforeEach(() => {
  server.draftError = null;
  server.putError = null;
  server.issues = [];
  server.docs = new Map([
    [key("dataset", "sales"), doc(dataset())],
    [key("model", "finance"), doc({ id: "finance", name: "财务" })],
  ]);
  server.puts = [];
  server.putErrorFor = {};
  server.deleteError = null;
  server.deletes = [];
  server.gets = [];
  server.posts = [];
  server.version = 1;
  server.draftNow = { id: "d1" };
  mocks.post.mockReset().mockImplementation(async (path: string) => {
    server.posts.push(path);
    if (server.draftError) throw server.draftError;
    return { id: "d1", status: "open", head: sha(9), updated_at: "", changed: 0 };
  });
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    server.gets.push(path);
    if (path === "/spaces/sp/code/draft") return server.draftNow;
    const match = /\/changes\/d1\/resources\/([^/]+)\/([^/]+)$/.exec(path);
    const found =
      match && (server.docs.get(key(match[1], decodeURIComponent(match[2]))) as Doc | undefined);
    if (!found) throw new ApiError("NOT_FOUND", "资源不存在", 404, null);
    return { kind: match[1], code: decodeURIComponent(match[2]), ...found };
  });
  mocks.request.mockReset().mockImplementation(
    async (
      path: string,
      options: {
        method?: string;
        body: { definition: unknown; base: Record<string, string> };
        headers: Record<string, string>;
      },
    ) => {
      const match = /\/resources\/([^/]+)\/([^/]+)$/.exec(path)!;
      const at = key(match[1], decodeURIComponent(match[2]));
      const found = server.docs.get(at) as Doc | undefined;
      if (options.method === "DELETE") {
        server.deletes.push({ path, body: options.body, headers: options.headers });
        if (server.deleteError) throw server.deleteError;
        if (!found) throw new ApiError("NOT_FOUND", "资源不存在", 404, null);
        if (JSON.stringify(options.body.base) !== JSON.stringify(found.files)) throw conflict();
        server.docs.delete(at);
        return undefined;
      }
      server.puts.push({ path, body: options.body, headers: options.headers });
      if (server.putError) throw server.putError;
      if (server.putErrorFor[at]) throw server.putErrorFor[at];

      if (JSON.stringify(options.body.base) !== JSON.stringify(found?.files ?? {})) {
        throw conflict();
      }
      server.version += 1;
      const saved: Doc = {
        definition: options.body.definition,
        files: { "x.yaml": sha(server.version) },
        issues: server.issues,
      };
      server.docs.set(at, saved);
      return { kind: match[1], code: decodeURIComponent(match[2]), ...saved };
    },
  );
});

describe("applyProposal：写进我的草稿", () => {
  it("取或建草稿 → 读现状 → 套 ops → PUT（带经助手的头，基线是刚读到的）", async () => {
    const result = await run([edit()]);
    expect(result.draftId).toBe("d1");
    expect(result.items).toEqual([
      { kind: "dataset", code: "sales", status: "applied", warnings: 0 },
    ]);
    expect(server.posts).toEqual(["/spaces/sp/code/draft"]);
    expect(server.puts).toHaveLength(1);
    const [put] = server.puts;
    expect(put.path).toBe("/spaces/sp/code/changes/d1/resources/dataset/sales");
    expect(put.headers).toEqual({
      "X-Shuzi-Via": "assistant",
      "X-Shuzi-Assistant-Session": "11111111-1111-4111-8111-111111111111",
    });
    expect(put.body.base).toEqual({ "x.yaml": sha(1) });
    expect((put.body.definition as ReturnType<typeof dataset>).tables[0].source.sql).toBe(
      "select 2 as id, 'a' as name",
    );
  });

  it("套完和现状一样（改成了本来就是的值）：already，不写", async () => {
    const result = await run([edit({ ops: [{ op: "replace", path: "/name", value: "销售" }] })]);
    expect(result.items).toEqual([{ kind: "dataset", code: "sales", status: "already" }]);
    expect(server.puts).toHaveLength(0);
  });

  it("同一个提议被再批准一次：不会在新内容上再套一遍（按下标删除尤其危险），落到 conflict", async () => {
    server.docs.set(
      key("dataset", "sales"),
      doc({ ...dataset(), tables: [{ id: "a" }, { id: "b" }] }),
    );
    const removeFirst = edit({ ops: [{ op: "remove", path: "/tables/0" }] });
    expect((await run([removeFirst])).items[0].status).toBe("applied");
    expect((await run([removeFirst])).items[0].status).toBe("conflict");
    expect(server.puts).toHaveLength(1);
    const left = (server.docs.get(key("dataset", "sales")) as Doc).definition as {
      tables: { id: string }[];
    };
    expect(left.tables.map((t) => t.id)).toEqual(["b"]);
  });

  it("基线对不上、ops 也套不上：说 conflict（该重读），不说 invalid", async () => {
    server.docs.set(key("dataset", "sales"), doc({ id: "sales", name: "销售", tables: [] }, 2));
    const result = await run([edit()]);
    expect(result.items[0].status).toBe("conflict");
  });

  it("读完之后用户改过（基线对不上）：不写，回执 conflict", async () => {
    server.docs.set(key("dataset", "sales"), doc(dataset(), 2));
    const result = await run([edit()]);
    expect(result.items[0].status).toBe("conflict");
    expect(result.items[0].message).toContain("改过");
    expect(server.puts).toHaveLength(0);
  });

  it("基线是对的、但写的瞬间别处保存了（服务器说 EDIT_CONFLICT）：也是 conflict，不弹覆盖框", async () => {
    server.putError = conflict();
    const result = await run([edit()]);
    expect(result.items[0].status).toBe("conflict");
    expect(server.puts).toHaveLength(1);
  });

  it("ops 套不上：invalid，带第几条和原因，不写", async () => {
    const result = await run([
      edit({ ops: [SQL_EDIT, { op: "remove", path: "/tables/0/ghost" }] }),
    ]);
    expect(result.items[0].status).toBe("invalid");
    expect(result.items[0].message).toContain("第 2 条");
    expect(result.items[0].message).toContain("/tables/0/ghost");
    expect(server.puts).toHaveLength(0);
  });

  it("资源不存在：failed", async () => {
    const result = await run([edit({ code: "ghost" })]);
    expect(result.items[0]).toMatchObject({ status: "failed" });
    expect(result.items[0].message).toContain("不存在");
  });

  it("服务器拒绝（没权限）：failed，带服务器的话", async () => {
    server.putError = new ApiError("FORBIDDEN", "没有编辑权限", 403, null);
    const result = await run([edit()]);
    expect(result.items[0]).toMatchObject({ status: "failed", message: "没有编辑权限" });
  });

  it("建不出草稿：全部 failed，什么都没读没写", async () => {
    server.draftError = new ApiError("FORBIDDEN", "没有编辑权限", 403, null);
    const result = await run([edit(), edit({ kind: "model", code: "finance" })]);
    expect(result.draftId).toBeNull();
    expect(result.items.map((i) => i.status)).toEqual(["failed", "failed"]);
    expect(server.gets).toHaveLength(0);
    expect(server.puts).toHaveLength(0);
  });

  it("多个资源：某一项失败，后面的 skipped，前面已写的照实报告", async () => {
    const result = await run([
      edit(),
      edit({
        kind: "model",
        code: "finance",
        base: { "x.yaml": sha(1) },
        ops: [{ op: "remove", path: "/ghost" }],
      }),
      edit({ code: "sales" }),
    ]);
    expect(result.items.map((i) => i.status)).toEqual(["applied", "invalid", "skipped"]);
    expect(server.puts).toHaveLength(1);
  });

  it("没碰到的密钥原样写回（助手看到的是遮蔽的占位，写的是刚读到的真实值）", async () => {
    server.docs.set(
      key("dataset", "sales"),
      doc({ ...dataset(), connection: { password: "real-secret-xyz" } }),
    );
    await run([edit()]);
    const written = server.puts[0].body.definition as { connection: { password: string } };
    expect(written.connection.password).toBe("real-secret-xyz");
  });

  it("服务器检查出的错误和警告交给助手（错误最多 5 条）", async () => {
    server.issues = [
      ...Array.from({ length: 7 }, (_, i) => ({
        path: `t${i}`,
        message: `坏了 ${i}`,
        severity: "error",
      })),
      { path: "w", message: "提醒", severity: "warning" },
    ];
    const result = await run([edit()]);
    expect(result.items[0].status).toBe("applied");
    expect(result.items[0].errors).toHaveLength(5);
    expect(result.items[0].errors![0]).toEqual({ path: "t0", message: "坏了 0" });
    expect(result.items[0].warnings).toBe(1);
  });

  it("只改语义模型和数据集：别的 kind 直接 failed，一个请求都不发", async () => {
    const result = await run([edit({ kind: "graphic" as ProposedEdit["kind"] })]);
    expect(result.items[0]).toMatchObject({ kind: "graphic", status: "failed" });
    expect(result.items[0].message).toContain("语义模型、数据集");
    expect(server.posts).toHaveLength(0);
    expect(server.gets).toHaveLength(0);
  });
});

describe("撤回：applyProposal 记下逆向 ops，undoApplied 套回去", () => {
  const entryOf = async (): Promise<UndoEntry> => {
    const result = await run([
      edit({ ops: [SQL_EDIT, { op: "replace", path: "/name", value: "销售（新）" }] }),
    ]);
    expect(result.items[0].status).toBe("applied");
    return result.undo["dataset/sales"];
  };
  const args = (entry: UndoEntry) => ({
    spaceId: "sp",
    sessionId: "11111111-1111-4111-8111-111111111111",
    kind: "dataset" as const,
    code: "sales",
    entry,
  });

  it("写入成功时给出逆向 ops 和写入之后的基线；失败的资源没有", async () => {
    const entry = await entryOf();
    expect(entry.files).toEqual((server.docs.get("dataset/sales") as Doc).files);
    expect("ops" in entry && entry.ops.length).toBe(2);
    server.docs.set(key("dataset", "sales"), doc(dataset(), 1));
    const bad = await run([edit({ ops: [{ op: "remove", path: "/ghost" }] })]);
    expect(bad.undo).toEqual({});
  });

  it("撤回：逆向 ops 套在现状上、带经助手的头写回，内容回到写入前", async () => {
    const before = JSON.stringify((server.docs.get("dataset/sales") as Doc).definition);
    const entry = await entryOf();
    server.puts = [];
    const item = await undoApplied(args(entry));
    expect(item).toMatchObject({ kind: "dataset", code: "sales", status: "undone" });
    expect(server.puts).toHaveLength(1);
    expect(server.puts[0].headers["X-Shuzi-Via"]).toBe("assistant");
    expect(server.puts[0].body.base).toEqual(entry.files);
    expect(JSON.stringify((server.docs.get("dataset/sales") as Doc).definition)).toBe(before);
  });

  it("写入之后资源又被改过（基线变了）：不撤，conflict，不写", async () => {
    const entry = await entryOf();
    server.puts = [];
    server.docs.set(key("dataset", "sales"), doc(dataset(), 7));
    const item = await undoApplied(args(entry));
    expect(item.status).toBe("conflict");
    expect(item.message).toContain("不能撤回");
    expect(server.puts).toHaveLength(0);
  });

  it("草稿已经不在了（放弃 / 发布过）：failed 带原因", async () => {
    const entry = await entryOf();
    server.draftNow = null;
    const item = await undoApplied(args(entry));
    expect(item.status).toBe("failed");
    expect(item.message).toContain("草稿");
  });

  it("资源不存在：failed；服务器拒绝：failed；写的瞬间被改：conflict", async () => {
    const entry = await entryOf();
    server.docs.delete(key("dataset", "sales"));
    expect((await undoApplied(args(entry))).status).toBe("failed");
    server.docs.set(key("dataset", "sales"), doc(dataset(), 1));
    const fresh = { ...entry, files: (server.docs.get("dataset/sales") as Doc).files };
    server.putError = new ApiError("FORBIDDEN", "没有编辑权限", 403, null);
    expect(await undoApplied(args(fresh))).toMatchObject({
      status: "failed",
      message: "没有编辑权限",
    });
    server.putError = conflict();
    expect((await undoApplied(args(fresh))).status).toBe("conflict");
  });
});

describe("新建：先确认这个编码还不存在，再 PUT（基线是空的）", () => {
  it("不存在 → 带经助手的头 PUT 完整定义，基线 {}；回执 applied，undo 标明是新建", async () => {
    const result = await run([creation()]);
    expect(result.items).toEqual([
      { kind: "dataset", code: "demo_rates", status: "applied", warnings: 0, created: true },
    ]);
    expect(server.puts).toHaveLength(1);
    const [put] = server.puts;
    expect(put.path).toBe("/spaces/sp/code/changes/d1/resources/dataset/demo_rates");
    expect(put.body).toEqual({ definition: RATES, base: {} });
    expect(put.headers["X-Shuzi-Via"]).toBe("assistant");
    expect(result.undo["dataset/demo_rates"]).toEqual({
      created: true,
      files: (server.docs.get("dataset/demo_rates") as Doc).files,
    });
  });

  it("这个编码已经有了：conflict，不覆盖、不 PUT（也不判 already：服务端规整过的定义不会逐字相等）", async () => {
    const result = await run([creation({ code: "sales" })]);
    expect(result.items[0]).toMatchObject({ kind: "dataset", code: "sales", status: "conflict" });
    expect(result.items[0].message).toContain("编码已经有了");
    expect(server.puts).toHaveLength(0);
    expect(result.undo).toEqual({});
  });

  it("每一种结果（含 skipped / 建不出草稿）都标明是新建，回执才能把新建和修改分开讲", async () => {
    server.putErrorFor["dataset/demo_rates"] = new ApiError("INVALID_REQUEST", "坏", 400, null);
    const result = await run([creation(), creation({ code: "second" }), edit()]);
    expect(result.items.map((i) => [i.status, i.created === true])).toEqual([
      ["failed", true],
      ["skipped", true],
      ["skipped", false],
    ]);
    server.draftError = new ApiError("FORBIDDEN", "没有编辑权限", 403, null);
    const noDraft = await run([creation(), edit()]);
    expect(noDraft.items.map((i) => i.created === true)).toEqual([true, false]);
  });

  it("同一个新建被再批准一次：第二次落到 conflict，不写第二次", async () => {
    expect((await run([creation()])).items[0].status).toBe("applied");
    expect((await run([creation()])).items[0].status).toBe("conflict");
    expect(server.puts).toHaveLength(1);
  });

  it("读现状失败（没权限等）：failed 带原因，不写", async () => {
    mocks.get.mockReset().mockImplementation(async (path: string) => {
      if (path.endsWith("/resources/dataset/demo_rates")) {
        throw new ApiError("FORBIDDEN", "没有查看权限", 403, null);
      }
      return { id: "d1" };
    });
    const result = await run([creation()]);
    expect(result.items[0]).toMatchObject({ status: "failed", message: "没有查看权限" });
    expect(server.puts).toHaveLength(0);
  });

  it("服务器拒绝（400：定义不合格 / 编码被另一个种类占用）：failed，带服务器的话；没有 undo", async () => {
    server.putError = new ApiError(
      "INVALID_REQUEST",
      "编码 demo_rates 已被另一个模型占用",
      400,
      null,
    );
    const result = await run([creation()]);
    expect(result.items[0]).toMatchObject({
      status: "failed",
      message: "编码 demo_rates 已被另一个模型占用",
    });
    expect(result.undo).toEqual({});
  });

  it("读到之后、写的瞬间别处也建了同一个编码（EDIT_CONFLICT）：conflict，只试一次", async () => {
    server.putError = conflict();
    const result = await run([creation()]);
    expect(result.items[0].status).toBe("conflict");
    expect(server.puts).toHaveLength(1);
  });

  it("服务器检查出的错误 / 警告数交给助手", async () => {
    server.issues = [
      { severity: "error", path: "/tables/0", message: "缺少 grain" },
      { severity: "warning", path: "/name", message: "名字太长" },
    ];
    const result = await run([creation()]);
    expect(result.items[0]).toMatchObject({
      status: "applied",
      errors: [{ path: "/tables/0", message: "缺少 grain" }],
      warnings: 1,
    });
  });

  it("新建数据集 + 新建引用它的模型 + 改一个已有的：按顺序写，数据集先于模型", async () => {
    const result = await run([
      creation(),
      creation({ kind: "model", code: "demo_rate_model", create: { name: "汇率模型" } }),
      edit(),
    ]);
    expect(result.items.map((i) => [i.code, i.status])).toEqual([
      ["demo_rates", "applied"],
      ["demo_rate_model", "applied"],
      ["sales", "applied"],
    ]);
    expect(server.puts.map((p) => p.path.split("/resources/")[1])).toEqual([
      "dataset/demo_rates",
      "model/demo_rate_model",
      "dataset/sales",
    ]);
    expect(Object.keys(result.undo)).toEqual([
      "dataset/demo_rates",
      "model/demo_rate_model",
      "dataset/sales",
    ]);
    expect(result.undo["dataset/sales"]).toHaveProperty("ops");
  });

  it("新建的模型被服务器拒绝：后面的 skipped，前面已写的照实报告（可撤回）", async () => {
    server.putErrorFor["model/demo_rate_model"] = new ApiError(
      "INVALID_REQUEST",
      "引用的数据集不存在",
      400,
      null,
    );
    const result = await run([
      creation(),
      creation({ kind: "model", code: "demo_rate_model", create: { name: "汇率模型" } }),
      edit(),
    ]);
    expect(result.items.map((i) => i.status)).toEqual(["applied", "failed", "skipped"]);
    expect(result.items[1].message).toBe("引用的数据集不存在");
    expect(Object.keys(result.undo)).toEqual(["dataset/demo_rates"]);
  });
});

describe("撤回新建 = 删除这个新建的资源", () => {
  const created = async (): Promise<UndoEntry> => {
    const result = await run([creation()]);
    expect(result.items[0].status).toBe("applied");
    return result.undo["dataset/demo_rates"];
  };
  const args = (entry: UndoEntry) => ({
    spaceId: "sp",
    sessionId: "11111111-1111-4111-8111-111111111111",
    kind: "dataset" as const,
    code: "demo_rates",
    entry,
  });

  it("删除被调用：带经助手的头，基线是写入之后服务器给的；草稿里没了", async () => {
    const entry = await created();
    const item = await undoApplied(args(entry));
    expect(item).toMatchObject({ kind: "dataset", code: "demo_rates", status: "undone" });
    expect(server.deletes).toHaveLength(1);
    const [del] = server.deletes;
    expect(del.path).toBe("/spaces/sp/code/changes/d1/resources/dataset/demo_rates");
    expect(del.body).toEqual({ base: entry.files });
    expect(del.headers).toEqual({
      "X-Shuzi-Via": "assistant",
      "X-Shuzi-Assistant-Session": "11111111-1111-4111-8111-111111111111",
    });
    expect(server.docs.has("dataset/demo_rates")).toBe(false);
    expect(server.docs.has("dataset/sales")).toBe(true);
  });

  it("写入之后资源又被改过（基线变了）：不删，conflict", async () => {
    const entry = await created();
    server.docs.set(key("dataset", "demo_rates"), doc(RATES, 8));
    const item = await undoApplied(args(entry));
    expect(item.status).toBe("conflict");
    expect(item.message).toContain("不能撤回");
    expect(server.deletes).toHaveLength(0);
    expect(server.docs.has("dataset/demo_rates")).toBe(true);
  });

  it("草稿已经不在了 / 资源已经没了：failed 带原因，不删", async () => {
    const entry = await created();
    server.draftNow = null;
    const noDraft = await undoApplied(args(entry));
    expect(noDraft.status).toBe("failed");
    expect(noDraft.message).toContain("草稿");
    server.draftNow = { id: "d1" };
    server.docs.delete("dataset/demo_rates");
    expect((await undoApplied(args(entry))).status).toBe("failed");
    expect(server.deletes).toHaveLength(0);
  });

  it("服务器拒绝：failed；删的瞬间被改过（EDIT_CONFLICT）：conflict，不弹覆盖框、不重试", async () => {
    const entry = await created();
    server.deleteError = new ApiError("FORBIDDEN", "没有编辑权限", 403, null);
    expect(await undoApplied(args(entry))).toMatchObject({
      status: "failed",
      message: "没有编辑权限",
    });
    server.deleteError = conflict();
    expect((await undoApplied(args(entry))).status).toBe("conflict");
    expect(server.deletes).toHaveLength(2);
  });
});


const CHART_DOC = { kind: "chart", binding: { kind: "cube" }, config: { tableName: "m__v" } };
const source = (over: Record<string, unknown> = {}) =>
  ({ kind: "chart", code: "区域收入", chart_id: "chart_1", ...over }) as ProposedEdit;
const summary: Compiled["summary"] = {
  kind: "chart",
  modelName: "模型",
  view: "v",
  dimensions: [],
  measures: [],
  chartType: "column",
};
const chartChange = (over: Record<string, unknown> = {}) =>
  ({
    kind: "chart",
    code: "区域收入",
    create: CHART_DOC,
    name: "各区域收入",
    directory: "区域收入",
    ...over,
  }) as Compiled["change"];
const compiling = (
  changes: Record<string, Compiled["change"] | Error>,
  warnings: Compiled["warnings"] = [],
) =>
  vi.fn(async (item: { kind: string; code: string }) => {
    const found = changes[`${item.kind}/${item.code}`];
    if (!found) throw new Error("没编译");
    if (found instanceof Error) throw found;
    return { change: found, warnings, summary } as Compiled;
  });
const runSource = (edits: ProposedEdit[], compile?: ReturnType<typeof compiling>) =>
  applyProposal({
    spaceId: "sp",
    sessionId: "11111111-1111-4111-8111-111111111111",
    edits,
    ...(compile ? { compile: compile as never } : {}),
  });

describe("来源项：编译之后照新建项 / 改动项写入", () => {
  it("图表：空基线带头 PUT，保存体带显示名和目录（= 编码，允许中文）；回执标新建", async () => {
    const result = await runSource([source()], compiling({ "chart/区域收入": chartChange() }));
    expect(result.items).toEqual([
      { kind: "chart", code: "区域收入", status: "applied", warnings: 0, created: true },
    ]);
    const [put] = server.puts;
    expect(decodeURIComponent(put.path)).toBe(
      "/spaces/sp/code/changes/d1/resources/chart/区域收入",
    );
    expect(put.body).toEqual({
      definition: CHART_DOC,
      base: {},
      name: "各区域收入",
      directory: "区域收入",
    });
    expect(put.headers["X-Shuzi-Via"]).toBe("assistant");
    expect(result.undo["chart/区域收入"]).toMatchObject({ created: true });
  });

  it("编译出的警告（丢了的筛选）写进回执的 message，助手据此如实告诉用户", async () => {
    const result = await runSource(
      [source()],
      compiling({ "chart/区域收入": chartChange() }, [{ kind: "dropped", count: 2 }]),
    );
    expect(result.items[0].status).toBe("applied");
    expect(result.items[0].message).toContain("2 个筛选没能带");
  });

  it("同一个提议再批准一次：图表已经有了，conflict，不写第二次", async () => {
    const compile = compiling({ "chart/区域收入": chartChange() });
    await runSource([source()], compile);
    const again = await runSource([source()], compile);
    expect(again.items[0]).toMatchObject({ status: "conflict", created: true });
    expect(server.puts).toHaveLength(1);
  });

  it("往已有看板加图块：改动项，对 /config/tiles 追加；撤回把看板改回去；回执不是新建", async () => {
    const before = {
      kind: "dashboard",
      binding: null,
      config: { tiles: [], filters: { dimensions: [{ id: "f1" }] } },
    };
    server.docs.set(key("dashboard", "看板"), doc(before));
    const tile = {
      uuid: "t1",
      type: "saved_chart",
      x: 0,
      y: 0,
      w: 18,
      h: 6,
      tabUuid: null,
      properties: {},
    };
    const change = {
      kind: "dashboard",
      code: "看板",
      base: { "x.yaml": sha(1) },
      ops: [{ op: "add", path: "/config/tiles/-", value: tile }],
    } as Compiled["change"];
    const result = await runSource(
      [
        {
          kind: "dashboard",
          code: "看板",
          tiles: [{ chart: "a" }],
          base: { "x.yaml": sha(1) },
        } as ProposedEdit,
      ],
      compiling({ "dashboard/看板": change }),
    );
    expect(result.items[0]).toEqual({
      kind: "dashboard",
      code: "看板",
      status: "applied",
      warnings: 0,
    });
    const written = (server.docs.get(key("dashboard", "看板")) as Doc).definition as typeof before;
    expect(written.config.tiles).toEqual([tile]);
    expect(written.config.filters).toEqual(before.config.filters);
    const entry = result.undo["dashboard/看板"];
    expect(entry).toHaveProperty("ops");
    const undone = await undoApplied({
      spaceId: "sp",
      sessionId: "11111111-1111-4111-8111-111111111111",
      kind: "dashboard",
      code: "看板",
      entry,
    });
    expect(undone.status).toBe("undone");
    expect(
      ((server.docs.get(key("dashboard", "看板")) as Doc).definition as typeof before).config.tiles,
    ).toEqual([]);
  });

  it("新建图表 + 新建看板：图表先写、看板后写；图表写不成，看板 skipped", async () => {
    const dashboard = {
      kind: "dashboard",
      code: "新看板",
      create: { kind: "dashboard", config: { tiles: [] } },
      name: "新看板",
      directory: "新看板",
    } as Compiled["change"];
    const compile = compiling({ "chart/区域收入": chartChange(), "dashboard/新看板": dashboard });
    const edits = [
      source(),
      { kind: "dashboard", code: "新看板", tiles: [{ chart: "区域收入" }] } as ProposedEdit,
    ];
    const ok = await runSource(edits, compile);
    expect(ok.items.map((i) => [i.code, i.status, i.created])).toEqual([
      ["区域收入", "applied", true],
      ["新看板", "applied", true],
    ]);
    expect(server.puts.map((p) => decodeURIComponent(p.path).split("/resources/")[1])).toEqual([
      "chart/区域收入",
      "dashboard/新看板",
    ]);
    server.docs.delete(key("chart", "区域收入"));
    server.docs.delete(key("dashboard", "新看板"));
    server.puts = [];
    server.putErrorFor["chart/区域收入"] = new ApiError("INVALID_REQUEST", "坏", 400, null);
    const failed = await runSource(edits, compile);
    expect(failed.items.map((i) => i.status)).toEqual(["failed", "skipped"]);
    expect(failed.items[1].created).toBe(true);
  });

  it("编译失败（图不在了、产物读不到……）：failed 带原因，后面 skipped，一个写请求都没发", async () => {
    const compile = compiling({ "chart/区域收入": new Error("对话里找不到这张图") });
    const result = await runSource([source(), source({ code: "另一张" })], compile);
    expect(result.items.map((i) => [i.status, i.message])).toEqual([
      ["failed", "对话里找不到这张图"],
      ["skipped", undefined],
    ]);
    expect(server.puts).toHaveLength(0);
  });

  it("没有编译器（调用方没给）：来源项 failed，不写", async () => {
    const result = await runSource([source()]);
    expect(result.items[0].status).toBe("failed");
    expect(server.puts).toHaveLength(0);
  });

  it("只改语义模型、数据集和三类报表：别的种类仍然一个请求都不发", async () => {
    const result = await runSource([{ kind: "graphic", code: "g", base: {}, ops: [] } as never]);
    expect(result.items[0].status).toBe("failed");
    expect(server.puts).toHaveLength(0);
  });
});

describe("整份替换数据应用的页面（编成对 /config/html 的 replace）", () => {
  const html = (text: string) => ({
    kind: "dataapp",
    binding: null,
    config: { html: text },
    localizations: {},
  });
  const replaceHtml = (text: string): Compiled["change"] =>
    ({
      kind: "dataapp",
      code: "页",
      base: { "x.yaml": sha(1) },
      ops: [{ op: "replace", path: "/config/html", value: text }],
    }) as Compiled["change"];
  const source = {
    kind: "dataapp",
    code: "页",
    artifact_id: "a1",
    base: { "x.yaml": sha(1) },
  } as ProposedEdit;
  const htmlNow = () =>
    ((server.docs.get(key("dataapp", "页")) as Doc).definition as { config: { html: string } })
      .config.html;

  it("替换成功不算新建（回执没有 created）；撤回回到原来的页面；再批准一次判 already", async () => {
    server.docs.set(key("dataapp", "页"), doc(html("<p>旧页面</p>")));
    const compile = compiling({ "dataapp/页": replaceHtml("<p>新页面</p>") });
    const result = await runSource([source], compile);
    expect(result.items[0]).toEqual({
      kind: "dataapp",
      code: "页",
      status: "applied",
      warnings: 0,
    });
    expect(htmlNow()).toBe("<p>新页面</p>");

    const again = await runSource([source], compile);
    expect(again.items[0].status).toBe("already");
    expect(server.puts).toHaveLength(1);
    const undone = await undoApplied({
      spaceId: "sp",
      sessionId: "11111111-1111-4111-8111-111111111111",
      kind: "dataapp",
      code: "页",
      entry: result.undo["dataapp/页"],
    });
    expect(undone.status).toBe("undone");
    expect(htmlNow()).toBe("<p>旧页面</p>");
  });
});
