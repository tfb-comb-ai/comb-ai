import { describe, expect, it } from "vitest";

import { currentSpaceFirst, spaceSuffix } from "./model-space";

describe("取数时只列当前空间的模型", () => {
  it("只留当前空间的和平台模型，当前空间的在前", () => {
    const list = [
      { id: "b1", space_id: "B", space_name: "乙" },
      { id: "p", space_id: null },
      { id: "a1", space_id: "A", space_name: "甲" },
      { id: "b2", space_id: "B", space_name: "乙" },
    ];
    expect(currentSpaceFirst(list, "A").map((m) => m.id)).toEqual(["a1", "p"]);
  });
  it("空间里的模型标空间名，平台模型不标", () => {
    expect(spaceSuffix({ space_id: "A", space_name: "甲" })).toBe("（甲）");
    expect(spaceSuffix({ space_id: null })).toBe("");
  });
});
