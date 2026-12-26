import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { parseReceipt, receiptText } from "@/lib/assistant/receipt";
import { fieldsOf, markOf } from "@/lib/assistant/mentions";

import { blocksOf } from "./apply";
import { officeProposalKey, officeProposalOf } from "./ops";
import { parseRangeA1, planRefresh, rangeA1 } from "./refresh";
import { selectionItem } from "./selection";
import { cellOf } from "./sources";


const cases = JSON.parse(
  readFileSync(resolve(__dirname, "../../../../assistant/tests/sheet-values.cases.json"), "utf8"),
);

const AID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const input = {
  summary: "加粗表头",
  artifact_id: AID,
  base_version: 2,
  changes: [{ command: "home.bold", params: '{"range": "A1:D1", "on": true}' }],
};
const output = {
  proposed: true,
  artifact_id: AID,
  format: "xlsx",
  base_version: 2,
  app: "gridcraft",
  changes: [{ command: "home.bold", params: { range: "A1:D1", on: true } }],
  notes: ["params 按 JSON 认"],
};

describe("office_propose 的提议", () => {
  it("用工具输出里修正过的命令，不用调用参数；没通过校验的那次不画卡片", () => {
    const p = officeProposalOf(input, output)!;
    expect(p.changes).toEqual(output.changes);
    expect(p.notes).toEqual(["params 按 JSON 认"]);
    expect(p.legacy).toBe(false);
    expect(officeProposalOf(input, undefined)).toBeNull();

    expect(officeProposalOf(JSON.stringify(input), JSON.stringify(output))?.format).toBe("xlsx");

    expect(officeProposalOf(input, { ...output, changes: [{ what: 1 }] })).toBeNull();
    expect(blocksOf(p)).toEqual([
      { op: "home.bold", where: '{"range":"A1:D1","on":true}', rows: [] },
    ]);
  });

  it("第 4 批之前存下的老改法（{op, …}）：照样认出来、标成 legacy（卡片写明不能执行），不崩、不消失", () => {
    const old = officeProposalOf(input, {
      ...output,
      changes: [{ op: "set_values", range: "S!A1", values: [[1]] }],
    })!;
    expect(old).not.toBeNull();
    expect(old.legacy).toBe(true);
    const mixed = [...output.changes, { op: "set_values", range: "A1", values: [[1]] }];
    expect(officeProposalOf(input, { ...output, changes: mixed })?.legacy).toBe(true);
  });

  it("Markdown 只认三种行号改法（不认命令），卡片按行号写", () => {
    const md = {
      ...output,
      format: "md",
      changes: [{ op: "replace_text", line: 3, old: "120", new: "125" }],
    };
    const p = officeProposalOf(input, md)!;
    expect(p.legacy).toBe(false);
    expect(blocksOf(p)[0]!.rows).toEqual([{ where: "", before: "120", after: "125" }]);
    expect(officeProposalOf(input, { ...output, format: "md" })).toBeNull();
    expect(
      officeProposalOf(input, { ...md, changes: [{ op: "set_text", slide: "s1", text: "x" }] }),
    ).toBeNull();
  });

  it("回执的键带内容指纹：同一个调用编号、不同的改法不共用回执", () => {
    const a = officeProposalOf(input, output)!;
    const b = officeProposalOf(input, {
      ...output,
      changes: [{ command: "home.bold", params: { range: "A2:D2", on: true } }],
    })!;
    expect(officeProposalKey("call_1", a)).not.toBe(officeProposalKey("call_1", b));
  });
});

describe("区域写法", () => {
  it("A1 写法和从 0 数的行列互换；带表名的去掉表名", () => {
    expect(parseRangeA1("月度销售!b3:AA10")).toEqual({
      startRow: 2,
      startColumn: 1,
      endRow: 9,
      endColumn: 26,
    });
    expect(parseRangeA1("C5")).toEqual({ startRow: 4, startColumn: 2, endRow: 4, endColumn: 2 });
    expect(parseRangeA1("不是区域")).toBeNull();
    expect(rangeA1({ startRow: 0, startColumn: 0, endRow: 3, endColumn: 27 })).toBe("A1:AB4");
    expect(rangeA1({ startRow: 1, startColumn: 1, endRow: 1, endColumn: 1 })).toBe("B2");
  });
});

describe("回执", () => {


  it("回执逐块写明哪些区域能刷新、哪些没有来源不能刷新（对话记录里早先的回执还带着这两项）", () => {
    const refresh = {
      refreshable: ["'区域占比'!A1:B3"],
      unrefreshable: ["'区域占比'!D2", "'月度销售'!H2:H3"],
    };
    const text = receiptText({
      call: "call_1:abc",
      items: [{ kind: "office", code: AID, status: "applied", version: 3, ...refresh }],
    });
    expect(text).toContain("能在 Office 页签上「刷新」的区域：'区域占比'!A1:B3");
    expect(text).toContain("没有数据来源、不能刷新的区域：'区域占比'!D2、'月度销售'!H2:H3");
    expect(text).not.toContain("没有任何能刷新的区域");
    expect(parseReceipt(text)?.items[0]).toMatchObject(refresh);
  });

  it("Office 的回执带版本、读回和问题，给助手读的话里也有；读得回来", () => {
    const text = receiptText({
      call: "call_1:abc",
      items: [
        {
          kind: "office",
          code: AID,
          status: "applied",
          version: 3,
          readback: '月度销售!H2:H3：[["同比"],[0.12]]',
          problems: ["公式出错：月度销售!H4 = #DIV/0!"],
        },
      ],
    });
    expect(text).toContain("存成了第 3 版");
    expect(text).toContain("执行后读回的实际值");
    expect(text).toContain("#DIV/0!");
    expect(parseReceipt(text)?.items[0]).toMatchObject({
      version: 3,
      problems: ["公式出错：月度销售!H4 = #DIV/0!"],
    });
  });
});

describe("刷新", () => {
  const source = {
    sheet: "月度销售",
    range: "J2:K5",
    query_id: "q1",
    columns: ["v.region", "v.amount"],
    header: true,
    request: {},
    at: "",
  };
  it("行数变少：多出来的行清空；变多：往下写；表头那一行不动", () => {
    const fewer = planRefresh(source, {
      data: [{ "v.region": "华东", "v.amount": "30.500000" }],
      annotation: {},
    } as never);
    expect(fewer.range).toBe("J3:K5");
    expect(fewer.values).toEqual([
      ["华东", 30.5],
      [null, null],
      [null, null],
    ]);
    expect(fewer.whole).toBe("J2:K3");
    const more = planRefresh(source, {
      data: Array.from({ length: 5 }, (_, i) => ({ "v.region": `区${i}`, "v.amount": String(i) })),
      annotation: {},
      next_cursor: "x",
    } as never);
    expect(more.range).toBe("J3:K7");
    expect(more.whole).toBe("J2:K7");
    expect(more.truncated).toBe(true);
  });
});

describe("Office 选区 → 引用标签", () => {
  it("编号是 产物@版本#位置，上下文项带位置和文字摘要；发送时按标签取回完整内容", () => {
    const item = selectionItem(
      { id: AID, version: 2, title: "销售" },
      { format: "xlsx", sheet: "月度销售", range: "B2:D5", text: "华东  华南\n华北" },
    );
    expect(item.id).toBe(`${AID}@2#月度销售!B2:D5`);
    expect(item.office).toMatchObject({
      artifact_id: AID,
      version: 2,
      format: "xlsx",
      sheet: "月度销售",
      range: "B2:D5",
      text: "华东 华南 华北",
    });
    const text = `看看 ${markOf({ kind: "office", id: item.id, label: item.label })}`;
    expect(
      fieldsOf(text, (kind, id) => (kind === "office" && id === item.id ? item : undefined))
        .context,
    ).toEqual([item]);
    const doc = selectionItem(
      { id: AID, version: 1, title: "报告" },
      { format: "docx", paragraph: 3, paragraphEnd: 5, text: "一、核心指标" },
    );
    expect(doc.office).toMatchObject({ paragraph: 3, paragraph_end: 5 });
  });
});

describe("查询结果写进格子（和助手服务共用用例）", () => {
  for (const c of cases.cases)
    it(`${c.column} ${JSON.stringify(c.value)}`, () => {
      expect(cellOf(c.column, c.value)).toEqual(c.out);
    });
});
