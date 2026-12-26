import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "./api";
import type { DatasetSpec, MyTable, SpaceSummary, UploadCommit } from "./contracts.gen";
import { NO_APPLY } from "./code-apply";
import {
  copyDeps,
  copyPlan,
  copyTargets,
  deleteMyTable,
  groupMyTables,
  isStale,
  lastUsedOf,
  myTableActions,
  nameTaken,
  notesOf,
  retryImport,
  saveTableNotes,
  withNotes,
  type DeleteDeps,
} from "./my-tables";
import type { ConvertTable } from "./sheet-convert";

const table = (id: string, extra: Partial<MyTable> = {}): MyTable => ({
  id,
  name: id,
  space_id: "p1",
  space_name: "我的空间",
  space_kind: "personal",
  rows: 3,
  uploaded_at: null,
  last_used_at: null,
  ...extra,
});

const space = (id: string, extra: Partial<SpaceSummary> = {}): SpaceSummary =>
  ({
    id,
    name: id,
    code: id,
    kind: "team",
    archived: false,
    owner_id: "o",
    permissions: ["tables.create", "code.edit"],
    ...extra,
  }) as SpaceSummary;

describe("groupMyTables", () => {
  it("个人空间在前、团队空间按名字，组内保持服务端顺序", () => {
    const groups = groupMyTables([
      table("b", { space_id: "t2", space_name: "乙队", space_kind: "team" }),
      table("a"),
      table("c", { space_id: "t1", space_name: "甲队", space_kind: "team" }),
      table("d", { space_id: "t2", space_name: "乙队", space_kind: "team" }),
    ]);
    expect(groups.map((g) => g.spaceId)).toEqual(["p1", "t1", "t2"]);
    expect(groups[2]!.tables.map((t) => t.id)).toEqual(["b", "d"]);
  });

  it("关键字按表名和空间名筛，没对上的组不出现", () => {
    const tables = [
      table("销售明细"),
      table("门店", { space_id: "t1", space_name: "华东团队", space_kind: "team" }),
    ];
    expect(groupMyTables(tables, "销售").map((g) => g.spaceId)).toEqual(["p1"]);
    expect(groupMyTables(tables, "华东").map((g) => g.tables[0]!.id)).toEqual(["门店"]);
    expect(groupMyTables(tables, "没有")).toEqual([]);
  });
});

describe("myTableActions", () => {
  it("个人空间的表能复制，团队空间的表给访问权限", () => {
    expect(myTableActions({ space_kind: "personal" })).toEqual({ copy: true, access: false });
    expect(myTableActions({ space_kind: "team" })).toEqual({ copy: false, access: true });
    expect(myTableActions({ space_kind: null })).toEqual({ copy: false, access: false });
  });
});

describe("copyTargets", () => {
  it("只列能建表的团队空间：个人空间、归档的、没有新建表资产或仓库编辑的都不列", () => {
    const spaces = [
      space("team"),
      space("mine", { kind: "personal" }),
      space("old", { archived: true }),
      space("noCreate", { permissions: ["code.edit"] }),
      space("noCode", { permissions: ["tables.create"] }),
      space("adminOnly", { via_admin: true }),
    ];
    expect(copyTargets(spaces, false).map((s) => s.id)).toEqual(["team"]);
    expect(copyTargets(spaces, true).map((s) => s.id)).toEqual(["team", "noCreate", "noCode"]);
  });
});

describe("copyPlan", () => {
  const source = {
    name: "销售明细",
    columns: [
      { column: "c0", label: "日期", type: "date" as const },
      { column: "c1", label: "金额", type: "decimal" as const, precision: 18, scale: 2 },
    ],
  };

  it("列原样照抄（是副本，不是同一个对象）", () => {
    const plan = copyPlan(source, new Set());
    expect(plan.name).toBe("销售明细");
    expect(plan.columns).toEqual(source.columns);
    expect(plan.columns[0]).not.toBe(source.columns[0]);
  });

  it("目标空间里有同名的上传表就加 (2)", () => {
    expect(copyPlan(source, new Set(["销售明细"])).name).toBe("销售明细 (2)");
  });

  it("用户改过的名字原样用（同名由界面提示）", () => {
    expect(copyPlan(source, new Set(["销售明细"]), " 华东销售 ").name).toBe("华东销售");
    expect(nameTaken("销售明细", new Set(["销售明细"]))).toBe(true);
    expect(nameTaken("华东销售", new Set(["销售明细"]))).toBe(false);
  });
});

describe("copyDeps", () => {
  afterEach(() => vi.restoreAllMocks());

  it("导入那一步换成让服务端从源表复制进刚建好的表（按实例编号）", async () => {
    const post = vi
      .spyOn(api, "post")
      .mockResolvedValue({ job_id: "j", status: "queued", dataset_id: "fin_x__1a2b3c4d" });
    const deps = copyDeps({ sourceId: "src__1a2b3c4d", spaceId: "s", review: false });
    const payload = { dataset_id: "fin_x__1a2b3c4d" } as UploadCommit;
    await deps.upload(payload);
    expect(post).toHaveBeenCalledWith(
      "/uploads/from-table",
      { source: "src__1a2b3c4d", target: "fin_x__1a2b3c4d", mode: "full" },
      undefined,
    );
  });

  it("其余接口和转成数据表一样（找表按空间 + 编码）", async () => {
    vi.spyOn(api, "get").mockResolvedValue([
      { id: "fin_x__1a2b3c4d", space_id: "s", name: "x" },
      { id: "fin_x__9f8e7d6c", space_id: "other", name: "x" },
    ] as DatasetSpec[]);
    const deps = copyDeps({ sourceId: "src", spaceId: "s", review: true });
    expect(deps.review).toBe(true);
    expect((await deps.findTable("fin_x"))?.id).toBe("fin_x__1a2b3c4d");
  });
});

describe("retryImport", () => {
  const row = (extra: Partial<ConvertTable>): ConvertTable => ({
    sheet: "",
    code: "team_sales",
    name: "销售明细",
    mode: "new",
    stage: "failed",
    ...extra,
  });

  it("停在导入这一步（表已经建好）：重试只把数据导进同一张表，按覆盖走、不另建", () => {
    expect(retryImport(row({ failure: "import", error: "复制失败" }))).toEqual({
      sheet: "",
      code: "team_sales",
      name: "销售明细",
      mode: "overwrite",
      stage: "created_pending",
    });
  });

  it("别的失败、还在走、已完成、没有记录：不算重试导入（照常新建 / 接着走）", () => {
    expect(retryImport(row({ failure: "blocked" }))).toBeNull();
    expect(retryImport(row({ failure: "error" }))).toBeNull();
    expect(retryImport(row({ stage: "importing", failure: "import" }))).toBeNull();
    expect(retryImport(row({ stage: "done" }))).toBeNull();
    expect(retryImport(undefined)).toBeNull();
  });
});

describe("很久没用了", () => {
  const now = Date.parse("2026-12-02T00:00:00Z");
  const daysAgo = (n: number) => new Date(now - n * 86_400_000).toISOString();

  it("最近使用超过 90 天才标，正好 90 天不标", () => {
    expect(isStale(table("a", { last_used_at: daysAgo(91) }), now)).toBe(true);
    expect(isStale(table("a", { last_used_at: daysAgo(90) }), now)).toBe(false);
    expect(isStale(table("a", { last_used_at: daysAgo(3) }), now)).toBe(false);
  });

  it("没记过最近使用就按最近上传算；最近使用比上传新时以最近使用为准", () => {
    expect(isStale(table("a", { uploaded_at: daysAgo(120) }), now)).toBe(true);
    expect(isStale(table("a", { uploaded_at: daysAgo(120), last_used_at: daysAgo(5) }), now)).toBe(
      false,
    );
    expect(lastUsedOf(table("a", { uploaded_at: "u", last_used_at: "l" }))).toBe("l");
    expect(lastUsedOf(table("a", { uploaded_at: "u" }))).toBe("u");
  });

  it("两样都没有、或时间读不懂：不标（说不清是不是没用）", () => {
    expect(isStale(table("a"), now)).toBe(false);
    expect(isStale(table("a", { last_used_at: "不是时间" }), now)).toBe(false);
  });
});

describe("deleteMyTable", () => {
  const deps = (over: Partial<DeleteDeps> = {}): DeleteDeps & { calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      inRepo: async () => true,
      applyState: async () => ({ ...NO_APPLY, modelReady: true }),
      apply: async (args) => {
        calls.push(`apply:${args.spaceId}:${args.code}:${args.review}`);
        return { state: "queued" } as never;
      },
      legacyDelete: async (id) => calls.push(`legacy:${id}`),
      ...over,
    };
  };

  it("仓库里的表走应用确认框 op:delete，编码去掉实例后缀", async () => {
    const d = deps();
    expect(await deleteMyTable(table("fin_x__1a2b3c4d"), d)).toBe("applied");
    expect(d.calls).toEqual(["apply:p1:fin_x:false"]);
  });

  it("开了审批的空间：提交审批", async () => {
    const d = deps({
      applyState: async () => ({ ...NO_APPLY, review: true }),
      apply: async () => ({ state: "pending_review" }) as never,
    });
    expect(await deleteMyTable(table("t"), d)).toBe("requested");
  });

  it("只能在草稿里改的空间不在这里删", async () => {
    const d = deps({ applyState: async () => NO_APPLY });
    expect(await deleteMyTable(table("t"), d)).toBe("draft_only");
    expect(d.calls).toEqual([]);
  });

  it("还没纳入仓库的老表、平台级表：直接删（进回收站）", async () => {
    const old = deps({ inRepo: async () => false });
    expect(await deleteMyTable(table("t"), old)).toBe("legacy");
    expect(old.calls).toEqual(["legacy:t"]);
    const platform = deps();
    expect(await deleteMyTable(table("p", { space_id: null }), platform)).toBe("legacy");
    expect(platform.calls).toEqual(["legacy:p"]);
  });
});

describe("详情页的说明（withNotes / saveTableNotes）", () => {
  const spec = {
    id: "shops",
    name: "门店",
    description: "",
    primary_key: ["id"],
    columns: [
      { column: "id", label: "编号", type: "string", nullable: false },
      { column: "status", label: "", type: "integer" },
    ],
    uploads: true,
  } as unknown as DatasetSpec;

  it("只动说明：列名、类型、主键原样；别名去掉空值、空列不留；不存在的列丢掉", () => {
    const notes = notesOf(spec);
    notes.description = " 本地文件上传: 工作簿1.xlsx ";
    notes.knowledge = "门店主数据";
    notes.columns.status = { label: "状态", description: "0 关店" };
    notes.valueLabels = {
      status: { "0": "已关店", " ": "x", "1": " 营业 " },
      id: {},
      gone: { a: "b" },
    };
    const next = withNotes(spec as unknown as Record<string, unknown>, notes);
    expect(next).toMatchObject({
      description: "本地文件上传: 工作簿1.xlsx",
      knowledge: "门店主数据",
      value_labels: { status: { "0": "已关店", "1": "营业" } },
      primary_key: ["id"],
      uploads: true,
    });
    expect(next.columns).toEqual([
      { column: "id", label: "编号", description: "", type: "string", nullable: false },
      { column: "status", label: "状态", description: "0 关店", type: "integer" },
    ]);
  });

  it("走应用确认框 op:save；老表、只能存草稿的空间不在这里改", async () => {
    const calls: Record<string, unknown>[] = [];
    const deps: DeleteDeps = {
      inRepo: async () => true,
      applyState: async () => ({ ...NO_APPLY, modelReady: true }),
      apply: async (args) => {
        calls.push(args.edit!({ columns: [] }));
        return { state: "pending_review" } as never;
      },
      legacyDelete: async () => {
        throw new Error("不该删");
      },
    };
    const notes = { ...notesOf(spec), knowledge: "k" };
    expect(await saveTableNotes(table("shops__1a2b3c4d"), notes, deps)).toBe("requested");
    expect(calls[0]).toMatchObject({ knowledge: "k" });
    expect(await saveTableNotes(table("x"), notes, { ...deps, inRepo: async () => false })).toBe(
      "legacy",
    );
    expect(
      await saveTableNotes(table("x"), notes, {
        ...deps,
        applyState: async () => ({ ...NO_APPLY }),
      }),
    ).toBe("draft_only");
  });
});
