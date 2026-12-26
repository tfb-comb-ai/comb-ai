import { describe, expect, it } from "vitest";

import { loginUrl, safeNext } from "./safe-next";

describe("safeNext：回跳只认本站内的路径", () => {
  it("站内路径（带查询串）原样通过", () => {
    expect(safeNext("/ai/share?token=abc_-DEF")).toBe("/ai/share?token=abc_-DEF");
    expect(safeNext("/")).toBe("/");
    expect(safeNext("/spaces/a b?x=1#h")).toBe("/spaces/a b?x=1#h");
  });

  it("别的站点、协议相对地址、脚本地址、反斜杠都不要", () => {
    for (const bad of [
      "https://evil.example/",
      "//evil.example/",
      "/\\evil.example",
      "javascript:alert(1)",
      "ai/share",
      "/ok\\path",
      "/a\nb",
      "",
      null,
      undefined,
    ])
      expect(safeNext(bad as string | null | undefined)).toBeNull();
  });

  it("登录页自己不能当回跳目标（会在登录页里打转）", () => {
    expect(safeNext("/login")).toBeNull();
    expect(safeNext("/login?next=/x")).toBeNull();
    expect(safeNext("/login/")).toBeNull();
    expect(safeNext("/loginx")).toBe("/loginx");
  });

  it("太长的不要", () => {
    expect(safeNext("/" + "a".repeat(2000))).toBeNull();
  });
});

describe("loginUrl", () => {
  it("带上要回来的路径，编码后放进 next", () => {
    expect(loginUrl("/ai/share?token=a&b=1")).toBe(
      "/login?next=" + encodeURIComponent("/ai/share?token=a&b=1"),
    );
  });

  it("首页、登录页、不安全的地址：不带 next", () => {
    expect(loginUrl("/")).toBe("/login");
    expect(loginUrl("/login")).toBe("/login");
    expect(loginUrl("//evil.example")).toBe("/login");
  });
});
