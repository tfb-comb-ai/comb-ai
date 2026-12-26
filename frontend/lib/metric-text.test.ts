import { describe, expect, it } from "vitest";

import { actingLabel } from "./metric-text";

describe("actingLabel：代管来自原负责人的上级链", () => {
  it("直属上级、第 N 级上级、空间管理者、租户管理员", () => {
    expect(actingLabel({ acting_level: "manager", acting_depth: 1 })).toBe("原负责人的直属上级");
    expect(actingLabel({ acting_level: "manager", acting_depth: 3 })).toBe("原负责人的第 3 级上级");
    expect(actingLabel({ acting_level: "space" })).toBe("空间管理者");
    expect(actingLabel({ acting_level: "admin" })).toBe("租户管理员");
    expect(actingLabel({ acting_level: null })).toBe("");
  });
});
