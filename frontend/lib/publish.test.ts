import { describe, expect, it } from "vitest";

import type {
  CodePreflight,
  CodePublication,
  CodePublishBlocker,
  CodeResourceRef,
} from "./contracts.gen";
import {
  blockerKinds,
  confirmState,
  impactSummary,
  isSettled,
  stageOf,
  visibleChanges,
} from "./publish";

const deployment = (over: Record<string, unknown> = {}) =>
  ({
    id: "d1",
    commit: "a".repeat(40),
    kind: "deploy",
    status: "queued",
    phase: "compile",
    error: "",
    created_by: "u",
    created_at: "2026-10-22T00:00:00Z",
    started_at: null,
    finished_at: null,
    ...over,
  }) as never;

const publication = (over: Partial<CodePublication> = {}): CodePublication => ({
  merged: true,
  merge_commit: "a".repeat(40),
  live: false,
  deployment: deployment(),
  ...over,
});

describe("stageOf：发布之后走到哪一步", () => {
  it("已上线（生产环境部署的提交等于或包含这次合并）", () => {
    expect(stageOf(publication({ live: true })).kind).toBe("live");

    expect(stageOf(publication({ live: true, deployment: null })).kind).toBe("live");
  });

  it("还没排上部署（前一次部署没结束，之后会自动追上）", () => {
    expect(stageOf(publication({ deployment: null })).kind).toBe("queued");
    expect(stageOf(publication()).kind).toBe("queued");
  });

  it("进行中：带着部署阶段，前端用它取人话", () => {
    const stage = stageOf(
      publication({ deployment: deployment({ status: "running", phase: "wait_builds" }) }),
    );
    expect(stage).toEqual({ kind: "running", phase: "wait_builds" });
  });

  it("环境要审批：等审批人批准上线，不假装成功", () => {
    expect(stageOf(publication({ deployment: deployment({ status: "pending" }) })).kind).toBe(
      "waiting_approval",
    );
  });

  it("部署失败或被取消：带着原因，线上仍是旧版本", () => {
    expect(
      stageOf(publication({ deployment: deployment({ status: "failed", error: "编译失败" }) })),
    ).toEqual({ kind: "failed", error: "编译失败" });
    expect(stageOf(publication({ deployment: deployment({ status: "cancelled" }) })).kind).toBe(
      "failed",
    );
  });

  it("原因被隐藏（别人批准发布后失败，看不到数据集）：标记出来，界面写明找空间管理员", () => {
    expect(
      stageOf(
        publication({
          deployment: deployment({ status: "failed", error: "", error_hidden: true }),
        }),
      ),
    ).toEqual({ kind: "failed", error: "", hidden: true });

    expect(
      stageOf(publication({ deployment: deployment({ status: "failed", error: "" }) })),
    ).toEqual({ kind: "failed", error: "" });
  });

  it("部署失败：逐条问题随阶段带出去，界面按树展示（原因只是一句摘要）", () => {
    const issues = [
      {
        resource_kind: "model",
        resource_code: "finance",
        path: ["cubes", "orders", "dimensions", "name"],
        message: "维度 name 引用的列 name 在绑定的数据表里已经没有了",
      },
    ];
    expect(
      stageOf(
        publication({
          deployment: deployment({ status: "failed", error: "模型 finance 编译失败", issues }),
        }),
      ),
    ).toEqual({ kind: "failed", error: "模型 finance 编译失败", issues });
  });

  it("部署成功了但上线状态还没追上：仍显示进行中，不显示成功", () => {
    const stage = stageOf(
      publication({ deployment: deployment({ status: "succeeded", phase: "done" }) }),
    );
    expect(stage.kind).toBe("running");
  });

  it("还没合并：不是发布之后的状态（等批准）", () => {
    expect(stageOf(publication({ merged: false, merge_commit: null, deployment: null })).kind).toBe(
      "waiting_approval",
    );
  });
});

describe("isSettled：轮询什么时候停", () => {
  it("上线或失败就停，其余继续", () => {
    expect(isSettled({ kind: "live" })).toBe(true);
    expect(isSettled({ kind: "failed", error: "x" })).toBe(true);
    for (const kind of ["queued", "running", "waiting_approval"] as const)
      expect(isSettled({ kind })).toBe(false);
  });
});

describe("blockerKinds：阻断项按类别去重、保持顺序", () => {
  const blocker = (kind: CodePublishBlocker["kind"]) => ({ kind, message: "m", paths: [] });
  it("同一类只出现一次", () => {
    expect(blockerKinds([blocker("error"), blocker("conflict"), blocker("error")])).toEqual([
      "error",
      "conflict",
    ]);
    expect(blockerKinds(undefined)).toEqual([]);
  });
});

describe("impactSummary：会影响哪些下游", () => {
  const ref = (kind: string, code: string): CodeResourceRef =>
    ({ kind, code, name: code }) as CodeResourceRef;
  it("按种类数个数，种类顺序固定（先图表和看板，再其余）", () => {
    expect(
      impactSummary([
        ref("dashboard", "d1"),
        ref("chart", "c1"),
        ref("chart", "c2"),
        ref("model", "m"),
      ]),
    ).toEqual({
      total: 4,
      byKind: [
        ["chart", 2],
        ["dashboard", 1],
        ["model", 1],
      ],
    });
  });
  it("没有下游返回 null（对话框里不显示这一行）", () => {
    expect(impactSummary([])).toBeNull();
    expect(impactSummary(undefined)).toBeNull();
  });
});

describe("visibleChanges：改动清单最多显示 8 行，其余折叠", () => {
  const items = Array.from({ length: 11 }, (_, i) => ({
    kind: "file",
    code: `f${i}`,
    name: `f${i}`,
    status: "added" as const,
  }));
  it("超出的折叠成“另有 N 项”", () => {
    const { shown, hidden } = visibleChanges(items);
    expect(shown).toHaveLength(8);
    expect(hidden).toBe(3);
  });
  it("不超出就全显示", () => {
    expect(visibleChanges(items.slice(0, 8))).toEqual({ shown: items.slice(0, 8), hidden: 0 });
    expect(visibleChanges(undefined)).toEqual({ shown: [], hidden: 0 });
  });
});

describe("confirmState：确认按钮怎么走", () => {
  const preflight = (over: Partial<CodePreflight> = {}): CodePreflight => ({
    changes: [],
    affected: [],
    blockers: [],
    warnings: [],
    approval: "self",
    ...over,
  });
  const blocker = (kind: CodePublishBlocker["kind"]) => ({ kind, message: "m", paths: [] });

  it("没有阻断项：发布方式跟着服务端的 approval", () => {
    expect(confirmState(preflight(), "request")).toEqual({
      disabled: false,
      mode: "publish",
      askAdmin: false,
    });
    expect(confirmState(preflight({ approval: "none" }), "request").mode).toBe("publish");
    expect(confirmState(preflight({ approval: "needed" }), "publish").mode).toBe("request");
  });
  it("没有 / 空、冲突、错误：确认禁用，也不能请管理员协助", () => {
    for (const kind of ["empty", "conflict", "error"] as const)
      expect(confirmState(preflight({ blockers: [blocker(kind)] }), "publish")).toEqual({
        disabled: true,
        mode: "publish",
        askAdmin: false,
      });
  });
  it("只有需要平台管理员：确认不禁用，但按钮换成请管理员协助", () => {
    expect(confirmState(preflight({ blockers: [blocker("needs_admin")] }), "publish")).toEqual({
      disabled: false,
      mode: "request",
      askAdmin: true,
    });
  });
  it("需要平台管理员的同时还有别的阻断项：禁用（别的问题先解决）", () => {
    const got = confirmState(
      preflight({ blockers: [blocker("needs_admin"), blocker("error")] }),
      "publish",
    );
    expect(got.disabled).toBe(true);
    expect(got.askAdmin).toBe(false);
  });
  it("预检没取到（失败）：不挡用户，按草稿条的判断走，服务端发布时还会再拦", () => {
    expect(confirmState(undefined, "request")).toEqual({
      disabled: false,
      mode: "request",
      askAdmin: false,
    });
  });
});
