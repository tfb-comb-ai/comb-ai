import { existsSync, readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";


const FILE = `${__dirname}/../public/page-kit/fonts/lxgw-wenkai-400.woff2`;


function nameRecords(woff2: Buffer): Map<number, string[]> {
  const count = woff2.readUInt16BE(12);
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (;;) {
      const byte = woff2[at++];
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
  };
  let offset = 0;
  let name: [number, number] | null = null;
  for (let i = 0; i < count; i++) {
    const flags = woff2[at++];
    const index = flags & 0x3f;
    if (index === 0x3f) at += 4;
    let length = base128();
    const version = flags >> 6;
    const glyfOrLoca = index === 10 || index === 11;
    if (glyfOrLoca ? version === 0 : version !== 0) length = base128();
    if (index === 5) name = [offset, length];
    offset += length;
  }
  const data = brotliDecompressSync(woff2.subarray(at, at + woff2.readUInt32BE(20)));
  if (!name) throw new Error("没有 name 表");
  const table = data.subarray(name[0], name[0] + name[1]);
  const strings = table.readUInt16BE(4);
  const out = new Map<number, string[]>();
  for (let i = 0; i < table.readUInt16BE(2); i++) {
    const r = 6 + i * 12;
    const [platform, id, length, start] = [0, 6, 8, 10].map((k) => table.readUInt16BE(r + k));
    const bytes = table.subarray(strings + start, strings + start + length);
    const text =
      platform === 1 ? bytes.toString("latin1") : new TextDecoder("utf-16be").decode(bytes);
    out.set(id, [...(out.get(id) ?? []), text]);
  }
  return out;
}

describe.skipIf(!existsSync(FILE))("托管的楷体子集", () => {
  it("name 表的字体名几项里没有保留字体名", () => {
    const names = nameRecords(readFileSync(FILE));
    expect(names.get(1)).toContain("Comb Kai");
    for (const id of [1, 3, 4, 6, 16, 17]) {
      for (const text of names.get(id) ?? []) {
        expect(text).not.toMatch(/LXGW|霞鹜|霞鶩/i);
      }
    }
  });
});
