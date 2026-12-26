import { afterEach, expect, it } from "vitest";
import { ApiError } from "./api";
import { setRuntimeLocale } from "@/i18n/runtime";
afterEach(() => setRuntimeLocale("zh-CN"));
it("renders a retained structured error in the current language without changing its code", async () => {
  const error = new ApiError(
    "INTERNAL",
    "服务内部错误，请凭 request_id 联系管理员",
    500,
    "trace",
    "errors:internal",
    {},
  );
  expect(error.message).toContain("服务内部错误");
  await setRuntimeLocale("en");
  expect(error.message).toContain("Internal server error");
  expect(error.code).toBe("INTERNAL");
  expect(error.requestId).toBe("trace");
});
it("keeps unknown diagnostic messages and legacy constructors usable", async () => {
  const error = new ApiError(
    "INVALID_QUERY",
    "warehouse custom diagnostic",
    422,
    null,
    "errors:future",
    {},
  );
  await setRuntimeLocale("en");
  expect(error.message).toBe("warehouse custom diagnostic");
  expect(new ApiError("FORBIDDEN", "custom permission", 403, null).message).toBe(
    "custom permission",
  );
});
