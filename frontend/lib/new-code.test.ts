import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, api } from "./api";
import { batchCodes, nameFromFile, NewCode, releaseCode } from "./new-code";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: { ...actual.api, post: vi.fn() } };
});

const taken = (code: string) => new ApiError("CONFLICT", `编码 ${code} 已被使用`, 409, null);
const names = () => vi.mocked(api.post).mock.calls.map((c) => (c[1] as { names: string[] }).names);

beforeEach(() => {
  let n = 0;
  vi.mocked(api.post).mockReset();
  vi.mocked(api.post).mockImplementation(async (_path, body) => ({
    codes: (body as { names: string[] }).names.map(() => `c${++n}`),
  }));
});

describe("NewCode", () => {
  it("名称和空间没变就一直是同一个编码，改了名称或换了空间才重新要", async () => {
    const code = new NewCode("table");
    expect(await code.get("销售", "s1")).toBe("c1");
    expect(await code.get(" 销售 ", "s1")).toBe("c1");
    expect(await code.get("库存", "s1")).toBe("c2");
    expect(await code.get("库存", "s2")).toBe("c3");
  });

  it("被服务端拒绝（没建成）后重试沿用同一个编码", async () => {
    const code = new NewCode("table");
    const run = vi.fn(async (c: string) => c);
    run.mockRejectedValueOnce(new ApiError("BAD_REQUEST", "主键不能为空", 400, null));
    await expect(code.create("销售", "s1", run)).rejects.toThrow("主键不能为空");
    expect(await code.create("销售", "s1", run)).toBe("c1");
    expect(names()).toHaveLength(1);
  });

  it("编码刚被别人用掉：换一个再试一次，仍然撞就报出来", async () => {
    const code = new NewCode("table");
    const run = vi.fn(async (c: string) => c);
    run.mockRejectedValueOnce(taken("c1"));
    expect(await code.create("销售", "s1", run)).toBe("c2");

    const always = vi.fn(async (c: string): Promise<string> => Promise.reject(taken(c)));
    await expect(code.create("销售", "s1", always)).rejects.toThrow("已被使用");
    expect(always).toHaveBeenCalledTimes(2);
  });

  it("没收到回复：改了名称也不换编码；重试发现已经有了就说清楚，不另建一份", async () => {
    const code = new NewCode("table");
    const run = vi.fn(async (c: string) => c);
    run.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValueOnce(taken("c1"));
    await expect(code.create("销售", "s1", run)).rejects.toThrow("Failed to fetch");
    await expect(code.create("销售明细", "s1", run)).rejects.toThrow("可能已经成功");
    expect(run.mock.calls).toEqual([["c1"], ["c1"]]);
  });

  it("建成之后再新建同名的，是另一个编码", async () => {
    const code = new NewCode("table");
    await code.create("销售", "s1", async () => {});
    expect(await code.get("销售", "s1")).toBe("c2");
  });
});

describe("batchCodes", () => {
  it("没走完的重试沿用原来的编码，放掉之后才换；只为没有的去要", async () => {
    expect(await batchCodes("table", ["一", "二"], "s1")).toEqual(["c1", "c2"]);
    expect(await batchCodes("table", ["二", "三"], "s1")).toEqual(["c2", "c3"]);
    expect(names()[1]).toEqual(["三"]);
    releaseCode("c2");
    expect(await batchCodes("table", ["二"], "s1")).toEqual(["c4"]);
  });
});

describe("选了文件之后的名称", () => {
  it("文件还没解析完就填好的名称不被文件名盖掉", () => {
    expect(nameFromFile("指标明细", "", "走查")).toBe("指标明细");
    expect(nameFromFile("指标明细", "走查", "另一份")).toBe("指标明细");
  });

  it("没填过的用文件名；自动填的没人改过，换了文件跟着换", () => {
    expect(nameFromFile("  ", "", "走查")).toBe("走查");
    expect(nameFromFile("走查", "走查", "另一份")).toBe("另一份");
  });
});
