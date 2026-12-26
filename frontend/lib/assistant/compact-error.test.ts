import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { isNothingToCompact } from "./compact-error";

describe("手动压缩的报错怎么提示", () => {
  it("没有可以压缩的内容（409 NOTHING_TO_COMPACT）是普通提示，不是“压缩失败”", () => {
    expect(isNothingToCompact(new ApiError("NOTHING_TO_COMPACT", "x", 409, null))).toBe(true);
  });

  it("别的错误照旧按失败提示", () => {
    expect(isNothingToCompact(new ApiError("SUMMARY_FAILED", "x", 502, null))).toBe(false);
    expect(isNothingToCompact(new Error("x"))).toBe(false);
  });
});
