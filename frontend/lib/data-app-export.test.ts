// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildEml, encodeHeader, parseEmailMessage, sanitizeEmailHtml } from "./data-app-export";

const PNG = "data:image/png;base64," + btoa("\x89PNG\r\n\x1a\n" + "IHDR-data");

describe("数据应用导出邮件：正文净化", () => {
  it("外部图片、链接、样式里的 url() 都去掉——否则打开草稿 / 收件人打开时数据被带出去", () => {
    const cids = new Set(["s1"]);
    const clean = sanitizeEmailHtml(
      '<p style="color:red">你好</p><img src="cid:s1" width="800">' +
        '<img src="https://evil.example/x.png?d=123"><img src="cid:other"><img src="data:image/png;base64,AAAA">' +
        '<a href="https://evil.example/?d=1">点这里</a>' +
        '<div style="background:url(https://evil.example/b)">背景</div>' +
        '<div style="background:u\\72l(https://evil.example/b)">转义</div>' +
        "<script>alert(1)</script><style>p{background:url(https://evil.example)}</style>" +
        '<iframe src="https://evil.example"></iframe><table onclick="x()"><tr><td colspan="2">格</td></tr></table>',
      cids,
    );
    expect(clean).not.toMatch(
      /evil\.example|<script|<style|<iframe|onclick|href|cid:other|data:image/,
    );
    expect(clean).toContain('<img src="cid:s1" width="800">');
    expect(clean).toContain('<p style="color:red">你好</p>');
    expect(clean).toContain("点这里");
    expect(clean).toContain('<td colspan="2">格</td>');
    expect(clean).toContain("<div>背景</div>");
    expect(clean).toContain("<div>转义</div>");
  });
});

describe("数据应用导出邮件：消息校验与 .eml", () => {
  it("只收 PNG、cid 规整且不重复；主题去掉换行（防邮件头注入）", () => {
    const ok = parseEmailMessage({
      type: "shuzi:email",
      id: "1",
      mail: {
        subject: "月报\r\nBcc: x@evil.example",
        html: "<p>x</p>",
        images: [{ cid: "s1", content: PNG }],
      },
    });
    expect(ok && "draft" in ok && ok.draft.subject).toBe("月报 Bcc: x@evil.example");
    expect(ok && "draft" in ok && ok.draft.images[0].bytes[0]).toBe(0x89);
    expect(parseEmailMessage({ type: "shuzi:download", id: "1" })).toBeNull();
    for (const images of [
      [{ cid: "s1", content: "data:image/png;base64," + btoa("<svg/>") }],
      [{ cid: "a b", content: PNG }],
      [
        { cid: "s1", content: PNG },
        { cid: "s1", content: PNG },
      ],
    ]) {
      const r = parseEmailMessage({
        type: "shuzi:email",
        id: "2",
        mail: { subject: "x", html: "", images },
      });
      expect(r && "error" in r).toBe(true);
    }
  });
  it("中文主题按 RFC 2047 编码，每段不超过 75 个字符，解回来是原文", () => {
    const subject = "资产平台2026年10月业绩报告——大区与小区业绩表现（GM 版）";
    const encoded = encodeHeader(subject);
    const words = encoded.split("\r\n ");
    expect(words.every((w) => w.length <= 75 && /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/.test(w))).toBe(
      true,
    );
    const bytes = words.flatMap((w) => Array.from(atob(w.slice(10, -2)), (c) => c.charCodeAt(0)));
    expect(new TextDecoder().decode(Uint8Array.from(bytes))).toBe(subject);
    expect(encodeHeader("Monthly report")).toBe("Monthly report");
  });
  it(".eml 是未发送的草稿：HTML 正文 + 内嵌图片，正文经过净化", () => {
    const eml = buildEml(
      {
        name: "月报",
        subject: "月报",
        html: '<p>各位好</p><img src="cid:s1"><img src="https://evil.example/t.png">',
        images: [{ cid: "s1", bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) }],
      },
      "=_b",
    );
    expect(eml.startsWith("X-Unsent: 1\r\nMIME-Version: 1.0\r\nSubject: =?UTF-8?B?")).toBe(true);
    expect(eml).toContain('Content-Type: multipart/related; boundary="=_b"; type="text/html"');
    expect(eml).toContain("Content-ID: <s1>");
    expect(eml.trimEnd().endsWith("--=_b--")).toBe(true);
    const htmlPart = eml.split("--=_b")[1].split("\r\n\r\n")[1].replace(/\r\n/g, "");
    const html = new TextDecoder().decode(Uint8Array.from(atob(htmlPart), (c) => c.charCodeAt(0)));
    expect(html).toContain('<p>各位好</p><img src="cid:s1">');
    expect(html).not.toContain("evil.example");
    expect(eml.split("\r\n").every((l) => l.length <= 998)).toBe(true);
  });
});
