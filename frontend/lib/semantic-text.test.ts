import { describe, it, expect } from "vitest";
import type { SemanticModelDraft } from "./contracts.gen";
import {
  applyNative,
  dumpNative,
  lintNativeText,
  parseNativeText,
  vanishedCubes,
} from "./semantic-text";

const native = {
  cubes: [
    {
      name: "orders",
      description: "2024-01-01",
      meta: { since: "2024-01-01T08:00:00Z", flag: "yes" },
      dimensions: [{ name: "id", sql: '{CUBE}."id"', type: "number", primary_key: true }],
    },
  ],
  views: [{ name: "v", cubes: [{ join_path: "orders", includes: ["id"] }] }],
};
const lineOf = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

describe("文本解析与序列化", () => {
  it.each(["json", "yaml"] as const)("%s 往返不丢值，日期样的字符串仍是字符串", (format) => {
    const parsed = parseNativeText(dumpNative(native, format));
    expect(parsed.error).toBeNull();
    expect(parsed.value).toEqual(native);
  });

  it("JSON 与手写 YAML 都能读；日期不会变成 Date", () => {
    expect(parseNativeText('{"cubes": [], "views": []}').value).toEqual({ cubes: [], views: [] });
    const parsed = parseNativeText("cubes: []\nviews: []\nx: 2024-01-01\n");
    expect(parsed.value?.x).toBe("2024-01-01");
  });

  it("解析错误给 1 起算的行列；顶层不是对象也报错", () => {
    const parsed = parseNativeText("cubes:\n  - name: a\n    sql: {CUBE}.x\n");
    expect(parsed.value).toBeNull();
    expect(parsed.error?.line).toBe(3);
    expect(parsed.error?.column).toBeGreaterThan(1);
    expect(parseNativeText("[]").error).not.toBeNull();
    expect(parseNativeText("").error).not.toBeNull();
  });
});

describe("lint", () => {
  it("未加引号的 {CUBE} 在对应行给警告", () => {
    const text =
      "cubes:\n  - name: a\n    dimensions:\n      - name: x\n        sql: {CUBE}.x\nviews: []\n";
    const warnings = lintNativeText(text).filter((d) => d.severity === "warning");
    expect(warnings).toHaveLength(1);
    expect(lineOf(text, warnings[0].from)).toBe(5);
    expect(text.slice(warnings[0].from, warnings[0].to)).toBe("{CUBE}.x");
    expect(warnings[0].message).toBe("以 { 开头的值要加引号");

    expect(lintNativeText('cubes: []\nviews:\n  - join_path: "{a}"\n')).toEqual([]);
    expect(lintNativeText(dumpNative(native, "json"))).toEqual([]);
  });

  it("顶层只允许 cubes/views 且都是数组，错误标在那个键上", () => {
    const text = 'cubes: []\nviews: {}\ncustom:\n  title: "保留"\n';
    const errors = lintNativeText(text);
    expect(errors.map((d) => [d.severity, text.slice(d.from, d.to)])).toEqual([
      ["error", "views"],
      ["error", "custom"],
    ]);
    expect(lintNativeText("cubes: [\n").map((d) => d.severity)).toEqual(["error"]);
  });
});

describe("应用到草稿", () => {
  const draft: SemanticModelDraft = {
    id: "m",
    name: "m",
    native: { cubes: [{ name: "orders" }, { name: "customers" }], views: [] },
    bindings: {
      orders: { dataset_id: "orders", version: null },
      customers: { dataset_id: "customers", version: null },
    },
    layout: { orders: { x: 1, y: 2 }, customers: { x: 3, y: 4 } },
  };

  it("新出现、没有绑定的 cube 拒绝应用（包括在文本里改名）", () => {
    const result = applyNative(draft, {
      cubes: [{ name: "sales" }, { name: "customers" }],
      views: [],
    });
    expect(result.draft).toBeNull();
    expect(result.error).toContain("sales");
    expect(result.error).toContain("新表请从左侧添加；改名请到表头改（会级联）");

    expect(applyNative(draft, { cubes: [{ name: "constructor" }], views: [] }).draft).toBeNull();
  });

  it("消失的 cube 连带删掉绑定和布局；外形不对时拒绝", () => {
    const next = { cubes: [{ name: "orders", title: "订单" }], views: [] };
    expect(vanishedCubes(draft, next)).toEqual(["customers"]);
    const result = applyNative(draft, next);
    expect(result.error).toBeNull();
    expect(result.draft?.native).toEqual(next);
    expect(Object.keys(result.draft!.bindings!)).toEqual(["orders"]);
    expect(Object.keys(result.draft!.layout!)).toEqual(["orders"]);
    expect(applyNative(draft, { cubes: {}, views: [] }).error).toBe("cubes 必须是数组");
    expect(applyNative(draft, { cubes: [], views: [], custom: 1 }).error).toContain("custom");
    expect(applyNative(draft, { cubes: [{ title: "x" }], views: [] }).draft).toBeNull();
  });
});
