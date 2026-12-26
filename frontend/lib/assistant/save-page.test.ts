import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../api";
import { NO_APPLY, type ApplyState } from "../code-apply";
import { reportId } from "../code-change";
import {
  existingTarget,
  matchArtifact,
  savedIsBehind,
  savedReportRef,
  savePage,
} from "./save-page";


const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), request: vi.fn() }));
vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: { ...actual.api, get: mocks.get, post: mocks.post, request: mocks.request },
  };
});

const SESSION = "11111111-1111-4111-8111-111111111111";
const ARTIFACT = "22222222-2222-4222-8222-222222222222";
const PAGE = "<html><body>运行时取数</body></html>";
const ready = (over: Partial<ApplyState> = {}): ApplyState => ({
  ...NO_APPLY,
  ready: true,
  ...over,
});
const live = new Map<string, { definition: unknown; files: Record<string, string> }>();
const applied: unknown[] = [];

beforeEach(() => {
  live.clear();
  applied.length = 0;
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path.includes(`/artifacts/${ARTIFACT}`))
      return {
        id: ARTIFACT,
        kind: "html",
        latest_version: 2,
        origin: null,
        versions: [
          { version: 1, content: "<p>旧</p>" },
          { version: 2, content: PAGE },
        ],
      };
    if (path.endsWith("/code/draft")) return { id: "draft-1" };
    const m = /\/code\/(?:changes\/[^/]+\/)?resources\/([^/]+)\/([^/?]+)$/.exec(path);
    const found = m && live.get(`${m[1]}/${decodeURIComponent(m[2])}`);
    if (!found) throw new ApiError("NOT_FOUND", "不存在", 404, null);
    return { ...found, issues: [] };
  });
  mocks.post.mockReset().mockResolvedValue({ id: "draft-1" });
  mocks.request.mockReset().mockImplementation(async (path: string, init: { body: unknown }) => {
    applied.push({ path, body: init.body });
    if (path.endsWith("/code/apply")) {
      const item = (init.body as { items: { code: string; definition: unknown }[] }).items[0];
      live.set(`dataapp/${item.code}`, {
        definition: item.definition,
        files: { x: "b".repeat(40) },
      });
      return { id: "apply-1", state: "applied" };
    }
    return { definition: {}, files: { x: "c".repeat(40) }, issues: [] };
  });
});

describe("savePage：存成数据应用", () => {
  it("能直接应用的空间里新建 = 一次报表应用，放进选的目录，存的是最新一版", async () => {
    const result = await savePage({
      spaceId: "sp1",
      sessionId: SESSION,
      artifactId: ARTIFACT,
      target: { code: "收入页", name: "收入页", parent: "经营/月报" },
      update: false,
      state: ready(),
      draftId: null,
    });
    expect(result).toMatchObject({ ok: true, state: "live", created: true });
    const [call] = applied as { path: string; body: { items: Record<string, unknown>[] } }[];
    expect(call.path).toMatch(/\/code\/apply$/);
    expect(call.body.items[0]).toMatchObject({
      kind: "dataapp",
      code: "收入页",
      op: "save",
      name: "收入页",
      directory: "经营/月报/收入页",
      base: {},
    });
    expect((call.body.items[0].definition as { config: { html: string } }).config.html).toBe(PAGE);
  });

  it("更新：拿读到的现状当基线，整份替换页面", async () => {
    live.set("dataapp/收入页", {
      definition: { kind: "dataapp", config: { html: "<p>线上</p>" } },
      files: { "index.html": "a".repeat(40) },
    });
    const result = await savePage({
      spaceId: "sp1",
      sessionId: SESSION,
      artifactId: ARTIFACT,
      target: { code: "收入页", name: "收入页", parent: "" },
      update: true,
      state: ready(),
      draftId: null,
    });
    expect(result).toMatchObject({ ok: true, state: "live", created: false });
    const [call] = applied as { body: { items: Record<string, unknown>[] } }[];
    expect(call.body.items[0]).toMatchObject({
      base: { "index.html": "a".repeat(40) },
    });
    expect((call.body.items[0].definition as { config: { html: string } }).config.html).toBe(PAGE);
  });

  it("更新：线上已经就是这一版，什么都不写，当作已更新", async () => {
    live.set("dataapp/收入页", {
      definition: { kind: "dataapp", config: { html: PAGE } },
      files: { "index.html": "a".repeat(40) },
    });
    const result = await savePage({
      spaceId: "sp1",
      sessionId: SESSION,
      artifactId: ARTIFACT,
      target: { code: "收入页", name: "收入页", parent: "" },
      update: true,
      state: ready(),
      draftId: null,
    });
    expect(result).toMatchObject({ ok: true, created: false });
    expect(applied).toEqual([]);
  });

  it("编码已经有了：不覆盖，报回原因", async () => {
    live.set("dataapp/收入页", { definition: {}, files: {} });
    const result = await savePage({
      spaceId: "sp1",
      sessionId: SESSION,
      artifactId: ARTIFACT,
      target: { code: "收入页", name: "收入页", parent: "" },
      update: false,
      state: ready(),
      draftId: null,
    });
    expect(result.ok).toBe(false);
    expect(applied).toEqual([]);
  });

  it("不能直接应用的空间：写进我的草稿", async () => {
    const result = await savePage({
      spaceId: "sp1",
      sessionId: SESSION,
      artifactId: ARTIFACT,
      target: { code: "新页", name: "新页", parent: "" },
      update: false,
      state: NO_APPLY,
      draftId: null,
    });
    expect(result).toMatchObject({ ok: true, state: "draft" });
    const [call] = applied as { path: string }[];
    expect(call.path).toContain("/changes/draft-1/resources/dataapp/");
  });
});

describe("界面上的判断", () => {
  it("存过的更新它，副本更新回来源，其余是第一次保存", () => {
    const saved = {
      space_id: "sp1",
      code: "a",
      name: "A",
      version: 1,
    };
    expect(existingTarget({ saved_to: saved })).toEqual({ spaceId: "sp1", code: "a", name: "A" });
    expect(
      existingTarget({ origin: { kind: "dataapp", code: "b", name: "B", space_id: "sp1" } }),
    ).toEqual({ spaceId: "sp1", code: "b", name: "B" });
    expect(existingTarget({})).toBeNull();
    expect(savedIsBehind({ latest_version: 3, saved_to: saved })).toBe(true);
    expect(savedIsBehind({ latest_version: 1, saved_to: saved })).toBe(false);
  });
  it("搜索认产物标题和对话标题", () => {
    const item = { title: "九月收入页", session_title: "复盘" };
    expect(matchArtifact(item, "收入")).toBe(true);
    expect(matchArtifact(item, "复盘")).toBe(true);
    expect(matchArtifact(item, "库存")).toBe(false);
  });
});

describe("savedReportRef：已存的页面在工作台里打开哪个数据应用", () => {
  const saved = {
    space_id: "s1",
    kind: "dataapp" as const,
    code: "销售日报",
    name: "销售日报",
    version: 2,
    state: "live" as const,
  };
  it("上线了：页签编号是报表投影行的编号，当前空间不带 space", async () => {
    const id = await reportId("s1", "dataapp", "销售日报");
    expect(await savedReportRef(saved, "s1")).toEqual({ kind: "dataapp", id });
  });
  it("别的空间的带上 space", async () => {
    const id = await reportId("s1", "dataapp", "销售日报");
    expect(await savedReportRef(saved, "s2")).toEqual({ kind: "dataapp", id, space: "s1" });
  });
  it("进了草稿 / 等审批、没存过：打不开", async () => {
    expect(await savedReportRef({ ...saved, state: "draft" }, "s1")).toBeNull();
    expect(await savedReportRef({ ...saved, state: "request" }, "s1")).toBeNull();
    expect(await savedReportRef(null, "s1")).toBeNull();
  });
});
