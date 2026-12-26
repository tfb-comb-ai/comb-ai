import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../api";
import { NO_APPLY, type ApplyState } from "../code-apply";
import {
  applyProposal,
  isLiveItem,
  liveMode,
  prepareAsync,
  undoApplied,
  type EditChange,
  type ProposedEdit,
} from "./apply-proposal";


const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), request: vi.fn() }));
vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: { ...actual.api, get: mocks.get, post: mocks.post, request: mocks.request },
  };
});

const SESSION = "11111111-1111-4111-8111-111111111111";
const ready = (over: Partial<ApplyState> = {}): ApplyState => ({
  ...NO_APPLY,
  ready: true,
  modelReady: true,
  ...over,
});
const chartEdit = (over: Partial<EditChange> = {}): EditChange => ({
  kind: "chart",
  code: "c1",
  base: { "c1/chart.yaml": "a".repeat(40) },
  ops: [{ op: "replace", path: "/name", value: "新名字" }],
  ...over,
});
const live = new Map<string, { definition: unknown; files: Record<string, string> }>();

beforeEach(() => {
  live.clear();
  live.set("chart/c1", {
    definition: { name: "旧名字" },
    files: { "c1/chart.yaml": "a".repeat(40) },
  });
  mocks.post.mockReset();
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path.includes("/changes/") || path.endsWith("/code/draft")) {
      throw new Error(`直接应用不该读草稿：${path}`);
    }
    const m = /\/code\/resources\/([^/]+)\/([^/?]+)$/.exec(path);
    const found = m && live.get(`${m[1]}/${decodeURIComponent(m[2])}`);
    if (!found) throw new ApiError("NOT_FOUND", "不存在", 404, null);
    return { ...found, issues: [] };
  });
  mocks.request.mockReset();
});

describe("liveMode：批准之后怎么生效", () => {
  it("全是报表、能直接应用、都不在草稿里、草稿没改模型 → sync", () => {
    expect(liveMode(ready(), [chartEdit()])).toBe("sync");
  });
  it("报表在我的草稿里，或草稿改了模型 → 照旧写草稿", () => {
    expect(liveMode(ready({ inDraft: new Set(["chart:c1"]) }), [chartEdit()])).toBeNull();
    expect(liveMode(ready({ draftModels: new Set(["m1"]) }), [chartEdit()])).toBeNull();
  });
  it("空间不能直接应用 → 写草稿", () => {
    expect(liveMode(NO_APPLY, [chartEdit()])).toBeNull();
  });
  it("单个模型 / 数据集、能直接应用模型、不在草稿里 → async（混着报表见下一条）", () => {
    const model = chartEdit({ kind: "model", code: "m1" });
    expect(liveMode(ready(), [model])).toBe("async");
    expect(liveMode(ready({ modelReady: false }), [model])).toBeNull();
    expect(liveMode(ready({ inDraft: new Set(["model:m1"]) }), [model])).toBeNull();
    const dataset = chartEdit({ kind: "dataset", code: "d1" });
    expect(liveMode(ready(), [dataset, chartEdit()])).toBeNull();
  });
  it("混合提议（一个模型 + 报表，P2c-5）：一次应用，报表和模型一起上线", () => {
    const model: ProposedEdit = { ...chartEdit(), kind: "model", code: "fin" };
    expect(liveMode(ready(), [model, chartEdit()])).toBe("async");
    expect(liveMode(ready({ inDraft: new Set(["chart:c1"]) }), [model, chartEdit()])).toBeNull();
    const two: ProposedEdit = { ...chartEdit(), kind: "model", code: "fin2" };
    expect(liveMode(ready(), [model, two, chartEdit()])).toBeNull();
  });
  it("项目说明（AGENTS.md）能直接应用的空间里同步生效（P2c-5），草稿里有它就照旧草稿", () => {
    const doc: ProposedEdit = { ...chartEdit(), kind: "doc", code: "AGENTS.md" };
    expect(liveMode(ready(), [doc])).toBe("sync");
    expect(liveMode(ready({ inDraft: new Set(["doc:AGENTS.md"]) }), [doc])).toBeNull();
  });
});

describe("报表直接应用（sync）", () => {
  it("不取草稿，读线上、带基线和经助手的头 POST /code/apply；撤回记的是应用编号", async () => {
    mocks.request.mockImplementation(async (path: string, options: { body: unknown }) => {
      expect(path).toBe("/spaces/sp/code/apply");
      live.set("chart/c1", {
        definition: { name: "新名字" },
        files: { "c1/chart.yaml": "b".repeat(40) },
      });
      return { id: "ap1", state: "applied", error: "", body: options.body };
    });
    const result = await applyProposal({
      spaceId: "sp",
      sessionId: SESSION,
      edits: [chartEdit()],
      live: true,
    });
    expect(mocks.post).not.toHaveBeenCalled();
    const [, options] = mocks.request.mock.calls[0];
    expect(options.headers).toMatchObject({ "X-Shuzi-Via": "assistant" });
    expect(options.body.items[0]).toMatchObject({
      kind: "chart",
      code: "c1",
      op: "save",
      definition: { name: "新名字" },
      base: { "c1/chart.yaml": "a".repeat(40) },
    });
    expect(result.items[0].status).toBe("applied");
    expect(isLiveItem(result.items[0])).toBe(true);
    expect(result.undo["chart/c1"]).toMatchObject({ applyId: "ap1" });
  });

  it("应用记录是 failed：回执 failed，不记撤回", async () => {
    mocks.request.mockResolvedValue({ id: "ap1", state: "failed", error: "字段不在所选视图中" });
    const result = await applyProposal({
      spaceId: "sp",
      sessionId: SESSION,
      edits: [chartEdit()],
      live: true,
    });
    expect(result.items[0]).toMatchObject({ status: "failed", message: "字段不在所选视图中" });
    expect(result.undo).toEqual({});
  });

  it("撤回 = 撤销那次应用；之后被改过（skipped）就是 conflict", async () => {
    mocks.request.mockResolvedValueOnce({ record: { state: "applied" }, skipped: [] });
    const entry = { applyId: "ap1", files: {} };
    const args = { spaceId: "sp", sessionId: SESSION, kind: "chart" as const, code: "c1", entry };
    expect((await undoApplied(args)).status).toBe("undone");
    expect(mocks.request.mock.calls[0][0]).toBe("/spaces/sp/code/applies/ap1/revert");
    mocks.request.mockResolvedValueOnce({ record: { state: "applied" }, skipped: [{}] });
    expect((await undoApplied(args)).status).toBe("conflict");
  });
});

describe("prepareAsync：模型 / 数据集套在线上版本上", () => {
  beforeEach(() => {
    live.set("model/m1", {
      definition: { name: "旧" },
      files: { "m1/model.yaml": "c".repeat(40) },
    });
  });
  const modelEdit = (base = "c".repeat(40)): EditChange => ({
    kind: "model",
    code: "m1",
    base: { "m1/model.yaml": base },
    ops: [{ op: "replace", path: "/name", value: "新" }],
  });

  it("基线对得上：给出应用项（基线是线上的文件）", async () => {
    expect(await prepareAsync("sp", modelEdit())).toEqual({
      apply: {
        kind: "model",
        code: "m1",
        op: "save",
        definition: { name: "新" },
        base: { "m1/model.yaml": "c".repeat(40) },
      },
    });
  });
  it("助手读完之后被改过：conflict，不弹确认框", async () => {
    const result = await prepareAsync("sp", modelEdit("d".repeat(40)));
    expect(result).toMatchObject({ item: { status: "conflict" } });
  });
  it("新建的编码已经有了：conflict", async () => {
    const result = await prepareAsync("sp", { kind: "model", code: "m1", create: { name: "x" } });
    expect(result).toMatchObject({ item: { status: "conflict", created: true } });
  });
});
