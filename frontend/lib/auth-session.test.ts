import { describe, expect, it, vi } from "vitest";

vi.mock("@/i18n/runtime", () => ({ translate: (key: string) => key }));

import { ApiError } from "./api";
import { signedOut } from "./auth-session";

describe("登录守卫：/auth/me 失败时只有鉴权错误才算已退出", () => {
  it("401（没登录 / 登录过期）才清令牌跳登录页", () => {
    expect(signedOut(new ApiError("UNAUTHENTICATED", "x", 401, null))).toBe(true);
    expect(signedOut(new ApiError("TOKEN_EXPIRED", "x", 401, null))).toBe(true);
  });

  it("502（部署重启）、刷新时断网、限流、浏览器的网络错误都不算——令牌留着", () => {
    expect(signedOut(new ApiError("INTERNAL", "bad gateway", 502, null))).toBe(false);
    expect(signedOut(new ApiError("UPSTREAM_UNAVAILABLE", "offline", 0, null))).toBe(false);
    expect(signedOut(new ApiError("RATE_LIMITED", "slow down", 429, null))).toBe(false);
    expect(signedOut(new TypeError("Failed to fetch"))).toBe(false);
    expect(signedOut(null)).toBe(false);
  });
});
