import { describe, expect, it } from "vitest";
import {
  attr,
  decodeText,
  extOf,
  isTextExt,
  looksLikeText,
  MAX_TEXT_CHARS,
  truncateText,
} from "./text";

const enc = (s: string) => new TextEncoder().encode(s);

describe("text", () => {
  it("扩展名取最后一段并小写", () => {
    expect(extOf("a.b.TXT")).toBe("txt");
    expect(extOf("Makefile")).toBe("");
  });

  it("按扩展名认文本", () => {
    for (const e of ["txt", "md", "csv", "tsv", "json", "sql", "yaml", "sh"])
      expect(isTextExt(e)).toBe(true);
    expect(isTextExt("zip")).toBe(false);
    expect(isTextExt("xlsx")).toBe(false);
  });

  it("UTF-8 解码：有 NUL 或谁都不是就是 null", () => {
    expect(decodeText(enc("你好,world"))).toBe("你好,world");
    expect(decodeText(new Uint8Array([0x61, 0x00, 0x62]))).toBeNull();

    expect(decodeText(new Uint8Array([0xff, 0xff, 0x41]))).toBeNull();
  });


  const GBK_CSV = new Uint8Array([
    0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0xbd, 0xf0, 0xb6, 0xee, 0x0a, 0xc9, 0xcf, 0xba, 0xa3, 0x2c, 0x31,
    0x30, 0x30,
  ]);

  it("不是合法 UTF-8 时试 GB18030：GBK 的 CSV 读得出", () => {
    expect(decodeText(GBK_CSV)).toBe("名称,金额\n上海,100");
    expect(looksLikeText(GBK_CSV)).toBe(true);
  });

  it("GB18030 也要过关：含 NUL 不要；可打印字符不到 95% 不要（解得出的控制字符堆）", () => {
    expect(decodeText(new Uint8Array([0xc4, 0xe3, 0x00, 0xba, 0xc3]))).toBeNull();

    const controls = new Uint8Array(40).map((_, i) => [0x81, 0x30, 0x81, 0x30][i % 4]);
    expect(decodeText(controls)).toBeNull();
    expect(looksLikeText(controls)).toBe(false);
  });

  it("BOM 被去掉", () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe("a");
  });

  it("嗅探前 8KB：空文件、二进制不是文本；多字节字符被 8KB 边界切开仍是文本", () => {
    expect(looksLikeText(new Uint8Array())).toBe(false);
    expect(looksLikeText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))).toBe(false);
    const bytes = enc("a".repeat(8191) + "中文");
    expect(bytes.length).toBeGreaterThan(8192);
    expect(looksLikeText(bytes)).toBe(true);
    expect(looksLikeText(enc("a".repeat(100)))).toBe(true);
  });

  it("超长截断并写明总长", () => {
    expect(truncateText("abc", 10)).toBe("abc");
    expect(truncateText("a".repeat(10), 4)).toBe("aaaa\n[已截断：共 10 字符，只保留前 4 字符]");
    expect(MAX_TEXT_CHARS).toBe(200_000);
    const long = "x".repeat(200_001);
    expect(
      truncateText(long, MAX_TEXT_CHARS).endsWith("[已截断：共 200001 字符，只保留前 200000 字符]"),
    ).toBe(true);
  });

  it("截断不把代理对劈成两半", () => {
    const cut = truncateText("a😀b", 2);
    expect(cut.startsWith("a\n")).toBe(true);
  });

  it("属性值转义", () => {
    expect(attr('a"b&c<d>.pdf')).toBe("a&quot;b&amp;c&lt;d&gt;.pdf");
  });
});
