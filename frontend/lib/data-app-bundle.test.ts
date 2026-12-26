import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { bundleZip } from "./data-app-bundle";


function zip(
  files: Record<string, string | Uint8Array>,
  method: 0 | 8 = 8,
  lie?: number,
): Uint8Array {
  const enc = new TextEncoder();
  const locals: number[][] = [];
  const central: number[][] = [];
  let offset = 0;
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  for (const [name, body] of Object.entries(files)) {
    const raw = typeof body === "string" ? enc.encode(body) : body;
    const data = method === 8 ? new Uint8Array(deflateRawSync(raw)) : raw;
    const nameBytes = [...enc.encode(name)];
    const size = lie ?? raw.length;
    const local = [
      ...u32(0x04034b50),
      ...u16(20),
      ...u16(0),
      ...u16(method),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(data.length),
      ...u32(size),
      ...u16(nameBytes.length),
      ...u16(0),
      ...nameBytes,
      ...data,
    ];
    central.push([
      ...u32(0x02014b50),
      ...u16(20),
      ...u16(20),
      ...u16(0),
      ...u16(method),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(data.length),
      ...u32(size),
      ...u16(nameBytes.length),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...nameBytes,
    ]);
    locals.push(local);
    offset += local.length;
  }
  const cd = central.flat();
  const end = [
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(central.length),
    ...u16(central.length),
    ...u32(cd.length),
    ...u32(offset),
    ...u16(0),
  ];
  return new Uint8Array([...locals.flat(), ...cd, ...end]);
}

const PNG = new Uint8Array([137, 80, 78, 71]);

describe("Data App 打包", () => {
  for (const method of [0, 8] as const) {
    it(`把 zip 里的 js / css / 图片内联成单文件（压缩方式 ${method}）`, async () => {
      const html = `<!doctype html><link rel="stylesheet" href="css/a.css"><img src="./img/p.png"><script src="app.js"></script>`;
      const out = await bundleZip(
        zip(
          {
            "index.html": html,
            "css/a.css": "body{color:red}",
            "img/p.png": PNG,
            "app.js": "shuzi.query({});</script>",
          },
          method,
        ),
      );
      expect(out.html).toContain("<style>body{color:red}</style>");
      expect(out.html).toContain('src="data:image/png;base64,iVBORw=="');
      expect(out.html).toContain("<script>shuzi.query({});<\\/script></script>");
      expect(out.html).not.toContain('src="app.js"');
      expect(out.warnings).toEqual([]);
    });
  }
  it("index.html 在唯一的顶层目录里也行；引用不到的外部地址保留并给出警告", async () => {
    const out = await bundleZip(
      zip({ "dist/index.html": '<script src="https://cdn.example.com/x.js"></script>' }),
    );
    expect(out.html).toContain("https://cdn.example.com/x.js");
    expect(out.warnings[0]).toContain("cdn.example.com");
  });
  it("拒绝：没有 index.html、路径穿越、太多文件、声明大小与实际不符的 zip bomb", async () => {
    await expect(bundleZip(zip({ "a.js": "1" }))).rejects.toThrow("index.html");
    await expect(bundleZip(zip({ "../index.html": "x" }))).rejects.toThrow("路径");
    const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`f${i}.txt`, "x"]));
    await expect(bundleZip(zip({ "index.html": "x", ...many }))).rejects.toThrow("文件数");
    await expect(bundleZip(zip({ "index.html": "x".repeat(5000) }, 8, 10))).rejects.toThrow("大小");
    await expect(bundleZip(new Uint8Array([1, 2, 3]))).rejects.toThrow("zip");
  });
});
