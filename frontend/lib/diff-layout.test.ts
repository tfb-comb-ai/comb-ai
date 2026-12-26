import { describe, expect, it } from "vitest";

import { readLayout, saveLayout } from "./diff-layout";

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
};

describe("左右 ⇄ 内联的偏好", () => {
  it("默认内联；只记一个词", () => {
    const store = memory();
    expect(readLayout(store)).toBe("inline");
    saveLayout("split", store);
    expect(readLayout(store)).toBe("split");
    expect([...store.data.values()]).toEqual(["split"]);
  });
  it("认不出、读不了都当内联", () => {
    expect(readLayout({ getItem: () => "x", setItem: () => {} })).toBe("inline");
    expect(
      readLayout({
        getItem: () => {
          throw new Error("no");
        },
        setItem: () => {},
      }),
    ).toBe("inline");
  });
});
