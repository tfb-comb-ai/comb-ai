import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { path: string; body: unknown }[] = [];
let claimFails = false;
vi.mock("@/lib/api", () => ({
  api: {
    post: async (path: string, body: unknown) => {
      calls.push({ path, body });
      if (claimFails && path.endsWith("/claim")) throw new Error("409");
      return {};
    },
  },
}));

import { handleCommand, newTabId } from "./bridge";

const command = (expires: number) => ({
  id: "c1",
  action: "select" as const,
  target: { range: "月度销售!B3" },
  expires_at: new Date(expires).toISOString(),
});

describe("浏览器工具桥的页签一侧", () => {
  beforeEach(() => {
    calls.length = 0;
    claimFails = false;
  });

  it("先领后做，做完回执成功", async () => {
    const run = vi.fn();
    expect(await handleCommand("/p", "tab-1", command(Date.now() + 5000), run)).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    expect(calls.map((c) => c.path)).toEqual(["/p/commands/c1/claim", "/p/commands/c1/result"]);
    expect(calls[1]!.body).toEqual({ tab_id: "tab-1", ok: true, message: "" });
  });

  it("过期的不领不做；领不到（别的页签领了 / 过期）不做", async () => {
    const run = vi.fn();
    expect(await handleCommand("/p", "tab-1", command(Date.now() - 1), run)).toBe(false);
    expect(calls).toEqual([]);
    claimFails = true;
    expect(await handleCommand("/p", "tab-1", command(Date.now() + 5000), run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(calls.map((c) => c.path)).toEqual(["/p/commands/c1/claim"]);
  });

  it("做的时候出错：回执失败和原因", async () => {
    await handleCommand("/p", "tab-1", command(Date.now() + 5000), () => {
      throw new Error("no such sheet: 甲");
    });
    expect(calls[1]!.body).toEqual({ tab_id: "tab-1", ok: false, message: "no such sheet: 甲" });
  });

  it("做完返回的话（高阶 Office 报回的实际情况）随成功回执带上", async () => {
    await handleCommand(
      "/p",
      "tab-1",
      command(Date.now() + 5000),
      async () => "翻到了第 2 页（共 3 页）",
    );
    expect(calls[1]!.body).toEqual({
      tab_id: "tab-1",
      ok: true,
      message: "翻到了第 2 页（共 3 页）",
    });
  });

  it("页签编号符合服务端的写法", () => {
    expect(newTabId()).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});
