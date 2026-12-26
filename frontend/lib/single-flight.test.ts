import { describe, expect, it } from "vitest";

import { singleFlight } from "./single-flight";

describe("防重复提交（连点不能让后台跑两次）", () => {
  it("上一次还没结束时再触发，直接忽略：以第一次为准", async () => {
    const once = singleFlight();
    let calls = 0;
    let release!: () => void;
    const action = () =>
      new Promise<string>((resolve) => {
        calls += 1;
        release = () => resolve("done");
      });
    const first = once(action);
    const second = once(action);
    release();
    expect(await first).toBe("done");
    expect(await second).toBeUndefined();
    expect(calls).toBe(1);
  });

  it("结束之后（成功或失败）可以再触发", async () => {
    const once = singleFlight();
    await expect(once(() => Promise.reject(new Error("坏了")))).rejects.toThrow("坏了");
    expect(await once(() => Promise.resolve(1))).toBe(1);
  });
});
