import { describe, expect, it } from "vitest";
import { parseChartBlock, parseTableBlock, splitReport } from "./report";

const chart = JSON.stringify({
  query_id: "call_1",
  chart: { version: 1, type: "column", x: "v.a", y: [{ member: "v.b" }] },
});
const table = JSON.stringify({ query_id: "call_1", columns: ["v.a"], limit: 20 });

describe("splitReport：Markdown 正文里的 chart / table 围栏块", () => {
  it("按出现顺序切成文字、图、表，块序号从 1 起", () => {
    const text = `# 标题\n\n前言\n\n\`\`\`chart\n${chart}\n\`\`\`\n\n中间\n\n\`\`\`table\n${table}\n\`\`\`\n\n结尾`;
    const segments = splitReport(text);
    expect(segments.map((s) => s.kind)).toEqual([
      "markdown",
      "chart",
      "markdown",
      "table",
      "markdown",
    ]);
    expect(segments[1]).toMatchObject({ kind: "chart", index: 1, body: chart });
    expect(segments[3]).toMatchObject({ kind: "table", index: 2, body: table });
    expect(segments[0]).toMatchObject({ kind: "markdown" });
    expect((segments[0] as { text: string }).text).toContain("前言");
  });

  it("别的语言的围栏里出现 ```chart 不算块（整段仍是文字）", () => {
    const text = "```python\nprint('```chart')\n```\n\n```chart\n" + chart + "\n```";
    const kinds = splitReport(text).map((s) => s.kind);
    expect(kinds).toEqual(["markdown", "chart"]);
  });

  it("没闭合的 chart 围栏当文字，不抛错", () => {
    const text = "开头\n```chart\n{";
    const segments = splitReport(text);
    expect(segments).toEqual([{ kind: "markdown", text }]);
  });

  it("没有任何块：整篇一个文字段；空内容得到空列表", () => {
    expect(splitReport("只有文字")).toEqual([{ kind: "markdown", text: "只有文字" }]);
    expect(splitReport("")).toEqual([]);
  });
});

describe("parseChartBlock / parseTableBlock", () => {
  it("合法的块", () => {
    expect(parseChartBlock(chart)).toMatchObject({ ok: true, value: { queryId: "call_1" } });
    expect(parseTableBlock(table)).toEqual({
      ok: true,
      value: { queryId: "call_1", columns: ["v.a"], limit: 20 },
    });
  });

  it("坏 JSON、缺 query_id、chart 不是对象：给出原因", () => {
    expect(parseChartBlock("不是 JSON")).toMatchObject({ ok: false });
    expect(parseChartBlock(JSON.stringify({ chart: {} }))).toMatchObject({ ok: false });
    expect(parseChartBlock(JSON.stringify({ query_id: "q", chart: 3 }))).toMatchObject({
      ok: false,
    });
    expect(parseTableBlock("[]")).toMatchObject({ ok: false });
  });

  it("表格块的 columns / limit 校验", () => {
    expect(parseTableBlock(JSON.stringify({ query_id: "q", limit: 0 }))).toMatchObject({
      ok: false,
    });
    expect(parseTableBlock(JSON.stringify({ query_id: "q", limit: 500 }))).toMatchObject({
      ok: false,
    });
    expect(parseTableBlock(JSON.stringify({ query_id: "q", columns: [1] }))).toMatchObject({
      ok: false,
    });
    expect(parseTableBlock(JSON.stringify({ query_id: "q" }))).toEqual({
      ok: true,
      value: { queryId: "q", columns: undefined, limit: undefined },
    });
  });
});
