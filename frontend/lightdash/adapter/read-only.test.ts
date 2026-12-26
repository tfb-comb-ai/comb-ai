import { describe, expect, it } from "vitest";

import { readOnlyRules } from "./read-only";

describe("只读的报表外壳", () => {
  it("只留查看和导出：编辑、新建、删除、管理一律去掉（页头的编辑 / 复制 / 移动 / 删除 / 版本历史跟着不出现）", () => {
    const conditions = { projectUuid: "s1" };
    const rules = [
      { action: "view", subject: "Dashboard", conditions },
      { action: "manage", subject: "Dashboard", conditions },
      { action: "create", subject: "SavedChart", conditions },
      { action: "delete", subject: "Dashboard", conditions },
      { action: "manage", subject: "ExportCsv", conditions },
      { action: "manage", subject: "Explore", conditions },
      { action: ["view", "manage"], subject: "SavedChart", conditions },
      { action: ["view"], subject: "Space", conditions },
      { action: "manage", subject: ["ExportCsv", "Dashboard"], conditions },
    ];
    expect(readOnlyRules(rules)).toEqual([
      { action: "view", subject: "Dashboard", conditions },
      { action: "manage", subject: "ExportCsv", conditions },
      { action: ["view"], subject: "Space", conditions },
    ]);
  });
});
