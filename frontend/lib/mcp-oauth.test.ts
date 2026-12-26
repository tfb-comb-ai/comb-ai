import { describe, expect, it } from "vitest";

import { isLoopback } from "./mcp-oauth";

describe("isLoopback", () => {
  it("只认本机回调地址", () => {
    expect(isLoopback("http://127.0.0.1:53682/cb?code=x")).toBe(true);
    expect(isLoopback("http://localhost:1/x")).toBe(true);
    expect(isLoopback("http://[::1]:2/x")).toBe(true);
    expect(isLoopback("https://chatgpt.com/cb")).toBe(false);
    expect(isLoopback("http://127.0.0.1.evil.com/")).toBe(false);
    expect(isLoopback("not a url")).toBe(false);
  });
});
