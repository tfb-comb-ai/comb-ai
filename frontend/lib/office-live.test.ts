import { describe, expect, it, vi } from "vitest";

import { liveOffice, registerLiveOffice } from "./office-live";

describe("liveOffice：同一份文件开在几处", () => {
  it("flush / reload 每一处都做，撤掉一处另一处还在", async () => {
    const a = { tier: "craft", flush: vi.fn(async () => undefined), reload: vi.fn() };
    const b = { tier: "craft", flush: vi.fn(async () => undefined), reload: vi.fn() };
    const offA = registerLiveOffice("f1", a);
    const offB = registerLiveOffice("f1", b);
    await liveOffice("f1")!.flush();
    liveOffice("f1")!.reload();
    expect([a.flush, b.flush, a.reload, b.reload].map((f) => f.mock.calls.length)).toEqual([
      1, 1, 1, 1,
    ]);
    offA();
    liveOffice("f1")!.reload();
    expect(b.reload).toHaveBeenCalledTimes(2);
    expect(a.reload).toHaveBeenCalledTimes(1);
    offB();
    expect(liveOffice("f1")).toBeUndefined();
  });

  it("有一处存不上，flush 就失败（卡片不执行）", async () => {
    const off1 = registerLiveOffice("f2", {
      tier: "craft",
      flush: async () => undefined,
      reload: () => {},
    });
    const off2 = registerLiveOffice("f2", {
      tier: "craft",
      flush: async () => {
        throw new Error("存不上");
      },
      reload: () => {},
    });
    await expect(liveOffice("f2")!.flush()).rejects.toThrow("存不上");
    off1();
    off2();
  });

  it("重新打开时旧的那份卸载得晚：不能把新的撤掉", () => {
    const first = { tier: "office_pro", flush: async () => {}, reload: vi.fn() };
    const second = { ...first, reload: vi.fn() };
    const undoFirst = registerLiveOffice("a", first);
    const undoSecond = registerLiveOffice("a", second);
    undoFirst();
    liveOffice("a")!.reload();
    expect(second.reload).toHaveBeenCalledTimes(1);
    expect(first.reload).not.toHaveBeenCalled();
    undoSecond();
    expect(liveOffice("a")).toBeUndefined();
  });
});
