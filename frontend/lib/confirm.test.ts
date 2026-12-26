import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmDialog, currentConfirm, settleConfirm, subscribeConfirm } from "./confirm";

const unsubscribers: Array<() => void> = [];
const mountHost = () => {
  const unsubscribe = subscribeConfirm(() => {});
  unsubscribers.push(unsubscribe);
};
afterEach(() => {
  while (unsubscribers.length) unsubscribers.pop()!();
  settleConfirm(false);
  vi.unstubAllGlobals();
});

describe("confirmDialog", () => {
  it("有宿主：点确认得 true，点取消 / 关掉得 false，并清掉当前请求", async () => {
    mountHost();
    const yes = confirmDialog({ title: "t" });
    expect(currentConfirm()?.title).toBe("t");
    settleConfirm(true);
    await expect(yes).resolves.toBe(true);
    expect(currentConfirm()).toBeNull();

    const no = confirmDialog({ title: "t" });
    settleConfirm(false);
    await expect(no).resolves.toBe(false);
  });

  it("同一时刻只有一个：新的来了，旧的按取消结算", async () => {
    mountHost();
    const first = confirmDialog({ title: "a" });
    const second = confirmDialog({ title: "b" });
    await expect(first).resolves.toBe(false);
    expect(currentConfirm()?.title).toBe("b");
    settleConfirm(true);
    await expect(second).resolves.toBe(true);
  });

  it("没有宿主：退回 window.confirm，不默认放行", async () => {
    const ask = vi.fn(() => false);
    vi.stubGlobal("window", { confirm: ask });
    await expect(confirmDialog({ title: "标题", description: "说明" })).resolves.toBe(false);
    expect(ask).toHaveBeenCalledWith("标题\n说明");
  });
});
