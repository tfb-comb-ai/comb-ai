import { describe, expect, it } from "vitest";

import { ApiError } from "./api";
import { goneMessage, isModelGone } from "./model-gone";

const failed = (status: number, params?: Record<string, unknown>) =>
  new ApiError("INVALID_QUERY", "该语义模型尚未发布或不可访问", status, null, null, params);

describe("isModelGone", () => {
  it("只认平台给的“模型 / 视图用不了”", () => {
    expect(isModelGone(failed(422, { reason: "source_unavailable" }))).toBe(true);
    expect(isModelGone(failed(422, { reason: "source_unavailable", candidates: ["v2"] }))).toBe(
      true,
    );
  });

  it("字段写错、引擎故障、明确的没权限都不算", () => {
    expect(isModelGone(failed(422))).toBe(false);
    expect(isModelGone(failed(502))).toBe(false);
    expect(isModelGone(failed(403, { reason: "view_not_granted" }))).toBe(false);
    expect(isModelGone(new Error("该语义模型尚未发布或不可访问"))).toBe(false);
  });
});

describe("goneMessage", () => {
  it("后端给了能用的视图时，通用提示后面保留后端原话（助手靠它换视图）", () => {
    const e = new ApiError(
      "INVALID_QUERY",
      "指定的语义视图不存在或不可访问：old；你能用的视图：v2、v3",
      422,
      null,
      null,
      { reason: "source_unavailable", candidates: ["v2", "v3"] },
    );
    const text = goneMessage(e, "通用提示");
    expect(text.startsWith("通用提示")).toBe(true);
    expect(text).toContain("你能用的视图：v2、v3");
  });

  it("没有候选就只有通用提示，不断言原因", () => {
    expect(goneMessage(failed(422, { reason: "source_unavailable" }), "通用提示")).toBe("通用提示");
    expect(
      goneMessage(failed(422, { reason: "source_unavailable", candidates: [] }), "通用提示"),
    ).toBe("通用提示");
  });
});
