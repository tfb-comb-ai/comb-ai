import { describe, expect, it } from "vitest";

import type { ClusterOverview, RollingJobOut, SemanticServerStatus } from "./contracts.gen";
import {
  affectedServices,
  cleanValues,
  dirtyKeys,
  groupParams,
  formatElapsed,
  jobProgress,
  mismatched,
  quietMs,
  restartConfirmed,
  settleWaiting,
} from "./semantic-server";

describe("dirtyKeys", () => {
  it("只列出真正变了的项：空串和没设置等价，首尾空白不算改动", () => {
    const saved = { cube: { CUBEJS_CONCURRENCY: "8" }, pg: { work_mem: "64MB" } };
    const draft = {
      cube: { CUBEJS_CONCURRENCY: " 8 ", CUBEJS_LOG_LEVEL: "" },
      pg: { work_mem: "128MB" },
      platform: { cube_timeout_seconds: "90" },
    };
    expect(dirtyKeys(saved, draft)).toEqual([
      ["pg", "work_mem"],
      ["platform", "cube_timeout_seconds"],
    ]);
  });
});

describe("affectedServices", () => {
  it("快照库参数影响 API 和刷新进程，平台侧不需要重启", () => {
    expect(affectedServices([["pg", "jit"]])).toEqual(["cube", "cube-refresh-worker"]);
    expect(affectedServices([["platform", "cube_timeout_seconds"]])).toEqual([]);
    expect(
      affectedServices([
        ["cubestore", "CUBESTORE_LOG_LEVEL"],
        ["cube", "CUBEJS_CONCURRENCY"],
      ]),
    ).toEqual(["cube", "cubestore"]);
  });
});

describe("cleanValues", () => {
  it("去掉空值和空分组，保存时等于恢复默认", () => {
    expect(
      cleanValues({ cube: { CUBEJS_CONCURRENCY: " 6 ", CUBEJS_LOG_LEVEL: "" }, pg: { jit: "" } }),
    ).toEqual({ cube: { CUBEJS_CONCURRENCY: "6" } });
  });
});

describe("restartConfirmed", () => {
  const status = (
    over: Partial<SemanticServerStatus["services"][number]>,
  ): SemanticServerStatus => ({
    services: [
      {
        service: "cube",
        online: true,
        generation: 3,
        running_generation: 3,
        pending_restart: false,
        fallback: false,
        ...over,
      },
    ],
  });
  it("服务回报了新的重启号、在线且不再待重启才算生效", () => {
    expect(restartConfirmed(status({}), "cube", 3)).toBe(true);
    expect(restartConfirmed(status({ running_generation: 2 }), "cube", 3)).toBe(false);
    expect(restartConfirmed(status({ pending_restart: true }), "cube", 3)).toBe(false);
    expect(restartConfirmed(status({ online: false }), "cube", 3)).toBe(false);
    expect(restartConfirmed(undefined, "cube", 3)).toBe(false);
  });
});

describe("groupParams", () => {
  it("按固定的分组顺序归类", () => {
    const grouped = groupParams([
      { group: "pg", key: "jit", kind: "bool" },
      { group: "cube", key: "CUBEJS_CONCURRENCY", kind: "int" },
      { group: "platform", key: "cube_timeout_seconds", kind: "int" },
    ]);
    expect(grouped.map(([group, params]) => [group, params.map((p) => p.key)])).toEqual([
      ["cube", ["CUBEJS_CONCURRENCY"]],
      ["pg", ["jit"]],
      ["platform", ["cube_timeout_seconds"]],
    ]);
  });
});

describe("settleWaiting", () => {
  const status: SemanticServerStatus = {
    services: [
      {
        service: "cube",
        online: true,
        generation: 2,
        running_generation: 2,
        pending_restart: false,
      },
      {
        service: "cubestore",
        online: true,
        generation: 1,
        running_generation: 0,
        pending_restart: false,
      },
    ],
  };
  it("分出已生效的、还在等的；超过时限就整体放弃", () => {
    expect(settleWaiting({ cube: 2, cubestore: 1 }, status, 0, 10_000, 120_000)).toEqual({
      done: ["cube"],
      remaining: { cubestore: 1 },
      timedOut: false,
    });
    expect(settleWaiting({ cubestore: 1 }, status, 0, 121_000, 120_000)).toEqual({
      done: [],
      remaining: {},
      timedOut: true,
    });
    expect(settleWaiting({ cubestore: 1 }, undefined, 0, 121_000, 120_000).timedOut).toBe(true);
  });
});

describe("集群：滚动任务进度与版本不一致", () => {
  const job = (over: Partial<RollingJobOut>): RollingJobOut => ({
    id: "j",
    kind: "restart",
    target_version: null,
    instances: ["a:cube", "b:cube", "local:cube"],
    position: 1,
    step: "draining",
    status: "running",
    error: "",
    created_by: "admin",
    created_at: "2026-10-10T00:00:00Z",
    updated_at: "2026-10-10T00:00:00Z",
    ...over,
  });

  it("进行中：已完成台数、正在处理哪台、这一步在干什么", () => {
    expect(jobProgress(job({}))).toEqual({
      done: 1,
      total: 3,
      current: "b:cube",
      percent: 35,
      step: "draining",
    });
    expect(jobProgress(job({ step: "drain" })).step).toBe("draining");
    expect(jobProgress(job({ step: "waiting" })).step).toBe("waiting");
    expect(jobProgress(job({ automatic: true, step: "waiting_pipeline" })).step).toBe("deploying");
    expect(jobProgress(job({ automatic: true, step: "waiting_dependencies" })).step).toBe(
      "dependencies",
    );
    expect(jobProgress(job({ automatic: true, step: "dependencies_applied" })).step).toBe(
      "dependencies",
    );
    expect(jobProgress(job({ position: 2, step: "waiting_pipeline" }))).toMatchObject({
      current: "local:cube",
      step: "waitingPipeline",
    });
  });

  it("百分比：每台按所处步骤折算，没结束不到 100%，验收中单独一步", () => {
    expect(jobProgress(job({ position: 0, step: "drain" })).percent).toBe(0);

    expect(jobProgress(job({ position: 0, step: "waiting" })).percent).toBe(10);
    expect(jobProgress(job({ position: 1, step: "waiting_pipeline" })).percent).toBe(43);
    expect(jobProgress(job({ position: 0, step: "validating" }))).toMatchObject({
      step: "validating",
      percent: 25,
    });

    expect(jobProgress(job({ position: 2, step: "dependencies_applied" })).percent).toBe(96);
    expect(jobProgress(job({ instances: [], position: 0 })).percent).toBe(0);
  });

  it("结束了：完成算全部，失败停在出问题的那台", () => {
    expect(jobProgress(job({ status: "done", position: 3 }))).toEqual({
      done: 3,
      total: 3,
      current: null,
      percent: 100,
      step: "done",
    });
    expect(jobProgress(job({ status: "failed", position: 0 }))).toEqual({
      done: 0,
      total: 3,
      current: "a:cube",
      percent: 1,
      step: "failed",
    });
  });

  it("列出跑的版本和期望不一致的实例", () => {
    const instance = (id: string, version_mismatch: boolean) =>
      ({ id, version_mismatch }) as ClusterOverview["nodes"][number]["instances"][number];
    const overview = {
      nodes: [
        { instances: [instance("a:cube", false), instance("a:cubestore", true)] },
        { instances: [instance("b:cube", true)] },
      ],
    } as ClusterOverview;
    expect(mismatched(overview)).toEqual(["a:cubestore", "b:cube"]);
    expect(mismatched(undefined)).toEqual([]);
  });
});

describe("formatElapsed / quietMs", () => {
  it("分:秒，满一小时带小时，负数当 0", () => {
    expect(formatElapsed(0)).toBe("00:00");
    expect(formatElapsed(201_000)).toBe("03:21");
    expect(formatElapsed(3_783_000)).toBe("1:03:03");
    expect(formatElapsed(-5)).toBe("00:00");
  });
  it("最近一次动静取最后一条日志，没有日志用任务更新时间", () => {
    const base = { updated_at: "2026-10-15T10:00:00Z", log: [] } as unknown as RollingJobOut;
    const now = Date.parse("2026-10-15T10:02:00Z");
    expect(quietMs(base, now)).toBe(120_000);
    const withLog = { ...base, log: [{ at: "2026-10-15T10:01:30Z", level: "info", message: "x" }] };
    expect(quietMs(withLog as RollingJobOut, now)).toBe(30_000);
  });
});
