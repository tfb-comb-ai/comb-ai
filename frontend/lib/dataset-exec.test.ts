import { describe, expect, it } from "vitest";

import { canDataset } from "./dataset-exec";

describe("数据集执行看空间权限（数据集执行下放到空间权限）", () => {
  it("平台管理员都行", () => {
    expect(canDataset("admin", [], "run")).toBe(true);
  });
  it("空间里有对应权限就行，没有就不行", () => {
    expect(canDataset("viewer", ["datasets.preview"], "preview")).toBe(true);
    expect(canDataset("viewer", ["datasets.preview"], "run")).toBe(false);
    expect(canDataset("viewer", ["datasets.schedule"], "schedule")).toBe(true);
    expect(canDataset("viewer", undefined, "publish")).toBe(false);
  });
  it("能运行就能预览（和后端同一条）", () => {
    expect(canDataset("viewer", ["datasets.run"], "preview")).toBe(true);
  });
});
