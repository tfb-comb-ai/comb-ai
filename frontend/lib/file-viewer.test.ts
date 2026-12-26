import { describe, expect, it } from "vitest";

import { isBinary, NORMAL_LIMIT, OPEN_LIMIT, viewerFor } from "./file-viewer";

describe("viewerFor 分流", () => {
  it.each([
    ["报表.xlsx", "office"],
    ["说明.docx", "office"],
    ["汇报.pptx", "office"],
    ["README.md", "markdown"],
    ["models/sales.sql", "code"],
    ["a.yaml", "code"],
    ["data.csv", "csv"],
    ["logo.png", "image"],
    ["图.svg", "svg"],
    ["手册.pdf", "pdf"],
    ["page.html", "html"],
    ["Makefile", "code"],
  ])("%s → %s", (name, kind) => {
    expect(viewerFor({ name, size: 100 }).kind).toBe(kind);
  });

  it("前 8192 字节里有 NUL 就是二进制；在那之后的不算", () => {
    expect(isBinary("abc\0def")).toBe(true);
    expect(isBinary(new Uint8Array([1, 2, 0]))).toBe(true);
    expect(isBinary("a".repeat(8192) + "\0")).toBe(false);
    expect(viewerFor({ name: "x.dat", head: "\0\0" }).kind).toBe("binary");
    expect(viewerFor({ name: "x.sql", head: "select 1" }).kind).toBe("code");
  });

  it("大小三档：≤1MB 正常、1–5MB 只读不着色（Markdown 只给源码）、>5MB 只给下载", () => {
    expect(viewerFor({ name: "a.sql", size: NORMAL_LIMIT })).toEqual({
      kind: "code",
      plain: false,
    });
    expect(viewerFor({ name: "a.sql", size: NORMAL_LIMIT + 1 })).toEqual({
      kind: "code",
      plain: true,
    });
    expect(viewerFor({ name: "a.md", size: NORMAL_LIMIT + 1 })).toEqual({
      kind: "code",
      plain: true,
    });
    expect(viewerFor({ name: "a.md", size: OPEN_LIMIT + 1 }).kind).toBe("too-large");

    expect(viewerFor({ name: "a.pdf", size: OPEN_LIMIT + 1 }).kind).toBe("pdf");
  });

  it("csv 不交给 Office 页签（它要先转换），先当文本看", () => {
    expect(viewerFor({ name: "a.csv" }).kind).toBe("csv");
  });
});
