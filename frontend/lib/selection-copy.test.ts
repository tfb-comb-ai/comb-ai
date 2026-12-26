import { describe, expect, it } from "vitest";

import {
  fencedCode,
  formatSelectionReference,
  inclusiveEndLine,
  lineRange,
  locationLabel,
  sliceLines,
} from "./selection-copy";


describe("fencedCode", () => {
  it("没有反引号用三个", () => {
    expect(fencedCode("a\n", "sql")).toBe("```sql\na\n```");
  });
  it("正文里有 3 个反引号用 4 个，有 5 个用 6 个", () => {
    expect(fencedCode("x ``` y")).toBe("````\nx ``` y\n````");
    expect(fencedCode("`````")).toBe("``````\n`````\n``````");
  });
});

describe("行范围", () => {
  it("整行选中、末尾停在下一行第 1 列：结束行按上一行算", () => {
    expect(inclusiveEndLine({ startLine: 3, endLine: 6, endColumn: 1 })).toBe(5);
    expect(lineRange({ startLine: 3, endLine: 6, endColumn: 1 })).toEqual([3, 5]);
  });
  it("同一行不减", () => {
    expect(lineRange({ startLine: 4, endLine: 4, endColumn: 1 })).toEqual([4, 4]);
  });
  it("停在行中间照算", () => {
    expect(lineRange({ startLine: 1, endLine: 2, endColumn: 3 })).toEqual([1, 2]);
  });
});

describe("带位置的写法", () => {
  it("路径:起-止 + 围栏", () => {
    expect(locationLabel("a.sql", [12, 12])).toBe("a.sql:12");
    expect(
      formatSelectionReference({
        path: "models/a.ts",
        language: "typescript",
        selection: { startLine: 2, endLine: 3, endColumn: 4 },
        text: "x\ny",
      }),
    ).toBe("models/a.ts:2-3\n```ts\nx\ny\n```");
  });
  it("按行切，越界夹住", () => {
    expect(sliceLines("a\nb\nc", [2, 3])).toBe("b\nc");
    expect(sliceLines("a\nb", [5, 9])).toBe("b");
  });
});
