import { describe, expect, it } from "vitest";

import {
  autoMode,
  baselineFor,
  effectiveMode,
  prefOf,
  readPref,
  savePref,
  type DiffPref,
} from "./use-baseline";

class MemoryStorage {
  data = new Map<string, string>();
  getItem = (key: string) => this.data.get(key) ?? null;
  setItem = (key: string, value: string) => void this.data.set(key, value);
}

describe("autoMode：没表态时的初值", () => {
  it("和线上不一样 → 默认对比线上版本（用户的痛点是不知道改了什么）", () => {
    expect(autoMode("a: 1\n", "a: 2\n")).toBe("live");
  });

  it("和线上一样 → 不打扰", () => {
    expect(autoMode("a: 1\n", "a: 1\n")).toBe("off");
  });

  it("线上没有这份（新建的）或还没读到 → 不打扰，不拿“空”当基线把整份标成新增", () => {
    expect(autoMode(null, "a: 1\n")).toBe("off");
    expect(autoMode(undefined, "a: 1\n")).toBe("off");
  });
});

describe("effectiveMode：用户选的 > 记住的偏好 > 初值", () => {
  const base = { auto: "live", live: "x", saved: "y" } as const;

  it("本次选过的最优先", () => {
    expect(effectiveMode({ ...base, userMode: "off", pref: "on" })).toBe("off");
    expect(effectiveMode({ ...base, userMode: "saved", pref: "off" })).toBe("saved");
  });

  it("偏好 off：即使和线上不一样也不显示", () => {
    expect(effectiveMode({ ...base, userMode: null, pref: "off" })).toBe("off");
  });

  it("偏好 on：对比线上版本；线上没有这份就没有可比的", () => {
    expect(effectiveMode({ ...base, auto: "off", userMode: null, pref: "on" })).toBe("live");
    expect(effectiveMode({ ...base, live: null, userMode: null, pref: "on" })).toBe("off");
  });

  it("没偏好：按初值", () => {
    expect(effectiveMode({ ...base, userMode: null, pref: null })).toBe("live");
    expect(effectiveMode({ ...base, auto: "off", userMode: null, pref: null })).toBe("off");
  });

  it("选了“已保存”但没有可比的已保存内容 → 退回线上版本", () => {
    expect(effectiveMode({ ...base, saved: null, userMode: "saved", pref: null })).toBe("live");
  });

  it("选了“线上版本”但线上读不到 → 关", () => {
    expect(effectiveMode({ ...base, live: undefined, userMode: "live", pref: null })).toBe("off");
  });
});

describe("baselineFor：按模式取基线，关掉时是 null", () => {
  it("live / saved 各取各的", () => {
    expect(baselineFor("live", "L", "S")).toBe("L");
    expect(baselineFor("saved", "L", "S")).toBe("S");
  });

  it("off、或取不到 → null（编辑器和没有这个功能时一样）", () => {
    expect(baselineFor("off", "L", "S")).toBeNull();
    expect(baselineFor("live", null, "S")).toBeNull();
    expect(baselineFor("live", undefined, "S")).toBeNull();
    expect(baselineFor("saved", "L", null)).toBeNull();
  });

  it("线上是空文本也是基线（线上有这份资源，只是空）", () => {
    expect(baselineFor("live", "", "S")).toBe("");
  });
});

describe("偏好只记开 / 关，不记任何内容", () => {
  it("选 off 记 off，选 live / saved 都记 on", () => {
    expect(prefOf("off")).toBe("off");
    expect(prefOf("live")).toBe("on");
    expect(prefOf("saved")).toBe("on");
  });

  it("写进去再读出来；没写过是 null", () => {
    const storage = new MemoryStorage();
    expect(readPref(storage)).toBeNull();
    savePref("off", storage);
    expect(readPref(storage)).toBe("off");
    savePref("on", storage);
    expect(readPref(storage)).toBe("on");
  });

  it("存的东西不会是定义文本", () => {
    const storage = new MemoryStorage();
    savePref("on", storage);
    expect([...storage.data.values()]).toEqual(["on"]);
  });

  it("读到不认识的值当没有；存储不可用（隐私模式）时不抛", () => {
    const storage = new MemoryStorage();
    storage.setItem("shuzi.diff.v1", "weird");
    expect(readPref(storage)).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readPref(broken)).toBeNull();
    expect(() => savePref("on" satisfies DiffPref, broken)).not.toThrow();
  });
});
