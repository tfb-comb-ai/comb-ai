import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ api: { get } }));

import {
  assertExportable,
  conversationToMarkdown,
  markdownToHtml,
  reportToHtml,
  reportToMarkdownZip,
} from "./export";
import { splitReport } from "./report";

const AMOUNT = "123456789012345678.129";
const chartBody = JSON.stringify({
  query_id: "q",
  chart: { type: "column", x: "v.a", y: [{ member: "v.b" }] },
});
const tableBody = JSON.stringify({ query_id: "q" });
const content = `# 区域营收\n\n先看总体。\n\n\`\`\`chart\n${chartBody}\n\`\`\`\n\n明细：\n\n\`\`\`table\n${tableBody}\n\`\`\`\n\n结论。\n`;
const table = {
  columns: [
    { id: "v.a", label: "区域" },
    { id: "v.b", label: "金额" },
  ],
  rows: [
    { "v.a": "华东", "v.b": AMOUNT },
    { "v.a": "<b>华北</b>", "v.b": "88.5" },
  ],
};
const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const input = {
  title: "区域营收",
  segments: splitReport(content),
  tables: new Map([[2, table]]),
  charts: new Map([[1, png]]),
  fetchedAt: new Date("2026-10-18T08:00:00Z"),
  labels: {
    dataAsOf: "数据截至 2026-10-18 16:00",
    chartMissing: "（图未能导出）",
    tableEmpty: "（表无数据）",
  },
};

describe("markdownToHtml：模型写的 Markdown 转成可以安全放进文件的 HTML", () => {
  it("GFM 表格、标题、列表照常", async () => {
    const html = await markdownToHtml("# 标题\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- 一\n- 二\n");
    expect(html).toContain("<h1>标题</h1>");
    expect(html).toContain("<table>");
    expect(html).toContain("<li>一</li>");
  });

  it("脚本、事件属性、原始 HTML、javascript: 链接、外部图片都不会出现", async () => {
    const html = await markdownToHtml(
      '<script>alert(1)</script>\n\n<img src="http://evil.example/a.png" onerror="x()">\n\n[点我](javascript:alert(1))\n\n![图](http://evil.example/b.png)\n\n正常[链接](https://example.com)',
    );
    expect(html).not.toMatch(/<script|onerror|javascript:|evil\.example|<img/i);
    expect(html).toContain('href="https://example.com"');
  });
});

describe("reportToHtml：自包含的单文件", () => {
  it("图是 data: 图像，表里金额原样，文字被转义，记录取数时间，没有脚本和外链", async () => {
    const html = await reportToHtml({
      ...input,
      charts: new Map([[1, "data:image/png;base64,AAAA"]]),
    });
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).toContain(AMOUNT);
    expect(html).toContain("&lt;b&gt;华北&lt;/b&gt;");
    expect(html).not.toContain("<b>华北</b>");
    expect(html).toContain("数据截至 2026-10-18 16:00");
    expect(html).toMatch(/Content-Security-Policy[^>]*default-src 'none'/);
    expect(html).not.toMatch(/<script|src="https?:|href="https?:|@import/i);
    expect(html).toContain("<title>区域营收</title>");
  });

  it("没拿到图 / 表的数据：给占位，不是空白也不抛错", async () => {
    const html = await reportToHtml({ ...input, charts: new Map(), tables: new Map() });
    expect(html).toContain("（图未能导出）");
    expect(html).toContain("（表无数据）");
  });
});

describe("reportToMarkdownZip：report.md 加 charts/*.png", () => {
  it("图是相对路径引用，表是 GFM 表格，金额原样", () => {
    const zip = unzipSync(reportToMarkdownZip(input));
    expect(Object.keys(zip).sort()).toEqual(["charts/chart-1.png", "report.md"]);
    expect([...zip["charts/chart-1.png"]!]).toEqual([...png]);
    const md = strFromU8(zip["report.md"]!);
    expect(md).toContain("![](charts/chart-1.png)");
    expect(md).toContain(`| 华东 | ${AMOUNT} |`);
    expect(md).toContain("数据截至 2026-10-18 16:00");
    expect(md).toContain("先看总体。");
    expect(md).not.toContain("```chart");
    expect(md).not.toContain("```table");
  });

  it("单元格里的竖线和换行被转义，不破坏表格", () => {
    const evil = { ...table, rows: [{ "v.a": "a|b\nc", "v.b": "1" }] };
    const md = strFromU8(
      unzipSync(reportToMarkdownZip({ ...input, tables: new Map([[2, evil]]) }))["report.md"]!,
    );
    expect(md).toContain("| a\\|b c | 1 |");
  });
});

describe("conversationToMarkdown：只导出文字与引用，不导出查询结果", () => {
  it("用户与助手的文字、工具只留一行引用、图和产物只留名字", () => {
    const md = conversationToMarkdown([
      { role: "user", parts: [{ type: "text", text: "各区域营收" }] },
      {
        role: "assistant",
        parts: [
          {
            type: "tool-cube_query",
            toolCallId: "c1",
            state: "output-available",
            input: {},
            output: { data: [{ "v.b": AMOUNT }] },
          },
          {
            type: "tool-make_chart",
            toolCallId: "c2",
            state: "output-available",
            input: { chart: { title: "各区域金额" } },
            output: {},
          },
          {
            type: "tool-write_artifact",
            toolCallId: "c3",
            state: "output-available",
            input: {},
            output: { artifact_id: "a", version: 2, kind: "report", title: "区域营收" },
          },
          { type: "text", text: "华东最高。" },
        ],
      },
    ]);
    expect(md).toContain("各区域营收");
    expect(md).toContain("华东最高。");
    expect(md).toContain("各区域金额");
    expect(md).toContain("区域营收");
    expect(md).not.toContain(AMOUNT);
    expect(md).not.toContain('"data"');
  });
});

describe("assertExportable：带数据的导出先复查导出权限", () => {
  it("每个模型查一次，有一个没有导出权限就整体拒绝", async () => {
    get.mockReset();
    get.mockImplementation((url: string) =>
      url.endsWith("=b") ? Promise.reject(new Error("没有导出权限")) : Promise.resolve(),
    );
    await expect(assertExportable(["a", "a", "b"])).rejects.toThrow("没有导出权限");
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      "/query/export/check?model_id=a",
      "/query/export/check?model_id=b",
    ]);
  });

  it("没有带数据的块（比如只有图的报告）就不用查", async () => {
    get.mockReset();
    await assertExportable([]);
    expect(get).not.toHaveBeenCalled();
  });
});

describe("conversationToMarkdown：回执、带来的摘要、插话各成一行（第三部分）", () => {
  it("有标题和导出时间；回执不出现原始 JSON；插话成一行；内部工具不出现", () => {
    const receipt = `[[edit-receipt]]${JSON.stringify({ v: 1, call: "c", items: [{ kind: "model", code: "sales", status: "applied" }] })}\n浏览器的写入结果`;
    const carried = `[[carried-summary]]${JSON.stringify({ session_id: "s", message_id: "m", title: "华东分析" })}\n要点一`;
    const md = conversationToMarkdown(
      [
        { role: "user", parts: [{ type: "text", text: carried }] },
        { role: "user", parts: [{ type: "text", text: "问华东" }] },
        {
          role: "assistant",
          parts: [
            { type: "text", text: "华东 100" },
            { type: "data-steer", data: { id: "s1", text: "改看华南" } },
            {
              type: "tool-continue_writing",
              toolCallId: "k",
              state: "output-available",
              input: {},
            },
            { type: "text", text: "华南 50" },
          ],
        },
        { role: "user", parts: [{ type: "text", text: receipt }] },
      ],
      { title: "华东分析（另开）", exportedAt: new Date("2026-10-31T08:00:00Z") },
    );
    expect(md.startsWith("# 华东分析（另开）")).toBe(true);
    expect(md).toContain("2026-10-31");
    expect(md).toContain("> ↳ 插话：改看华南");
    expect(md).toContain("要点一");
    expect(md).toContain("model sales：applied");
    expect(md).not.toContain("[[edit-receipt]]");
    expect(md).not.toContain("[[carried-summary]]");
    expect(md).not.toContain("continue_writing");
  });
});

describe("conversationToMarkdown：附件写成文件名引用", () => {
  it("用户消息里的附件只留文件名，不内嵌缩略图或内容", () => {
    const md = conversationToMarkdown([
      {
        role: "user",
        parts: [
          { type: "text", text: "核对一下" },
          {
            type: "data-attachment",
            data: {
              id: "a",
              name: "财务.xlsx",
              mediaType: "x",
              size: 5,
              thumbnail: "data:image/png;base64,QUJD",
            },
          },
        ],
      },
      {
        role: "user",
        parts: [
          {
            type: "data-attachment",
            data: { id: "b", name: "图.png", mediaType: "image/png", size: 1 },
          },
        ],
      },
    ]);
    expect(md).toContain("核对一下");
    expect(md).toContain("> 📎 财务.xlsx");
    expect(md).toContain("> 📎 图.png");
    expect(md).not.toContain("data:image");
  });
});

describe("conversationToMarkdown：输入框里的引用标签", () => {
  it("用户消息里的标签写成「名字」，以标签出现过的附件不再另起一行", () => {
    const md = conversationToMarkdown([
      {
        role: "user",
        parts: [
          { type: "text", text: "按@[趋势复盘](analysis:trend)看@[a.xlsx](file:f1)" },
          { type: "data-attachment", data: { id: "f1", name: "a.xlsx", mediaType: "x", size: 1 } },
        ],
      },
    ]);
    expect(md).toContain("按「趋势复盘」看「a.xlsx」");
    expect(md).not.toContain("@[");
    expect(md).not.toContain("📎");
  });
});
