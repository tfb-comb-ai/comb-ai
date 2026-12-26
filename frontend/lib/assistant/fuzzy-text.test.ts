import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { findUnique, insertionFor } from "./fuzzy-text";


const cases = JSON.parse(
  readFileSync(resolve(__dirname, "../../../assistant/tests/fuzzy-text.cases.json"), "utf8"),
);

const span = (text: string, match: ReturnType<typeof findUnique>) =>
  match.kind === "one" ? text.slice(match.start, match.end) : null;

describe("findUnique：精确优先", () => {
  it("精确出现一次：位置对、不是近似", () => {
    const text = "select 1 as id, 'a' as name";
    const match = findUnique(text, "select 1");
    expect(match).toEqual({ kind: "one", start: 0, end: 8, fuzzy: false });
  });

  it("精确出现多处（含重叠）：many，不再去近似里挑一处", () => {
    expect(findUnique("a and a", "a")).toEqual({ kind: "many", count: 2 });
    expect(findUnique("aaa", "aa")).toEqual({ kind: "many", count: 2 });
  });

  it("精确有一处时就用它，哪怕规整之后还有别的近似位置（同 pi：精确优先）", () => {
    const text = "x = 'v'\ny = ‘v’";
    const match = findUnique(text, "'v'");
    expect(match).toMatchObject({ kind: "one", fuzzy: false, start: 4 });
  });

  it("空的 needle 找不到", () => {
    expect(findUnique("abc", "")).toEqual({ kind: "none" });
  });
});

describe("findUnique：近似匹配（规整规则取自 pi）", () => {
  it("行尾空白：原文里有、模型没写（或反过来）", () => {
    const text = "select a  \nfrom t   \nwhere x";
    const match = findUnique(text, "select a\nfrom t");
    expect(match).toMatchObject({ kind: "one", fuzzy: true });
    expect(span(text, match)).toBe("select a  \nfrom t");
    const other = findUnique("select a\nfrom t", "select a   \nfrom t  ");
    expect(other).toMatchObject({ kind: "one", fuzzy: true });
  });

  it("CRLF：原文是 \\r\\n，模型写的是 \\n", () => {
    const text = "a\r\nb\r\nc";
    const match = findUnique(text, "a\nb");
    expect(match).toMatchObject({ kind: "one", fuzzy: true });
    expect(span(text, match)).toBe("a\r\nb");
  });

  it("弯引号、各种破折号、特殊空格（NBSP / 窄空格 / 全角空格）", () => {
    expect(span("name = 'x'", findUnique("name = 'x'", "name = ‘x’"))).toBe("name = 'x'");
    expect(findUnique("a - b", "a — b")).toMatchObject({ kind: "one", fuzzy: true });
    expect(findUnique('say "hi"', "say “hi”")).toMatchObject({ kind: "one", fuzzy: true });
    expect(findUnique("a\u00A0b", "a b")).toMatchObject({ kind: "one", fuzzy: true });
    expect(findUnique("a\u202Fb", "a b")).toMatchObject({ kind: "one", fuzzy: true });
    expect(findUnique("a\u3000b", "a b")).toMatchObject({ kind: "one", fuzzy: true });
  });

  it("近似之后出现多处：many（不挑一处）", () => {
    expect(findUnique("a ‘x’ b ‘x’", "'x'")).toEqual({ kind: "many", count: 2 });
  });

  it("不做 NFKC：中文全角标点不会被折成半角去匹配", () => {
    expect(findUnique("收入，不含税（元）", "收入,不含税(元)")).toEqual({ kind: "none" });
    expect(findUnique("收入，不含税（元）", "收入，不含税（元）")).toMatchObject({ fuzzy: false });
  });

  it("真的不一样就是找不到；只剩空白的 needle 也找不到", () => {
    expect(findUnique("select a", "select b")).toEqual({ kind: "none" });
    expect(findUnique("select a", "   ")).toEqual({ kind: "none" });
  });

  it("近似匹配的位置映射回原文：前面有被去掉的空白 / \\r 时位置也对", () => {
    const text = "x  \r\ny  \r\nselect 1";
    const match = findUnique(text, "y\nselect 1");
    expect(span(text, match)).toBe("y  \r\nselect 1");
  });
});

describe("insertionFor：写进去的文字", () => {
  it("匹配到的那一段里有 CRLF，就把写入文字的换行换成 CRLF；没有就原样", () => {
    const crlf = "a\r\nb";
    expect(insertionFor(crlf, { start: 0, end: crlf.length }, "1\n2")).toBe("1\r\n2");
    expect(insertionFor("a\nb", { start: 0, end: 3 }, "1\n2")).toBe("1\n2");
    expect(insertionFor("ab", { start: 0, end: 2 }, "1\r\n2")).toBe("1\r\n2");
  });
});


describe("findUnique：与 Python 版共用的用例", () => {
  for (const c of cases as { name: string; haystack: string; needle: string; expect: object }[]) {
    it(c.name, () => expect(findUnique(c.haystack, c.needle)).toEqual(c.expect));
  }
});
