import { beforeEach, describe, expect, it, vi } from "vitest";

import { dropUndo, loadUndo, saveUndo } from "./undo-store";
import type { UndoMap } from "./apply-proposal";


const store = new Map<string, string>();
const fake = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const entry = (n: number): UndoMap => ({
  "dataset/sales": {
    ops: [{ op: "replace", path: "/name", value: `旧${n}` }],
    files: { "x.yaml": "a".repeat(40) },
  },
});

beforeEach(() => {
  store.clear();
  vi.stubGlobal("sessionStorage", fake);
});

describe("undo-store：撤回用的逆向 ops 只放 sessionStorage", () => {
  it("存、取、删", () => {
    saveUndo("k1", entry(1));
    expect(loadUndo("k1")).toEqual(entry(1));
    dropUndo("k1");
    expect(loadUndo("k1")).toBeNull();
  });

  it("没存过的键是 null；存的是同一个键就覆盖", () => {
    expect(loadUndo("nope")).toBeNull();
    saveUndo("k", entry(1));
    saveUndo("k", entry(2));
    expect(loadUndo("k")).toEqual(entry(2));
  });

  it("最多 20 条：多了丢最旧的", () => {
    for (let n = 0; n < 25; n += 1) saveUndo(`k${n}`, entry(n));
    expect(loadUndo("k0")).toBeNull();
    expect(loadUndo("k4")).toBeNull();
    expect(loadUndo("k5")).toEqual(entry(5));
    expect(loadUndo("k24")).toEqual(entry(24));

    const keys = [...store.keys()].filter((k) => k.startsWith("assistant.undo.v1:"));
    expect(keys).toHaveLength(20);
  });

  it("读到坏数据 / 形状不对当没有，不抛", () => {
    store.set("assistant.undo.v1:bad", "{not json");
    store.set("assistant.undo.v1:shape", JSON.stringify({ "dataset/sales": { ops: "x" } }));
    expect(loadUndo("bad")).toBeNull();
    expect(loadUndo("shape")).toBeNull();
  });

  it("新建的撤回项（created + files）和修改的混在一起也能往返；缺 files 或 created 不是 true 的当坏数据", () => {
    const mixed: UndoMap = {
      ...entry(1),
      "dataset/demo_rates": { created: true, files: { "d.yaml": "b".repeat(40) } },
    };
    saveUndo("mixed", mixed);
    expect(loadUndo("mixed")).toEqual(mixed);
    store.set("assistant.undo.v1:nofiles", JSON.stringify({ "dataset/x": { created: true } }));
    store.set(
      "assistant.undo.v1:notrue",
      JSON.stringify({ "dataset/x": { created: "yes", files: {} } }),
    );
    expect(loadUndo("nofiles")).toBeNull();
    expect(loadUndo("notrue")).toBeNull();
  });

  it("存储不可用（隐私模式 / 被禁）：读写都不抛，读不到就是没有", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    });
    expect(() => saveUndo("k", entry(1))).not.toThrow();
    expect(loadUndo("k")).toBeNull();
    expect(() => dropUndo("k")).not.toThrow();
    vi.stubGlobal("sessionStorage", undefined);
    expect(loadUndo("k")).toBeNull();
  });
});
