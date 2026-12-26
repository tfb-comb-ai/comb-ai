import { describe, expect, it } from "vitest";

import {
  ACTIVITY_PAGE,
  activityPath,
  activityStatus,
  activitySummary,
  canUndoApply,
  diffTargets,
  inFlight,
  itemCommit,
  nextBefore,
  waitingBehind,
} from "./activity";
import type { CodeActivityItem } from "./contracts.gen";

const apply = (over: Partial<CodeActivityItem> = {}, state = "applied"): CodeActivityItem =>
  ({
    type: "apply",
    id: "a1",
    title: "月度收入",
    created_by: "u1",
    created_by_name: "张三",
    at: "2026-11-03T10:00:00Z",
    changes: [{ kind: "chart", code: "monthly", name: "月度收入", status: "modified" }],
    changed_total: 1,
    apply: { id: "a1", state, environment_commit: "e".repeat(40) },
    publish: null,
    ...over,
  }) as CodeActivityItem;

describe("活动记录：请求地址与翻页", () => {
  it("不筛选只带页大小；按报表筛选带 kind 和 code；翻页带 before", () => {
    expect(activityPath("s1", null)).toBe(`/spaces/s1/code/activity?limit=${ACTIVITY_PAGE}`);
    const path = activityPath("s1", { kind: "chart", code: "月度" }, "2026-11-03T10:00:00Z");
    const query = new URL(path, "http://x").searchParams;
    expect(query.get("kind")).toBe("chart");
    expect(query.get("code")).toBe("月度");
    expect(query.get("before")).toBe("2026-11-03T10:00:00Z");
  });
  it("满一页才有下一页，接在最后一条的时间上（服务端已按时间倒序合并应用和发布）", () => {
    const page = Array.from({ length: ACTIVITY_PAGE }, (_, i) =>
      apply({ id: `a${i}`, at: `2026-11-03T10:${String(59 - i).padStart(2, "0")}:00Z` }),
    );
    expect(nextBefore(page)).toBe(page[ACTIVITY_PAGE - 1].at);
    expect(nextBefore(page.slice(1))).toBeUndefined();
  });
});

describe("活动记录：状态与撤销", () => {
  it("应用：生效 / 失败；发布沿用上线状态", () => {
    expect(activityStatus(apply())).toBe("applied");
    expect(activityStatus(apply({}, "failed"))).toBe("failed");
    const publish = apply({
      type: "publish",
      apply: null,
      publish: { live: true, deployment: null } as never,
    });
    expect(activityStatus(publish)).toBe("live");
  });
  it("只有生效了的应用能撤销；发布不走这里", () => {
    expect(canUndoApply(apply())).toBe(true);
    expect(canUndoApply(apply({}, "failed"))).toBe(false);
    expect(canUndoApply(apply({ type: "publish" }))).toBe(false);
  });
  it("资源按总数折叠", () => {
    expect(activitySummary(apply({ changed_total: 5 }))).toEqual({ names: ["月度收入"], more: 4 });
  });
});

describe("活动记录：模型应用的异步状态（P2b）", () => {
  const model = (state: string, progress: unknown) =>
    apply({
      apply: { id: "m1", state, progress, environment_commit: null } as never,
    });
  const ahead = (n: number) =>
    Array.from({ length: Math.min(n, 5) }, (_, i) => ({
      type: i === 0 ? "deployment" : "apply",
      id: `x${i}`,
      title: i === 0 ? "发布 月度看板" : `模型 ${i}`,
      created_by_name: "李四",
    }));

  it("排队中 / 编译中 / 切换中按服务端的进度；过期和失败一样是没有生效", () => {
    expect(activityStatus(model("queued", { stage: "waiting", ahead: [], ahead_total: 0 }))).toBe(
      "queued",
    );
    expect(activityStatus(model("queued", { stage: "compiling", ahead: [], ahead_total: 0 }))).toBe(
      "compiling",
    );
    expect(
      activityStatus(model("building", { stage: "switching", ahead: [], ahead_total: 0 })),
    ).toBe("switching");
    expect(activityStatus(model("building", null))).toBe("queued");
    expect(activityStatus(model("stale", null))).toBe("failed");
  });
  it("在途的要定时刷新；已生效、没有生效的不刷", () => {
    expect(inFlight(model("queued", { stage: "waiting", ahead: [], ahead_total: 0 }))).toBe(true);
    expect(inFlight(model("building", { stage: "switching", ahead: [], ahead_total: 0 }))).toBe(
      true,
    );
    expect(inFlight(apply())).toBe(false);
    expect(inFlight(model("stale", null))).toBe(false);
  });
  it("排在谁后面：一项写它的名字，多项写第一项和剩下几项；派了部署就不写", () => {
    expect(
      waitingBehind(model("queued", { stage: "waiting", ahead: ahead(1), ahead_total: 1 })),
    ).toContain("发布 月度看板");
    const many = waitingBehind(
      model("queued", { stage: "waiting", ahead: ahead(7), ahead_total: 7 }),
    );
    expect(many).toContain("发布 月度看板");
    expect(many).toContain("6");
    expect(waitingBehind(model("queued", { stage: "waiting", ahead: [], ahead_total: 0 }))).toBe(
      "",
    );
    expect(
      waitingBehind(model("building", { stage: "compiling", ahead: [], ahead_total: 0 })),
    ).toBe("");
  });
  it("生效了的模型应用也能撤销（撤销走部署）", () => {
    expect(canUndoApply(model("applied", null))).toBe(true);
    expect(canUndoApply(model("queued", { stage: "waiting", ahead: [], ahead_total: 0 }))).toBe(
      false,
    );
  });
});

describe("itemCommit：一条记录“改完之后”的提交", () => {
  it("生效了的应用取候选提交", () => {
    const item = apply();
    item.apply!.candidate_commit = "c".repeat(40);
    expect(itemCommit(item)).toBe("c".repeat(40));
  });
  it("还没生效的应用（排队 / 失败）没有", () => {
    for (const state of ["queued", "building", "failed", "stale"]) {
      const item = apply({}, state);
      item.apply!.candidate_commit = "c".repeat(40);
      expect(itemCommit(item)).toBeNull();
    }
  });
  it("发布取合并提交，没有合并提交就没有", () => {
    const publish = (merge: string | null) =>
      apply({ type: "publish", apply: null, publish: { merge_commit: merge } as never });
    expect(itemCommit(publish("m".repeat(40)))).toBe("m".repeat(40));
    expect(itemCommit(publish(null))).toBeNull();
  });
});

describe("diffTargets", () => {
  const item = apply({
    changes: [
      { kind: "dataset", code: "sales", name: "销售", status: "modified" },
      { kind: "chart", code: "c1", name: "", status: "added" },
      { kind: "doc", code: "AGENTS.md", name: "项目说明", status: "modified" },
      { kind: "file", code: "a.md", name: "a.md", status: "added" },
    ],
  } as Partial<CodeActivityItem>);
  it("不筛选：这一条改过的各份资源，项目说明、普通文件不列，没名字用编码", () => {
    expect(diffTargets("s1", item, null)).toEqual([
      { spaceId: "s1", kind: "dataset", code: "sales", name: "销售" },
      { spaceId: "s1", kind: "chart", code: "c1", name: "c1" },
    ]);
  });
  it("按资源筛选：只有那一份", () => {
    const target = { spaceId: "s1", kind: "model" as const, code: "m" };
    expect(diffTargets("s1", item, target)).toEqual([{ ...target, name: "" }]);
  });
});
