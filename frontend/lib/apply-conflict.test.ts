import { afterEach, describe, expect, it, vi } from "vitest";

import { api, ApiError } from "./api";
import { isApplyConflict, loadConflict, rebaseItem } from "./apply-conflict";
import type { CodeApplyItem, CodeResourceDocument } from "./contracts.gen";

const live = {
  kind: "model",
  code: "orders",
  name: "订单",
  directory: "models/orders",
  definition: { name: "订单" },
  files: { "model.yml": "theirs" },
  issues: [],
} as unknown as CodeResourceDocument;

const mine: CodeApplyItem = {
  kind: "model",
  code: "orders",
  op: "save",
  definition: { name: "订单（我的）" },
  base: { "model.yml": "old" },
};

afterEach(() => vi.restoreAllMocks());

describe("isApplyConflict", () => {
  it("只认 EDIT_CONFLICT", () => {
    expect(isApplyConflict(new ApiError("EDIT_CONFLICT", "x", 409, null))).toBe(true);
    expect(isApplyConflict(new ApiError("CHECK_STALE", "x", 409, null))).toBe(false);
    expect(isApplyConflict(new Error("EDIT_CONFLICT"))).toBe(false);
  });
});

describe("rebaseItem", () => {
  it("内容不变，基线换成线上的文件", () => {
    const next = rebaseItem(mine, live);
    expect(next.definition).toEqual(mine.definition);
    expect(next.base).toEqual({ "model.yml": "theirs" });
    expect(next.base).not.toBe(live.files);
    expect(next.directory).toBeUndefined();
  });
  it("线上被删了：按新建，带目录", () => {
    const next = rebaseItem(mine, null);
    expect(next.base).toEqual({});
    expect(next.directory).toBe("orders");
    expect(rebaseItem({ ...mine, directory: "x/orders" }, null).directory).toBe("x/orders");
  });
});

describe("loadConflict", () => {
  it("读线上那一份和最近一次生效的人（跳过没生效的）", async () => {
    const get = vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.includes("/activity"))
        return [
          { at: "t2", created_by: "u2", created_by_name: "李四", apply: { state: "failed" } },
          { at: "t1", created_by: "u1", created_by_name: "张三", apply: { state: "applied" } },
        ];
      return live;
    });
    const found = await loadConflict("s1", mine);
    expect(found).toEqual({ live, by: "张三", at: "t1" });
    expect(get.mock.calls.some(([p]) => String(p).includes("kind=model&code=orders"))).toBe(true);
  });
  it("活动记录读不到不影响；线上 404 = 被删了", async () => {
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.includes("/activity")) throw new ApiError("FORBIDDEN", "x", 403, null);
      throw new ApiError("NOT_FOUND", "x", 404, null);
    });
    expect(await loadConflict("s1", mine)).toEqual({ live: null, by: "", at: "" });
  });
});
