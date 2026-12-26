import { describe, expect, it } from "vitest";

import { ApiError } from "./api";
import {
  applyErrorOf,
  applyGate,
  onlyNeedsAdmin,
  requestFor,
  applyInFlight,
  applyStateOf,
  datasetSaveMode,
  modelSaveMode,
  stashSaveMode,
  confirmKey,
  modelCode,
  needsDashboardConfirm,
  readRef,
  reportModels,
  saveMode,
} from "./code-apply";

const ready = applyStateOf(
  { apply_ready: true, apply_blocked_reason: null },
  {
    items: [
      { kind: "chart", code: "monthly", name: "monthly", status: "modified" },
      { kind: "model", code: "finance", name: "finance", status: "modified" },
    ],
  },
);
const blocked = applyStateOf({ apply_ready: false, apply_blocked_reason: "要批准" }, null);

describe("保存的三种情况", () => {
  it("在我的草稿里 → 存草稿", () => {
    expect(saveMode(ready, "chart", "monthly", [])).toBe("draft");
  });
  it("不在草稿里、但草稿改了它用的模型 → 先问", () => {
    expect(saveMode(ready, "chart", "other", ["finance"])).toBe("ask");
  });
  it("其余 → 立即应用", () => {
    expect(saveMode(ready, "chart", "other", ["sales"])).toBe("apply");
    expect(saveMode(ready, "dataapp", "app", [])).toBe("apply");
  });
  it("不能直接应用的空间、或不是报表 → 一律照旧存草稿", () => {
    expect(saveMode(blocked, "chart", "other", [])).toBe("draft");
    expect(saveMode(ready, "model", "finance", [])).toBe("draft");
  });
});

describe("读哪份", () => {
  it("在草稿里的读草稿，不在的读线上", () => {
    expect(readRef(ready, "d1", "chart", "monthly")).toBe("d1");
    expect(readRef(ready, "d1", "chart", "other")).toBeNull();
  });
  it("不能直接应用的空间、模型和数据集：有草稿就读草稿（和现在一样）", () => {
    expect(readRef(blocked, "d1", "chart", "other")).toBe("d1");
    expect(readRef(ready, "d1", "model", "x")).toBe("d1");
    expect(readRef(ready, null, "chart", "other")).toBeNull();
  });
});

describe("报表用到的模型", () => {
  it("图表看绑定；实例编号去掉环境后缀", () => {
    expect(reportModels("chart", { binding: { model: { id: "finance" } } })).toEqual(["finance"]);
    expect(reportModels("chart", { binding: { model: { id: "finance__1a2b3c4d" } } })).toEqual([
      "finance",
    ]);
    expect(modelCode("a__b")).toBe("a__b");
  });
  it("看板看内嵌图表；数据应用看不出来", () => {
    const board = {
      config: {
        charts: {
          k1: { binding: { model: { id: "m1" } } },
          k2: { binding: { model: { id: "m1" } } },
          k3: { binding: { model: { id: "m2" } } },
        },
      },
    };
    expect(reportModels("dashboard", board).sort()).toEqual(["m1", "m2"]);
    expect(reportModels("dataapp", { config: { html: "" } })).toEqual([]);
    expect(reportModels("chart", null)).toEqual([]);
  });
});

describe("用在看板上的确认", () => {
  it("没用在看板上不问；确认过 N 个之后不增加不再问，变多了再问", () => {
    expect(needsDashboardConfirm(0, null)).toBe(false);
    expect(needsDashboardConfirm(2, null)).toBe(true);
    expect(needsDashboardConfirm(2, 2)).toBe(false);
    expect(needsDashboardConfirm(3, 2)).toBe(true);
  });
  it("偏好按租户、空间、用户隔离", () => {
    expect(confirmKey("t", "s1", "u")).not.toBe(confirmKey("t", "s2", "u"));
    expect(confirmKey("t", "s", "u1")).not.toBe(confirmKey("t", "s", "u2"));
    expect(confirmKey("t1", "s", "u")).not.toBe(confirmKey("t2", "s", "u"));
  });
});

describe("应用接口的错误", () => {
  it("认得的错误码带参数", () => {
    const error = new ApiError("MODEL_DEPLOYING", "模型正在上线", 409, null, null, {
      models: ["finance"],
    });
    expect(applyErrorOf(error)).toEqual({
      code: "MODEL_DEPLOYING",
      message: "模型正在上线",
      params: { models: ["finance"] },
    });
  });
  it("别的错误不认", () => {
    expect(applyErrorOf(new ApiError("CONFLICT", "x", 409, null))).toBeNull();
    expect(applyErrorOf(new Error("x"))).toBeNull();
  });
});

describe("模型应用（P2b）：怎么存、读哪、确认框能不能点", () => {
  const models = applyStateOf(
    { apply_ready: true, apply_blocked_reason: null, model_apply_ready: true },
    { items: [{ kind: "model", code: "in_draft", name: "", status: "modified" }] },
  );
  it("能直接应用模型的空间：不在草稿里的模型读线上、写暂存；在草稿里的照旧草稿", () => {
    expect(modelSaveMode(models, "fin")).toBe("stash");
    expect(modelSaveMode(models, "in_draft")).toBe("draft");
    expect(readRef(models, "d1", "model", "fin")).toBeNull();
    expect(readRef(models, "d1", "model", "in_draft")).toBe("d1");
    expect(modelSaveMode(ready, "fin")).toBe("draft");
    expect(modelSaveMode(blocked, "fin")).toBe("draft");
  });
  it("数据集同模型（P2c-5）：不在草稿里就写暂存，草稿里有就照旧草稿", () => {
    const state = applyStateOf(
      { apply_ready: true, apply_blocked_reason: null, model_apply_ready: true },
      { items: [{ kind: "dataset", code: "in_draft", name: "", status: "modified" }] },
    );
    expect(datasetSaveMode(state, "sales")).toBe("stash");
    expect(datasetSaveMode(state, "in_draft")).toBe("draft");
    expect(datasetSaveMode(blocked, "sales")).toBe("draft");
  });
  it("有阻断项不能应用；只有“删了又建”时勾了确认才能", () => {
    const blocker = (kind: string) => ({ kind, message: "", paths: [] }) as never;
    expect(applyGate(null, false)).toEqual({ canApply: false, needsConfirm: false });
    expect(applyGate({ blockers: [] }, false)).toEqual({ canApply: true, needsConfirm: false });
    expect(applyGate({ blockers: [blocker("breaks_reports")] }, true).canApply).toBe(false);
    expect(applyGate({ blockers: [blocker("recreated")] }, false)).toEqual({
      canApply: false,
      needsConfirm: true,
    });
    expect(applyGate({ blockers: [blocker("recreated")] }, true).canApply).toBe(true);
    expect(
      applyGate({ blockers: [blocker("recreated"), blocker("row_policy")] }, true).canApply,
    ).toBe(false);
  });
  it("还在走的状态要接着问", () => {
    expect(
      ["queued", "building", "applied", "failed", "stale"].map((state) =>
        applyInFlight({ state } as never),
      ),
    ).toEqual([true, true, false, false, false]);
  });
});

describe("空间要求报表每次应用都确认", () => {
  it("设置来自仓库概览的保护设置；看板确认在这时不再“不再询问”", () => {
    expect(
      applyStateOf({ apply_ready: true, apply_blocked_reason: null }, null).alwaysConfirm,
    ).toBe(false);
    const always = applyStateOf(
      {
        apply_ready: true,
        apply_blocked_reason: null,
        protection: { always_confirm_reports: true } as never,
      },
      null,
    );
    expect(always.alwaysConfirm).toBe(true);
    expect(needsDashboardConfirm(3, 3)).toBe(false);
    expect(needsDashboardConfirm(3, 3, true)).toBe(true);
    expect(needsDashboardConfirm(0, null, true)).toBe(false);
  });
});

describe("提交审批（P2c-5）", () => {
  const blocker = (kind: string) => ({ kind, message: kind, paths: [] }) as never;
  it("提交审批时“需要平台管理员”不算阻断，别的照旧挡", () => {
    const admin = { blockers: [blocker("needs_admin")] };
    expect(applyGate(admin, false).canApply).toBe(false);
    expect(applyGate(admin, false, true).canApply).toBe(true);
    expect(
      applyGate({ blockers: [blocker("needs_admin"), blocker("row_policy")] }, false, true)
        .canApply,
    ).toBe(false);
    expect(onlyNeedsAdmin(admin)).toBe(true);
    expect(onlyNeedsAdmin({ blockers: [blocker("needs_admin"), blocker("row_policy")] })).toBe(
      false,
    );
    expect(onlyNeedsAdmin({ blockers: [] })).toBe(false);
  });
  it("编辑页找我的申请：等审批的优先；退回的只在我之后没再改过时才提", () => {
    const record = (id: string, state: string, by: string, at?: string) =>
      ({
        id,
        state,
        created_by: by,
        finished_at: at,
        resources: [{ kind: "model", code: "fin", op: "save" }],
      }) as never;
    const rows = [
      record("a", "returned", "me", "2026-11-06T10:00:00Z"),
      record("b", "pending_review", "other"),
    ];
    expect(requestFor(rows, "me", "model", "fin")?.id).toBe("a");
    expect(requestFor(rows, "me", "model", "fin", "2026-11-06T11:00:00Z")).toBeNull();
    expect(requestFor(rows, "me", "model", "other")).toBeNull();
    expect(
      requestFor([...rows, record("c", "pending_review", "me")], "me", "model", "fin")?.id,
    ).toBe("c");
  });
});

describe("工作流、表资产（P2c-6）：同模型，暂存 + 应用", () => {
  const state = applyStateOf(
    { apply_ready: true, apply_blocked_reason: null, model_apply_ready: true },
    { items: [{ kind: "workflow", code: "in_draft", name: "", status: "modified" }] },
  );
  it("不在草稿里写暂存、读线上；草稿里有的照旧草稿；不能直接应用时草稿", () => {
    expect(stashSaveMode(state, "workflow", "daily")).toBe("stash");
    expect(stashSaveMode(state, "table", "orders")).toBe("stash");
    expect(stashSaveMode(state, "workflow", "in_draft")).toBe("draft");
    expect(readRef(state, "d1", "workflow", "daily")).toBeNull();
    expect(readRef(state, "d1", "workflow", "in_draft")).toBe("d1");
    const blockedState = applyStateOf(
      { apply_ready: false, apply_blocked_reason: "受保护", model_apply_ready: false },
      null,
    );
    expect(stashSaveMode(blockedState, "workflow", "daily")).toBe("draft");
    expect(readRef(blockedState, "d1", "workflow", "daily")).toBe("d1");
  });
});

describe("开了审批的空间里的报表（P2c-6）：保存 = 提交审批，读线上", () => {
  const review = applyStateOf(
    {
      apply_ready: false,
      apply_blocked_reason: "受保护",
      model_apply_ready: false,
      review_required: true,
    },
    { items: [{ kind: "chart", code: "in_draft", name: "", status: "modified" }] },
  );
  it("不在草稿里的报表提交审批、读线上；草稿里有的照旧草稿；不是报表的不管", () => {
    expect(saveMode(review, "chart", "monthly", [])).toBe("request");
    expect(saveMode(review, "dashboard", "board", ["fin"])).toBe("request");
    expect(saveMode(review, "chart", "in_draft", [])).toBe("draft");
    expect(saveMode(review, "file", "a.md", [])).toBe("draft");
    expect(readRef(review, "d1", "chart", "monthly")).toBeNull();
    expect(readRef(review, "d1", "chart", "in_draft")).toBe("d1");
  });
});
