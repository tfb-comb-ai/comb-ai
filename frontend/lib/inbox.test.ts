import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "./api";
import { reportId } from "./code-change";
import type { InboxNotice, InboxTodo } from "./contracts.gen";
import { groupBySpace, noticePath, todoPath } from "./inbox";

const todo = (more: Partial<InboxTodo>): InboxTodo => ({
  kind: "returned",
  source: "apply",
  id: "x",
  space_id: "s1",
  at: "2026-01-01T00:00:00Z",
  ...more,
});

afterEach(() => vi.restoreAllMocks());

describe("待处理：分组", () => {
  it("当前空间在最前，其余保持最近的在前，平台的单独一组", () => {
    const items = [
      todo({ id: "1", space_id: "s2" }),
      todo({ id: "2", space_id: null, kind: "sso_pending" }),
      todo({ id: "3", space_id: "s1" }),
      todo({ id: "4", space_id: "s2" }),
    ];
    expect(groupBySpace(items, "s1").map(([id, rows]) => [id, rows.map((r) => r.id)])).toEqual([
      ["s1", ["3"]],
      ["s2", ["1", "4"]],
      [null, ["2"]],
    ]);
  });
});

describe("待处理：点了去哪", () => {
  it("被退回 / 失败的应用去那份资源的编辑页", async () => {
    const path = (kind: string, code: string) => todoPath(todo({ resources: [{ kind, code }] }));
    expect(await path("model", "finance")).toBe("/models/edit?id=finance");
    expect(await path("dataset", "sales")).toBe("/admin/collections/edit?id=sales");
    expect(await path("script", "clean")).toBe("/code");
    expect(await path("chart", "收入")).toBe(
      `/reports?file=${await reportId("s1", "chart", "收入")}`,
    );
  });

  it("工作流、数据表按空间对出实例编号，对不上用编码", async () => {
    vi.spyOn(api, "get").mockResolvedValue([
      { id: "daily", space_id: "s2" },
      { id: "daily__0123abcd", space_id: "s1" },
    ]);
    expect(await todoPath(todo({ resources: [{ kind: "workflow", code: "daily" }] }))).toBe(
      "/workflows/edit?id=daily__0123abcd",
    );
    expect(await todoPath(todo({ resources: [{ kind: "table", code: "new" }] }))).toBe(
      "/admin/datasets/edit?id=new",
    );
  });

  it("被退回的发布申请：是我现在的草稿就去编辑页，不是就去代码页打开那个变更", async () => {
    const draft = (items: object[]) =>
      vi.spyOn(api, "get").mockResolvedValue({ id: "c1", items } as never);
    const returned = todo({ source: "publish", id: "c1" });
    draft([{ kind: "model", code: "finance", status: "modified" }]);
    expect(await todoPath(returned)).toBe("/models/edit?id=finance");
    draft([{ kind: "chart", code: "新图", status: "added" }]);
    expect(await todoPath(returned)).toBe("/reports");
    expect(await todoPath({ ...returned, id: "c2" })).toBe("/code?change=c2");
  });

  it("上线失败去代码页，管理员那两类去各自的处理页", async () => {
    expect(await todoPath(todo({ kind: "failed", source: "publish" }))).toBe("/code");
    expect(await todoPath(todo({ kind: "import_data", source: null }))).toBe("/data-factory");
    expect(await todoPath(todo({ kind: "sso_pending", source: null, space_id: null }))).toBe(
      "/admin/providers",
    );
  });

  it("权限表停更去规则所在空间的数据权限页", async () => {
    const stale = todo({ kind: "row_policy_stale", source: null, space_id: "s9", stale: "stale" });
    expect(await todoPath(stale)).toBe("/settings?scope=spaces&section=row-policy&targetSpace=s9");
  });
});

describe("通知：点了去哪", () => {
  const notice = (more: Partial<InboxNotice>): InboxNotice => ({
    id: "n",
    kind: "live",
    source: "deployment",
    ref_id: "d1",
    space_id: "s1",
    read: false,
    at: "2026-01-01T00:00:00Z",
    ...more,
  });

  it("点得出是哪份资源的去它的编辑页，整单的去代码页，导入的数据去数据工厂", async () => {
    const resources = [{ kind: "model", code: "finance" }];
    expect(await noticePath(notice({ source: "apply", resources }))).toBe(
      "/models/edit?id=finance",
    );
    expect(await noticePath(notice({ kind: "live_failed" }))).toBe("/code");
    expect(await noticePath(notice({ source: "data", kind: "data_applied" }))).toBe(
      "/data-factory",
    );
  });

  it("变更：批准的打开那个变更，退回的是我现在的草稿就去编辑页", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({
      id: "c1",
      items: [{ kind: "model", code: "finance", status: "modified" }],
    } as never);
    const change = { source: "change", ref_id: "c1" } as const;
    expect(await noticePath(notice({ ...change, kind: "approved" }))).toBe("/code?change=c1");
    expect(get).not.toHaveBeenCalled();
    expect(await noticePath(notice({ ...change, kind: "returned" }))).toBe(
      "/models/edit?id=finance",
    );
  });
});
