import { beforeEach, describe, expect, it } from "vitest";
import type { Backend } from "../api/backend";
import { MODEL } from "../cube/model.test.fixture";
import { clearTargetCache, loadTarget } from "./explore-meta";

function backend(calls: string[]): Backend {
  return {
    get: ((path: string) => {
      calls.push(path);
      return Promise.resolve(MODEL);
    }) as Backend["get"],
    send: () => Promise.reject(new Error("不该调用")),
  };
}
beforeEach(clearTargetCache);

describe("loadTarget", () => {
  it("同一用户同一视图只取一次 /schema", async () => {
    const calls: string[] = [];
    const b = backend(calls);
    const [one, two] = await Promise.all([
      loadTarget(b, "u1", "valuation", "asset_view", "zh-CN"),
      loadTarget(b, "u1", "valuation", "asset_view", "zh-CN"),
    ]);
    expect(one).toBe(two);
    expect(calls).toEqual(["/schema?model_id=valuation&view=asset_view"]);
  });

  it("换了账号不共用缓存（授权后的成员可能不同）", async () => {
    const calls: string[] = [];
    const b = backend(calls);
    await loadTarget(b, "u1", "valuation", "asset_view", "zh-CN");
    await loadTarget(b, "u2", "valuation", "asset_view", "zh-CN");
    expect(calls).toHaveLength(2);
  });

  it("视图不在授权后的元数据里：明确报错，且下次会重取", async () => {
    const calls: string[] = [];
    const b = backend(calls);
    await expect(loadTarget(b, "u1", "valuation", "gone", "zh-CN")).rejects.toThrow(/gone/);
    await expect(loadTarget(b, "u1", "valuation", "gone", "zh-CN")).rejects.toThrow(/gone/);
    expect(calls).toHaveLength(2);
  });
});
