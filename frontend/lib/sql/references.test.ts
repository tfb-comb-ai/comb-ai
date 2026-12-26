import { EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";

import type { SqlReference } from "@/lib/semantic-members";

import { sqlSnippets } from "@/lib/semantic-measure-help";

import { referenceCompletionSource, withReferences } from "./references";


function context(text: string, after = "") {
  return {
    pos: text.length,
    state: { sliceDoc: (from: number, to: number) => (text + after).slice(from, to) },
    matchBefore(re: RegExp) {
      const match = new RegExp(`(?:${re.source})$`).exec(text);
      return match ? { from: match.index, to: text.length, text: match[0] } : null;
    },
  } as never;
}

const refs: SqlReference[] = [
  {
    label: "{CUBE}.amount",
    match: "{amount}",
    apply: '{CUBE}."amount"',
    detail: "成交金额",
    type: "property",
  },
  { label: "{amount}", match: "{amount}", apply: "{amount}", detail: "", type: "variable" },
];

describe("敲 { 补全列和成员", () => {
  it("光标前是 { 开头的一段：从 { 起替换，列出全部引用", () => {
    const result = referenceCompletionSource(refs)(context("SUM({am"));
    expect(result?.from).toBe(4);

    expect(result?.options.map((o) => [o.label, o.displayLabel])).toEqual([
      ["{amount}", "{CUBE}.amount"],
      ["{amount}", "{amount}"],
    ]);
    expect(result?.options[0]).toMatchObject({ detail: "成交金额" });
  });

  it("编辑器自动补上的 } 一起换掉，不留一个多余的 }", () => {
    const apply = (doc: string, cursor: number) => {
      const [option] = referenceCompletionSource(refs)(context(doc.slice(0, cursor)))!.options;
      let state = EditorState.create({ doc, selection: { anchor: cursor } });
      const view = {
        state,
        dispatch: (spec: TransactionSpec) => (state = state.update(spec).state),
      };
      (option.apply as (...args: unknown[]) => void)(view, option, 4, cursor);
      return state.doc.toString();
    };
    expect(apply("SUM({am})", 7)).toBe('SUM({CUBE}."amount")');
    expect(apply("SUM({am)", 7)).toBe('SUM({CUBE}."amount")');
  });

  it("列排在成员前面", () => {
    const [column, member] = referenceCompletionSource(refs)(context("{"))!.options;
    expect((column.boost ?? 0) > (member.boost ?? 0)).toBe(true);
  });

  it("没有可引用的东西时不插手，交给普通 SQL 补全", () => {
    expect(referenceCompletionSource([])(context("{"))).toBeNull();
    expect(referenceCompletionSource([])(context("SUM(am"))).toBeNull();
  });
});

describe("输入一部分就提示（不用先敲 {）", () => {
  it('敲列名、度量名的开头：提示列（插入 {CUBE}."列"）和成员，从这个词开头替换', () => {
    const result = referenceCompletionSource(refs)(context("SUM(amo"));
    expect(result?.from).toBe(4);
    expect(result?.options.map((o) => [o.label, o.displayLabel])).toEqual([
      ["amount", "{CUBE}.amount"],
      ["amount", "{amount}"],
    ]);
  });

  it("函数名给出模板、简短说明和用法注释（中英文）", () => {
    const zh = referenceCompletionSource([], sqlSnippets("zh"))(context("su"));

    expect(zh!.options[0]).toMatchObject({ label: "sum", displayLabel: "SUM" });
    const sum = zh!.options.find((o) => o.displayLabel === "SUM")!;
    expect(sum.detail).toBe("求和");
    expect(String(sum.info)).toMatch(/不要再套 SUM/);
    expect(typeof sum.apply).toBe("function");
    const en = referenceCompletionSource([], sqlSnippets("en"))(context("su"));
    expect(en!.options.find((o) => o.displayLabel === "SUM")!.detail).toBe("sum");
  });

  it("光标前不是一个词（刚敲完空格、运算符）就不插手", () => {
    expect(
      referenceCompletionSource(refs, sqlSnippets("zh"))(context("SUM(amount) + ")),
    ).toBeNull();
  });
});

describe("和普通 SQL 补全合在一起", () => {
  it("在 { 里只给列和成员，不去问普通补全", async () => {
    const fallback = vi.fn();
    const result = await withReferences(referenceCompletionSource(refs), fallback)(context("{am"));
    expect(result?.options.length).toBe(2);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("不在 { 里：两边的提示合并，同名函数只留带说明的那一条", async () => {
    const fallback = vi.fn(async () => ({
      from: 0,

      options: [
        { label: "SUM", type: "function", boost: 40 },
        { label: "subclass_origin", type: "keyword", boost: 60 },
      ],
    }));
    const merged = await withReferences(
      referenceCompletionSource(refs, sqlSnippets("zh")),
      fallback,
    )(context("su"));
    const labels = merged!.options.map((o) => o.label.toUpperCase());
    expect(labels.filter((label) => label === "SUM")).toHaveLength(1);
    expect(merged!.options.find((o) => o.displayLabel === "SUM")!.info).toBeTruthy();
    expect(labels).toContain("SUBCLASS_ORIGIN");
    const ours = merged!.options.find((o) => o.displayLabel === "SUM")!;
    const theirs = merged!.options.find((o) => o.label === "subclass_origin")!;
    expect(ours.boost!).toBeGreaterThan(theirs.boost!);
  });
});
