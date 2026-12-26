import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api";
import { clientErrorBody } from "@/lib/client-errors";

describe("clientErrorBody", () => {
  it("报真报错，地址不带查询串，同一句话只报一次", () => {
    const seen = new Set<string>();
    const body = clientErrorBody(
      new TypeError("x is undefined"),
      "error",
      "/reports?token=abc",
      seen,
    );
    expect(body).toMatchObject({ message: "TypeError: x is undefined", page: "/reports" });
    expect(clientErrorBody(new TypeError("x is undefined"), "error", "/", seen)).toBeNull();
  });

  it("接口错误、取消、ResizeObserver 不报，一页最多 10 条", () => {
    const seen = new Set<string>();
    expect(
      clientErrorBody(new ApiError("INTERNAL", "x", 500, null), "error", "/", seen),
    ).toBeNull();
    expect(
      clientErrorBody(new DOMException("aborted", "AbortError"), "error", "/", seen),
    ).toBeNull();
    expect(clientErrorBody("ResizeObserver loop completed", "error", "/", seen)).toBeNull();
    for (let i = 0; i < 12; i++) clientErrorBody(new Error(`e${i}`), "error", "/", seen);
    expect(seen.size).toBe(10);
  });
});
