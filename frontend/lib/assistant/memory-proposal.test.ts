import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  applyOps,
  memoryProposalKey,
  memoryProposalOf,
  previewBody,
  targetBody,
} from "./memory-proposal";


const shared = JSON.parse(
  readFileSync(
    join(__dirname, "..", "..", "..", "assistant", "tests", "memory_ops.cases.json"),
    "utf8",
  ),
) as {
  cases: { name: string; body: string; ops: never[]; result?: string; error?: string }[];
};

describe("applyOps：和服务端同一套规则", () => {
  for (const c of shared.cases) {
    it(c.name, () => {
      expect(applyOps(c.body, c.ops)).toBe(c.error ? null : c.result);
    });
  }
});

describe("memoryProposalOf：大模型原样的入参也读得懂", () => {
  const change = { action: "update", title: "销售口径", ops: [{ op: "append", text: "含税" }] };

  it("对象、JSON 字符串的 change、整个入参是字符串都认", () => {
    const want = { summary: "补一句", change };
    expect(memoryProposalOf({ summary: "补一句", change })).toEqual(want);
    expect(memoryProposalOf({ summary: "补一句", change: JSON.stringify(change) })).toEqual(want);
    expect(memoryProposalOf(JSON.stringify({ summary: "补一句", change }))).toEqual(want);
  });

  it("形状不对就是 null（卡片不画）", () => {
    expect(memoryProposalOf({ summary: "x", change: { action: "rename" } })).toBeNull();
    expect(memoryProposalOf({ summary: "x" })).toBeNull();
    expect(memoryProposalOf(null)).toBeNull();
  });
});

describe("previewBody：改前 / 改后", () => {
  it("改已有的：套在现在的正文上；套不上时改后是 null", () => {
    const change = {
      action: "update" as const,
      title: "t",
      ops: [{ op: "replace_text" as const, old: "含税", new: "不含税" }],
    };
    expect(previewBody("销售额含税", change)).toEqual({
      before: "销售额含税",
      after: "销售额不含税",
    });
    expect(previewBody("销售额按发票", change)).toEqual({ before: "销售额按发票", after: null });
  });

  it("新建：改前是空的；删除：改后是空的", () => {
    const create = {
      action: "create" as const,
      title: "t",
      description: "d",
      body: "正文",
      bind: [],
    };
    expect(previewBody(undefined, create)).toEqual({ before: "", after: "正文" });
    expect(previewBody("旧的", { action: "delete", title: "t" })).toEqual({
      before: "旧的",
      after: "",
    });
  });
});

describe("memoryProposalKey：调用 id + 内容指纹", () => {
  it("同一个调用 id、内容不同，键也不同（有的服务商每轮都从 call_1 起编）", () => {
    const a = { summary: "a", change: { action: "delete" as const, title: "x" } };
    const b = { summary: "b", change: { action: "delete" as const, title: "x" } };
    expect(memoryProposalKey("call_1", a)).not.toBe(memoryProposalKey("call_1", b));
    expect(memoryProposalKey("call_1", a)).toBe(memoryProposalKey("call_1", { ...a }));
  });
});

describe("targetBody：改 / 删的那份还在不在", () => {
  const list = {
    general: null,
    work: [{ title: "销售口径", body: "销售额含税" }],
  };

  it("在：给出它现在的正文；新建没有目标；通用说明没写过是空串", () => {
    expect(targetBody(list, { action: "update", title: "销售口径", ops: [] })).toBe("销售额含税");
    expect(
      targetBody(list, { action: "create", title: "x", description: "", body: "b" }),
    ).toBeUndefined();
    expect(targetBody(list, { action: "general", ops: [] })).toBe("");
  });

  it("提议之后被删掉了：null（卡片只能拒绝，不能把“追加”显示成对空正文的改动）", () => {
    expect(targetBody(list, { action: "update", title: "别的", ops: [] })).toBeNull();
    expect(targetBody(list, { action: "delete", title: "别的" })).toBeNull();
  });
});
