import { describe, expect, it } from "vitest";

import { advancedKeys, hasAdvanced } from "@/lib/semantic-member-code";
import {
  MAX_SYNONYMS,
  normalizeSynonyms,
  splitSynonyms,
  synonymHit,
  synonymsOf,
  withSynonyms,
} from "@/lib/member-synonyms";

describe("同义词（meta.synonyms）", () => {
  it("去空白、去空、不分大小写去重、超长的丢掉、最多 10 个（和后端同一套上限）", () => {
    expect(normalizeSynonyms([" 营收 ", "Revenue", "revenue", "", "x".repeat(31)])).toEqual([
      "营收",
      "Revenue",
    ]);
    const many = Array.from({ length: 15 }, (_, i) => `s${i}`);
    expect(normalizeSynonyms(many)).toHaveLength(MAX_SYNONYMS);
  });

  it("一次敲进来的按中英文逗号、顿号、分号拆开", () => {
    expect(normalizeSynonyms(splitSynonyms("营收,销售额，revenue、GMV；流水"))).toEqual([
      "营收",
      "销售额",
      "revenue",
      "GMV",
      "流水",
    ]);
  });

  it("写回 meta 只动 synonyms 这个键；清空时 meta 只剩它就整个去掉", () => {
    const member = { name: "amount", meta: { decimals: 2 } };
    expect(withSynonyms(member, ["营收"])).toEqual({ meta: { decimals: 2, synonyms: ["营收"] } });
    expect(withSynonyms({ name: "x", meta: { synonyms: ["a"] } }, [])).toEqual({ meta: undefined });
    expect(withSynonyms({ name: "x", meta: { unit: "wan", synonyms: ["a"] } }, [])).toEqual({
      meta: { unit: "wan" },
    });
  });

  it("读：写错形状的当没有；找字段按同义词命中", () => {
    expect(synonymsOf({ meta: { synonyms: "营收" } })).toEqual([]);
    expect(synonymsOf({ meta: { synonyms: ["营收", 1] } })).toEqual([]);
    expect(synonymsOf({})).toEqual([]);
    expect(synonymHit({ meta: { synonyms: ["营收", "Revenue"] } }, "rev")).toBe(true);
    expect(synonymHit({ meta: { synonyms: ["营收"] } }, "成本")).toBe(false);
  });

  it("只带小数位 / 单位 / 同义词的 meta 不让成员掉进代码写法；别的 meta 照旧算高级", () => {
    expect(hasAdvanced({ name: "a", type: "sum", meta: { synonyms: ["营收"], decimals: 2 } })).toBe(
      false,
    );
    expect(advancedKeys({ name: "a", type: "string", meta: { filter_values: [1] } })).toEqual([
      "meta",
    ]);
  });
});
