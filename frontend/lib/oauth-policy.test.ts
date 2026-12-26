import { describe, expect, it } from "vitest";

import { memberScopesValue, normalizeTrustedHost, parseTrustedHosts } from "@/lib/oauth-policy";

describe("可信来源名单", () => {
  it("规整成小写、去掉端口和结尾的点", () => {
    expect(normalizeTrustedHost(" Claude.AI:443 ")).toBe("claude.ai");
    expect(normalizeTrustedHost("example.com.")).toBe("example.com");
    expect(normalizeTrustedHost("*.Example.com")).toBe("*.example.com");
  });

  it("带协议 / 路径、写法不对的通配不收（和后端同一条规则）", () => {
    for (const bad of ["https://claude.ai", "claude.ai/x", "*.com", "*a.com", "a.*.com", "*"])
      expect(normalizeTrustedHost(bad)).toBeNull();
  });

  it("一行一个，也认逗号；去重排序，写错的单独列出", () => {
    expect(parseTrustedHosts("b.example\nA.example, a.example\nhttps://x.example")).toEqual({
      hosts: ["a.example", "b.example"],
      invalid: ["https://x.example"],
    });
  });
});

describe("成员权限上限", () => {
  it("全勾 = 不限", () => {
    expect(
      memberScopesValue([
        "mcp:query",
        "mcp:sql",
        "mcp:reports",
        "mcp:factory",
        "mcp:source",
        "mcp:write",
        "mcp:propose",
      ]),
    ).toBeNull();
    expect(memberScopesValue(["mcp:sql", "mcp:query"])).toEqual(["mcp:query", "mcp:sql"]);
  });
});
