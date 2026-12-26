import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  api: { get: (...args: unknown[]) => get(...args) },
}));

import {
  baseOf,
  draftPath,
  ensureDraftRef,
  errorsOf,
  invalidateSpaceReports,
  isEditable,
  liveIsApplied,
  reportId,
  resourcePath,
  toDraftRef,
} from "./code-change";

describe("报表 ID", () => {

  it("和后端 report_id 一致", async () => {
    expect(await reportId("space-1", "chart", "monthly")).toBe(
      "0ca38b67-254b-5bc2-8dc1-e41f001b7bb3",
    );
    expect(await reportId("s", "dashboard", "月度")).toBe("2014ef3e-920b-579c-8b55-78baa84ba9a8");

    expect(await reportId("space-1", "chart", "monthly", "test")).toBe(
      "5bbfe787-45ac-51ef-80be-1726e045b895",
    );
  });
});

describe("资源路径", () => {
  it("有变更读变更里的，没有读主线", () => {
    expect(resourcePath("sp", "c1", "dataset", "sales")).toBe(
      "/spaces/sp/code/changes/c1/resources/dataset/sales",
    );
    expect(resourcePath("sp", null, "chart", "月度")).toBe(
      "/spaces/sp/code/resources/chart/%E6%9C%88%E5%BA%A6",
    );
  });
});

describe("我的草稿", () => {
  const draft = {
    id: "d1",
    status: "open",
    head: "a".repeat(40),
    updated_at: "2026-10-22T00:00:00Z",
    changed: 2,
  } as const;

  it("草稿存在服务端：路径只和空间有关，不记在浏览器里", () => {
    expect(draftPath("sp")).toBe("/spaces/sp/code/draft");
  });
  it("没有草稿是 null；有就带上状态和改了几项，标题是固定的“草稿”", () => {
    expect(toDraftRef(null, "草稿")).toBeNull();
    expect(toDraftRef(undefined, "草稿")).toBeNull();
    expect(toDraftRef(draft, "草稿")).toEqual({
      id: "d1",
      title: "草稿",
      status: "open",
      changed: 2,
      returned: null,
    });
    expect(toDraftRef({ ...draft, status: "review" }, "草稿")?.status).toBe("review");
  });
  it("被退回时带上审批人留的话，服务端没给（旧版本）就是 null", () => {
    const returned = {
      by: "u2",
      by_name: "李四",
      comment: "口径写错了",
      at: "2026-10-22T01:00:00Z",
    };
    expect(toDraftRef({ ...draft, returned }, "草稿")?.returned).toEqual(returned);
    expect(toDraftRef({ ...draft, returned: null }, "草稿")?.returned).toBeNull();
  });
  it("已有草稿就不再请求，没有才建", async () => {
    let calls = 0;
    const create = async () => {
      calls += 1;
      return draft;
    };
    const existing = toDraftRef(draft, "草稿");
    expect((await ensureDraftRef(existing, create, "草稿")).id).toBe("d1");
    expect(calls).toBe(0);
    expect((await ensureDraftRef(null, create, "草稿")).id).toBe("d1");
    expect(calls).toBe(1);
  });
});

describe("可编辑与问题", () => {
  it("open 和审核中的都能继续写（审核中继续写会让已有的批准失效），合并和关闭的不能", () => {
    for (const status of ["open", "review"] as const) expect(isEditable({ status })).toBe(true);
    for (const status of ["merged", "closed"] as const) expect(isEditable({ status })).toBe(false);
    expect(isEditable(null)).toBe(false);
  });
  it("取 files 作基线，只挑 error 级问题", () => {
    expect(baseOf(null)).toEqual({});
    const doc = {
      files: { "a.sql": "sha" },
      issues: [
        { severity: "warning", message: "w", path: "p" },
        { severity: "error", message: "e", path: "p" },
      ],
    } as never;
    expect(baseOf(doc)).toEqual({ "a.sql": "sha" });
    expect(errorsOf(doc).map((i) => i.message)).toEqual(["e"]);
  });
});

describe("invalidateSpaceReports", () => {
  it("这个空间的草稿 / 仓库、目录、未部署清单、文件夹、打开着的报表都作废，别的空间不动", async () => {

    const client = new QueryClient();
    const keys = {
      draft: ["code", "t:u", "s1", "draft"],
      resources: ["code", "t:u", "s1", "resources", "c1"],
      repo: ["code", "t:u", "s1"],
      listing: ["library", "s1", null, false, "", 0, "all"],
      deployed: ["library", "s1", "deployed-reports"],
      folders: ["library-folders", "s1"],
      file: ["report-file", "s1", "f1", false, false],
      other: ["library", "s2", null, false, "", 0, "all"],
      otherCode: ["code", "t:u", "s2", "draft"],
    };
    for (const key of Object.values(keys)) client.setQueryData(key, 1);
    await invalidateSpaceReports(client, "s1");
    const stale = (key: unknown[]) => client.getQueryState(key)?.isInvalidated;
    for (const name of [
      "draft",
      "resources",
      "repo",
      "listing",
      "deployed",
      "folders",
      "file",
    ] as const)
      expect(stale(keys[name]), name).toBe(true);
    expect(stale(keys.other)).toBe(false);
    expect(stale(keys.otherCode)).toBe(false);
  });
});

describe("线上还是不是这次应用的那份（liveIsApplied）", () => {
  const doc = (files: Record<string, string>) =>
    ({ kind: "model", code: "m", directory: "m", files, issues: [], definition: {} }) as never;
  const mine = { "model.yaml": "a1", "metrics.yaml": "m1" };
  const check = (
    live: Record<string, string>,
    kind: "model" | "dataset" = "model",
    commit = "c".repeat(40),
  ) => liveIsApplied("sp", kind, "m", commit, doc(live));
  afterEach(() => {
    get.mockReset();
    vi.useRealTimers();
  });

  it("文件一样：是；按提交读的是那一次", async () => {
    get.mockResolvedValue(doc(mine));
    expect(await check({ ...mine })).toBe(true);
    expect(get.mock.calls[0][0]).toBe(
      `/spaces/sp/code/resources/model/m?at=${"c".repeat(40)}&parent=false`,
    );
  });

  it("有文件不一样（之后别人应用过）：不是", async () => {
    get.mockResolvedValue(doc(mine));
    expect(await check({ ...mine, "model.yaml": "a2" })).toBe(false);
    expect(await check({ ...mine, "layout.json": "l1" })).toBe(false);
  });

  it("没有提交号：不是，也不去读", async () => {
    expect(await liveIsApplied("sp", "model", "m", null, doc(mine))).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });

  it("读失败一次、隔一秒再读成了：照样比", async () => {
    vi.useFakeTimers();
    get.mockRejectedValueOnce(new Error("网络断了")).mockResolvedValueOnce(doc(mine));
    const result = check({ ...mine });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toBe(true);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("两次都读失败：不是", async () => {
    vi.useFakeTimers();
    get.mockRejectedValue(new Error("网络断了"));
    const result = check({ ...mine });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toBe(false);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("那时没有这份（404）：不是，不再试", async () => {
    const { ApiError } = await import("./api");
    get.mockRejectedValue(new ApiError("NOT_FOUND", "资源不存在", 404, null, null));
    expect(await check({ ...mine })).toBe(false);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("模型只差 metrics.yaml（上线后单独改了指标）：是；别的种类照比", async () => {
    get.mockResolvedValue(doc(mine));
    expect(await check({ ...mine, "metrics.yaml": "m2" })).toBe(true);
    expect(await check({ "model.yaml": "a1" })).toBe(true);
    expect(await check({ ...mine, "metrics.yaml": "m2" }, "dataset")).toBe(false);
  });
});
