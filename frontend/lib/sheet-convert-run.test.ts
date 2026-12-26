import { describe, expect, it, vi } from "vitest";
import type {
  CodeApplyCheck,
  CodeApplyItem,
  CodeApplyRecord,
  DatasetColumn,
  DatasetSpec,
  UploadCommit,
  UploadJob,
} from "./contracts.gen";
import type { ConvertStage, ConvertTable } from "./sheet-convert";
import {
  importPayload,
  newTableItem,
  retypeTable,
  runTable,
  setColumnType,
  type ConvertDeps,
} from "./sheet-convert-run";

const columns: DatasetColumn[] = [
  { column: "c0", label: "日期", type: "date" },
  { column: "c1", label: "金额", type: "string" },
];

const online: DatasetSpec = {
  id: "fin_sales__1a2b3c4d",
  name: "Sales",
  table: "fin_sales",
  columns,
  primary_key: [],
  uploads: true,
} as DatasetSpec;

const rec = (id: string, state: CodeApplyRecord["state"], extra: Partial<CodeApplyRecord> = {}) =>
  ({
    id,
    state,
    base_commit: "b",
    created_at: "",
    created_by: "u",
    resources: [],
    ...extra,
  }) as CodeApplyRecord;

const job = (status: string, extra: Partial<UploadJob> = {}): UploadJob => ({
  job_id: "j1",
  status,
  dataset_id: online.id,
  ...extra,
});


function fake(
  over: Partial<{
    review: boolean;
    check: CodeApplyCheck;
    apply: CodeApplyRecord;
    applies: CodeApplyRecord[];
    table: DatasetSpec | null;
    definition: { definition: DatasetSpec; base: Record<string, string> } | null;
    jobs: UploadJob[];
    signal: AbortSignal;
  }> = {},
) {
  const applies = [...(over.applies ?? [])];
  const jobs = [...(over.jobs ?? [job("success", { rows_written: 3 })])];
  const calls: string[] = [];
  const deps: ConvertDeps = {
    review: over.review ?? false,
    check: vi.fn(async (item: CodeApplyItem) => {
      calls.push(`check:${item.code}`);
      return over.check ?? ({ check_id: "ck1", blockers: [] } as unknown as CodeApplyCheck);
    }),
    apply: vi.fn(async (item: CodeApplyItem, opts: { checkId: string; request: boolean }) => {
      calls.push(`apply:${item.code}:${opts.checkId}:${opts.request}`);
      return over.apply ?? rec("ap1", "queued");
    }),
    getApply: vi.fn(async (id: string) => {
      calls.push(`getApply:${id}`);
      const next = applies.shift();
      if (!next) throw new Error(`没预设 getApply ${id}`);
      return next;
    }),
    findTable: vi.fn(async (code: string) => {
      calls.push(`findTable:${code}`);
      return over.table === undefined ? online : over.table;
    }),
    readTable: vi.fn(async (code: string) => {
      calls.push(`readTable:${code}`);
      return over.definition === undefined
        ? { definition: online, base: { "tables/fin_sales/table.yaml": "blob1" } }
        : over.definition;
    }),
    upload: vi.fn(async (payload: UploadCommit) => {
      calls.push(`upload:${payload.dataset_id}:${payload.sheet}`);
      const next = jobs.shift();
      if (!next) throw new Error("没预设 upload");
      return next;
    }),
    getJob: vi.fn(async (id: string) => {
      calls.push(`getJob:${id}`);
      const next = jobs.shift();
      if (!next) throw new Error(`没预设 getJob ${id}`);
      return next;
    }),
    sleep: vi.fn(async (ms: number) => void calls.push(`sleep:${ms}`)),
    signal: over.signal,
  };
  const stages: [ConvertStage, Partial<ConvertTable>][] = [];
  const onStage = (stage: ConvertStage, patch: Partial<ConvertTable>) =>
    void stages.push([stage, patch]);
  return { deps, calls, stages, onStage };
}

const pending = (mode: ConvertTable["mode"] = "new"): ConvertTable => ({
  sheet: "Sheet1",
  code: "fin_sales",
  name: "Sales",
  mode,
  stage: "created_pending",
});

describe("newTableItem / importPayload / setColumnType", () => {
  it("新建表的应用项：列 + uploads、不带主键，基线为空，目录 = 编码", () => {
    expect(newTableItem({ code: "fin_sales", name: "Sales" }, columns)).toEqual({
      kind: "table",
      code: "fin_sales",
      op: "save",
      definition: {
        id: "fin_sales",
        name: "Sales",
        table: "",
        primary_key: [],
        columns,
        uploads: true,
      },
      base: {},
      directory: "fin_sales",
    });
  });

  it("导入：按线上表（实例编号）整表覆盖、existing，列的 label 是文件表头", () => {
    const table = { ...online, columns: [{ column: "amount", type: "decimal" }] } as DatasetSpec;
    expect(importPayload(table, "Sheet1")).toEqual({
      dataset_id: "fin_sales__1a2b3c4d",
      name: "Sales",
      table: "fin_sales",
      sheet: "Sheet1",
      primary_key: [],
      columns: [{ column: "amount", type: "decimal", label: "amount" }],
      mode: "full",
      existing: true,
    });
  });

  it("改类型：换成小数补默认精度，换走清掉；没变原样", () => {
    const d = { column: "a", type: "decimal", precision: 20, scale: 2 } as DatasetColumn;
    expect(setColumnType(d, "decimal")).toBe(d);
    expect(setColumnType(d, "string")).toEqual({
      column: "a",
      type: "string",
      precision: null,
      scale: null,
    });
    expect(setColumnType({ column: "b", type: "string" }, "decimal")).toEqual({
      column: "b",
      type: "decimal",
      precision: 38,
      scale: 6,
    });
  });
});

describe("runTable", () => {
  it("新建直通：检查 → 应用 → 等上线 → 导入 → 等作业 → done", async () => {
    const f = fake({
      applies: [rec("ap1", "building"), rec("ap1", "applied")],
      jobs: [job("queued"), job("running"), job("success", { rows_written: 3 })],
    });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "done", applyId: "ap1", jobId: "j1" });
    expect(f.calls).toEqual([
      "check:fin_sales",
      "apply:fin_sales:ck1:false",
      "sleep:2000",
      "getApply:ap1",
      "sleep:2000",
      "getApply:ap1",
      "findTable:fin_sales",
      "upload:fin_sales__1a2b3c4d:Sheet1",
      "sleep:1000",
      "getJob:j1",
      "sleep:1000",
      "getJob:j1",
    ]);
    expect(f.stages.map(([s]) => s)).toEqual(["applying", "importing", "done"]);
    expect(f.stages[0][1]).toEqual({ applyId: "ap1" });
    expect(f.stages[1][1]).toEqual({ jobId: "j1" });
  });

  it("应用接口直接回 applied 就不轮询", async () => {
    const f = fake({ apply: rec("ap1", "applied") });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out.stage).toBe("done");
    expect(f.calls.filter((c) => c.startsWith("getApply"))).toEqual([]);
  });

  it("审批空间：提交审批、记 requestId、停在 requested，不等", async () => {
    const f = fake({ review: true, apply: rec("rq1", "pending_review") });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "requested", requestId: "rq1" });
    expect(f.calls).toEqual(["check:fin_sales", "apply:fin_sales:ck1:true"]);
  });

  it("审批空间里“只差平台管理员”不算阻断（交给平台管理员批）", async () => {
    const f = fake({
      review: true,
      check: {
        check_id: "ck1",
        blockers: [{ kind: "needs_admin", message: "要平台管理员" }],
      } as unknown as CodeApplyCheck,
      apply: rec("rq1", "pending_review"),
    });
    expect((await runTable({ ...pending(), columns }, f.deps, f.onStage)).stage).toBe("requested");
  });

  it("有阻断项：停在这一张，原因是阻断项的话拼起来，不应用", async () => {
    const f = fake({
      check: {
        check_id: "ck1",
        blockers: [
          { kind: "conflict", message: "编码已被其他空间占用" },
          { kind: "needs_admin", message: "要平台管理员" },
        ],
      } as unknown as CodeApplyCheck,
    });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({
      stage: "failed",
      failure: "blocked",
      error: "编码已被其他空间占用；要平台管理员",
    });
    expect(f.calls).toEqual(["check:fin_sales"]);
  });

  it("应用失败：failed，带服务端原因；不导入", async () => {
    const f = fake({ applies: [rec("ap1", "failed", { error: "编译失败：列名重复" })] });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "failed", failure: "apply", error: "编译失败：列名重复" });
    expect(f.calls.some((c) => c.startsWith("upload"))).toBe(false);
  });

  it("应用过期没给原因：原因写状态", async () => {
    const f = fake({ apply: rec("ap1", "stale") });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "failed", failure: "apply", error: "stale" });
  });

  it("导入失败 / 跳过：failed，带作业的原因", async () => {
    for (const status of ["failed", "skipped"]) {
      const f = fake({
        apply: rec("ap1", "applied"),
        jobs: [
          job("queued"),
          job(status, { error: status === "failed" ? "第 3 行日期不对" : null }),
        ],
      });
      const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
      expect(out).toMatchObject({
        stage: "failed",
        failure: "import",
        error: status === "failed" ? "第 3 行日期不对" : "skipped",
      });
    }
  });

  it("上线后找不到这张表：failed missing，不上传", async () => {
    const f = fake({ apply: rec("ap1", "applied"), table: null });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "failed", failure: "missing" });
    expect(f.calls.some((c) => c.startsWith("upload"))).toBe(false);
  });

  it("接口报错：failed error，原因是报错原文", async () => {
    const f = fake();
    f.deps.check = vi.fn(async () => {
      throw new Error("网络断了");
    });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "failed", failure: "error", error: "网络断了" });
  });

  it("表建好后导入接口报错：failed import（表已经在了），不是笼统的 error", async () => {
    const f = fake({ applies: [rec("ap1", "applied")] });
    f.deps.upload = vi.fn(async () => {
      throw new Error("复制失败：来源表读不到");
    });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({
      stage: "failed",
      failure: "import",
      error: "复制失败：来源表读不到",
    });
  });

  it("覆盖：跳过建表，直接导入", async () => {
    const f = fake();
    const out = await runTable(pending("overwrite"), f.deps, f.onStage);
    expect(out.stage).toBe("done");
    expect(f.calls).toEqual(["findTable:fin_sales", "upload:fin_sales__1a2b3c4d:Sheet1"]);
  });

  it("新建但没有列（刷新后从 created_pending 续）、表也没建出来：failed interrupted，不上传", async () => {
    const f = fake({ table: null });
    const out = await runTable(pending(), f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "failed", failure: "interrupted" });
    expect(f.calls).toEqual(["findTable:fin_sales"]);
  });

  it("新建从 created_pending 续、表其实已经建好（应用回来前被取消）：接着导入，不让人重转出第二张", async () => {
    const f = fake();
    const out = await runTable(pending(), f.deps, f.onStage);
    expect(out.stage).toBe("done");
    expect(f.calls).toEqual([
      "findTable:fin_sales",
      "findTable:fin_sales",
      "upload:fin_sales__1a2b3c4d:Sheet1",
    ]);
  });

  it("作业被取消（cancelled）或不认识的终态：按导入失败结束，不一直轮询", async () => {
    for (const status of ["cancelled", "weird"]) {
      const f = fake({ jobs: [job("running"), job(status, { error: null })] });
      const out = await runTable(pending("overwrite"), f.deps, f.onStage);
      expect(out).toMatchObject({ stage: "failed", failure: "import", error: status });
    }
  });
});

describe("runTable 从记录续跑", () => {
  it("requested + 还在等审批：原样返回", async () => {
    const f = fake({ applies: [rec("rq1", "pending_review")] });
    const out = await runTable(
      { ...pending(), stage: "requested", requestId: "rq1" },
      f.deps,
      f.onStage,
    );
    expect(out).toMatchObject({ stage: "requested", requestId: "rq1" });
    expect(f.calls).toEqual(["getApply:rq1"]);
    expect(f.stages).toEqual([]);
  });

  it("requested + 批准了：按 result_id 接着等那次应用，再导入", async () => {
    const f = fake({
      applies: [rec("rq1", "approved", { result_id: "ap9" }), rec("ap9", "applied")],
    });
    const out = await runTable(
      { ...pending(), stage: "requested", requestId: "rq1" },
      f.deps,
      f.onStage,
    );
    expect(out).toMatchObject({ stage: "done", requestId: "rq1", applyId: "ap9" });
    expect(f.calls.slice(0, 2)).toEqual(["getApply:rq1", "getApply:ap9"]);
  });

  it("requested + 退回 / 撤回：failed，带审批人的原因", async () => {
    const f = fake({ applies: [rec("rq1", "returned", { error: "列名不对" })] });
    const out = await runTable(
      { ...pending(), stage: "requested", requestId: "rq1" },
      f.deps,
      f.onStage,
    );
    expect(out).toMatchObject({ stage: "failed", failure: "returned", error: "列名不对" });

    const g = fake({ applies: [rec("rq1", "withdrawn")] });
    const out2 = await runTable(
      { ...pending(), stage: "requested", requestId: "rq1" },
      g.deps,
      g.onStage,
    );
    expect(out2).toMatchObject({ stage: "failed", failure: "withdrawn" });
  });

  it("applying：接着轮询应用", async () => {
    const f = fake({ applies: [rec("ap1", "queued"), rec("ap1", "applied")] });
    const out = await runTable(
      { ...pending(), stage: "applying", applyId: "ap1" },
      f.deps,
      f.onStage,
    );
    expect(out.stage).toBe("done");
    expect(f.calls.slice(0, 3)).toEqual(["getApply:ap1", "sleep:2000", "getApply:ap1"]);
  });

  it("importing：接着轮询作业，不重新上传", async () => {
    const f = fake({ jobs: [job("running"), job("success")] });
    const out = await runTable(
      { ...pending(), stage: "importing", jobId: "j1" },
      f.deps,
      f.onStage,
    );
    expect(out.stage).toBe("done");
    expect(f.calls).toEqual(["getJob:j1", "sleep:1000", "getJob:j1"]);
  });

  it("done / failed：不动", async () => {
    for (const stage of ["done", "failed"] as const) {
      const f = fake();
      const table = { ...pending(), stage };
      expect(await runTable(table, f.deps, f.onStage)).toEqual(table);
      expect(f.calls).toEqual([]);
    }
  });
});

describe("取消", () => {
  it("轮询中取消：停下，不改成失败，记录停在原来的 stage", async () => {
    const controller = new AbortController();
    const f = fake({ signal: controller.signal, applies: [rec("ap1", "building")] });
    f.deps.sleep = vi.fn(async () => controller.abort());
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "applying", applyId: "ap1" });
    expect(out.failure).toBeUndefined();
    expect(f.stages.map(([s]) => s)).toEqual(["applying"]);
  });

  it("应用接口回来时已经取消了：编号照样记下（下次按它续），不往下走", async () => {
    const controller = new AbortController();
    const f = fake({ signal: controller.signal });
    f.deps.apply = vi.fn(async () => {
      controller.abort();
      return rec("ap1", "queued");
    });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "applying", applyId: "ap1" });
    expect(f.calls).not.toContain("getApply:ap1");
  });

  it("审批申请回来时已经取消了：申请编号照样记下", async () => {
    const controller = new AbortController();
    const f = fake({ signal: controller.signal, review: true });
    f.deps.apply = vi.fn(async () => {
      controller.abort();
      return rec("rq1", "pending_review");
    });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "requested", requestId: "rq1" });
  });

  it("上传接口回来时已经取消了：作业编号照样记下，不轮询", async () => {
    const controller = new AbortController();
    const f = fake({ signal: controller.signal });
    f.deps.upload = vi.fn(async () => {
      controller.abort();
      return job("queued");
    });
    const out = await runTable(pending("overwrite"), f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "importing", jobId: "j1" });
    expect(f.deps.getJob).not.toHaveBeenCalled();
  });

  it("取消导致的接口报错也不算失败", async () => {
    const controller = new AbortController();
    const f = fake({ signal: controller.signal });
    f.deps.check = vi.fn(async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out.stage).toBe("created_pending");
    expect(f.stages).toEqual([]);
  });

  it("一开始就取消了：什么都不调", async () => {
    const controller = new AbortController();
    controller.abort();
    const f = fake({ signal: controller.signal });
    const out = await runTable({ ...pending(), columns }, f.deps, f.onStage);
    expect(out.stage).toBe("created_pending");
    expect(f.calls).toEqual([]);
  });
});

describe("retypeTable", () => {
  const done: ConvertTable = { ...pending(), stage: "done", applyId: "ap0", jobId: "j0" };

  it("读线上定义和基线 → 只改类型 → 检查 / 应用 → 上线后重新导入", async () => {
    const f = fake({ apply: rec("ap2", "applied") });
    const out = await retypeTable(done, { c1: "decimal" }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "done", applyId: "ap2", jobId: "j1" });
    expect(f.calls.slice(0, 3)).toEqual([
      "readTable:fin_sales",
      "check:fin_sales",
      "apply:fin_sales:ck1:false",
    ]);
    const item = vi.mocked(f.deps.check).mock.calls[0][0];
    expect(item).toEqual({
      kind: "table",
      code: "fin_sales",
      op: "save",
      definition: {
        ...online,
        columns: [columns[0], { ...columns[1], type: "decimal", precision: 38, scale: 6 }],
      },
      base: { "tables/fin_sales/table.yaml": "blob1" },
    });

    expect(f.stages[0]).toEqual([
      "created_pending",
      {
        mode: "retype",
        applyId: undefined,
        requestId: undefined,
        jobId: undefined,
        failure: undefined,
        error: undefined,
      },
    ]);
  });

  it("审批空间：停在 requested，批准后续跑照样重新导入", async () => {
    const f = fake({ review: true, apply: rec("rq2", "pending_review") });
    const out = await retypeTable(done, { c1: "decimal" }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "requested", requestId: "rq2", jobId: undefined });
  });

  it("改类型记成 retype；从 created_pending 续跑（还没拿到任何编号）不导入，记 interrupted", async () => {
    const f = fake({ apply: rec("ap2", "applied") });
    await retypeTable(done, { c1: "decimal" }, f.deps, f.onStage);
    expect(f.stages[0][1]).toMatchObject({ mode: "retype" });

    const g = fake();
    const out = await runTable(
      { ...done, ...f.stages[0][1], stage: "created_pending" },
      g.deps,
      g.onStage,
    );
    expect(out).toMatchObject({ stage: "failed", failure: "interrupted" });
    expect(g.deps.upload).not.toHaveBeenCalled();
  });

  it("上线后重新导入按新定义（新类型）的列导入", async () => {
    const retyped = {
      ...online,
      columns: [columns[0], { ...columns[1], type: "decimal", precision: 38, scale: 6 }],
    } as DatasetSpec;
    const f = fake({ apply: rec("ap2", "applied"), table: retyped });
    const out = await retypeTable(done, { c1: "decimal" }, f.deps, f.onStage);
    expect(out.stage).toBe("done");
    const payload = vi.mocked(f.deps.upload).mock.calls[0][0];
    expect(payload.columns.find((c) => c.column === "c1")?.type).toBe("decimal");
  });

  it("线上没有这张表的定义：failed missing", async () => {
    const f = fake({ definition: null });
    const out = await retypeTable(done, { c1: "decimal" }, f.deps, f.onStage);
    expect(out).toMatchObject({ stage: "failed", failure: "missing" });
    expect(f.calls).toEqual(["readTable:fin_sales"]);
  });
});
