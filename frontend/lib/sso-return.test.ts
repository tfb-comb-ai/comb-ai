// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { NEXT_KEY } from "@/lib/safe-next";
import { readSsoReturn, startLink } from "@/lib/sso-return";

describe("readSsoReturn", () => {
  it("reads tokens, and whether it was a link", () => {
    expect(
      readSsoReturn("#access_token=a&refresh_token=r&token_type=Bearer&expires_in=3600"),
    ).toEqual({
      kind: "tokens",
      access: "a",
      refresh: "r",
      linked: false,
    });
    expect(readSsoReturn("#access_token=a&linked=1")).toEqual({
      kind: "tokens",
      access: "a",
      refresh: null,
      linked: true,
    });
  });

  it("reads the error and which flow it came from", () => {
    const hash = `#${new URLSearchParams({
      sso_error: "这个身份已经绑在另一个账号上了",
      flow: "link",
      sso_detail: "请求编号 r-1；原因 CONFLICT",
    })}`;
    expect(readSsoReturn(hash)).toEqual({
      kind: "error",
      message: "这个身份已经绑在另一个账号上了",
      flow: "link",
      detail: "请求编号 r-1；原因 CONFLICT",
    });
    expect(readSsoReturn("#sso_error=x&flow=weird")).toEqual({
      kind: "error",
      message: "x",
      flow: "login",
      detail: "",
    });
  });

  it("ignores ordinary hashes", () => {
    expect(readSsoReturn("")).toBeNull();
    expect(readSsoReturn("#section")).toBeNull();
  });
});

describe("startLink", () => {
  afterEach(() => sessionStorage.clear());

  it("registers with the token first, remembers this page, then leaves", async () => {
    const calls: string[] = [];
    const post = vi.fn(async (path: string) => {
      calls.push(`post ${path}`);
      return { redirect: "/api/v1/auth/login/corp%20sso" };
    });
    const go = (url: string) => calls.push(`go ${url}`);
    await startLink("corp sso", { post, here: "/settings/profile?section=login", go });
    expect(calls).toEqual(["post /auth/link/corp%20sso", "go /api/v1/auth/login/corp%20sso"]);
    expect(sessionStorage.getItem(NEXT_KEY)).toBe("/settings/profile?section=login");
  });

  it("does not leave when registering fails or points off-site", async () => {
    const go = vi.fn();
    await expect(
      startLink("corp", { post: () => Promise.reject(new Error("401")), here: "/", go }),
    ).rejects.toThrow("401");
    await expect(
      startLink("corp", { post: async () => ({ redirect: "//evil.example/x" }), here: "/", go }),
    ).rejects.toThrow();
    expect(go).not.toHaveBeenCalled();
  });
});
