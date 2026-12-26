import { describe, expect, it } from "vitest";

import { styleVars } from "./style-vars";

describe("风格变量的色块", () => {
  it("取第一次定义的值；变量引用变量的跟着找；没定义的不出现", () => {
    const css =
      ":root{--sz-accent: #3b5bdb;--sz-surface:#fff;--sz-bg: var(--sz-surface)}.dark{--sz-accent:#000}";
    expect(styleVars(css)).toEqual([
      { name: "--sz-accent", color: "#3b5bdb" },
      { name: "--sz-surface", color: "#fff" },
      { name: "--sz-bg", color: "#fff" },
    ]);
  });
});
