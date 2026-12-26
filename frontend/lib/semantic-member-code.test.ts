import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { sqlSnippets } from "./semantic-measure-help";
import {
  dumpMember,
  hasAdvanced,
  memberYamlCompletionSource,
  mergeIntoMember,
  parseMember,
} from "./semantic-member-code";

describe("表单显示不了的参数：直接打开代码写法", () => {
  it("只有名字、类型、SQL、格式、说明、公开这些表单字段时用表单", () => {
    expect(
      hasAdvanced({ name: "amount_sum", type: "sum", sql: '{CUBE}."amount"', format: "currency" }),
    ).toBe(false);
  });

  it("筛选条件、滚动窗口、同比、case 这些表单里没有的，用代码", () => {
    expect(hasAdvanced({ name: "rows_paid", type: "count", filters: [{ sql: "x" }] })).toBe(true);
    expect(hasAdvanced({ name: "ytd", type: "sum", rolling_window: { type: "to_date" } })).toBe(
      true,
    );
    expect(hasAdvanced({ name: "tier", type: "string", case: { when: [] } })).toBe(true);
  });
});

describe("单个成员的 YAML", () => {
  const member = {
    name: "paid_amount",
    type: "sum",
    sql: '{CUBE}."amount"',
    filters: [{ sql: "{CUBE}.status = 'paid'" }],
  };

  it("导出再读回来不变", () => {
    const text = dumpMember(member);
    expect(text).toContain("filters:");
    expect(parseMember(text)).toEqual({ value: member, error: null });
  });

  it("写错了给出行号；不是键值对象也算错", () => {
    const broken = parseMember("name: x\n  type: [sum");
    expect(broken.value).toBeNull();
    expect(broken.error?.line).toBeGreaterThan(0);
    expect(parseMember("- a\n- b").value).toBeNull();
  });

  it("写法速查的例子并进当前这段（同名的键换掉，其余保留）", () => {
    const merged = mergeIntoMember(dumpMember(member), {
      rolling_window: { type: "to_date", granularity: "year" },
      type: "sum",
    });
    expect(parseMember(merged!).value).toEqual({
      ...member,
      rolling_window: { type: "to_date", granularity: "year" },
    });
    expect(mergeIntoMember("name: [broken", { type: "sum" })).toBeNull();
  });
});

describe("代码写法的提示", () => {

  function complete(doc: string, kind: "measures" | "dimensions" = "measures") {
    const state = EditorState.create({ doc, selection: { anchor: doc.length } });
    const context = {
      state,
      pos: doc.length,
      explicit: false,
      matchBefore(re: RegExp) {
        const line = state.doc.lineAt(doc.length);
        const before = line.text.slice(0, doc.length - line.from);
        const match = new RegExp(`(?:${re.source})$`).exec(before);
        return match ? { from: line.from + match.index, to: doc.length, text: match[0] } : null;
      },
    } as never;
    const references = [
      {
        label: "{CUBE}.amount",
        match: "{amount}",
        apply: '{CUBE}."amount"',
        detail: "",
        type: "property" as const,
      },
    ];
    return memberYamlCompletionSource({
      kind,
      language: "zh",
      references,
      snippets: sqlSnippets("zh"),
    })(context);
  }

  it("顶格敲参数名：提示这一类成员能写的参数，带说明，插入成「键: 」", () => {
    const result = complete("name: x\nrol");
    const rolling = result!.options.find((o) => o.label === "rolling_window")!;
    expect(rolling.apply).toBe("rolling_window: ");
    expect(String(rolling.info)).toMatch(/累计|滚动/);
    expect(complete("name: x\nrol", "dimensions")!.options.map((o) => o.label)).not.toContain(
      "rolling_window",
    );
  });

  it("type: 后面提示这一类成员的类型，format: 后面提示格式", () => {
    expect(complete("type: co")!.options.map((o) => o.label)).toEqual(
      expect.arrayContaining(["count", "count_distinct"]),
    );
    expect(complete("type: ", "dimensions")!.options.map((o) => o.label)).toEqual([
      "string",
      "number",
      "time",
      "boolean",
    ]);
    expect(complete("format: per")!.options.map((o) => o.label)).toContain("percent");
  });

  it("值里敲 { 照样补全列和成员", () => {
    const result = complete("sql: '{am");
    expect(result!.options[0]).toMatchObject({ displayLabel: "{CUBE}.amount" });
  });
});
