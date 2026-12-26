import { describe, expect, it } from "vitest";

import type { EvalCaseOut, EvalRunOut } from "@/lib/assistant.gen";

import {
  caseToForm,
  emptyCaseForm,
  formToCaseSave,
  hasRunning,
  lastFinishedRun,
  querySummary,
  liftOf,
} from "./evals";

const QUERY = {
  model_id: "after_sales",
  view: "refunds",
  query: { measures: ["refunds.amount"], dimensions: ["refunds.region"] },
};

const evalCase = (over: Partial<EvalCaseOut> = {}): EvalCaseOut => ({
  id: "c1",
  question: "2026 年 9 月各区域退款额",
  expects: "answer",
  query: QUERY,
  phrases: [],
  enabled: true,
  source_message_id: null,
  expected_preview: ["12.50"],
  expected_at: "2026-10-20T08:00:00Z",
  expected_by: "admin1",
  warnings: [],
  created_at: "2026-10-20T08:00:00Z",
  updated_at: "2026-10-20T08:00:00Z",
  ...over,
});

const run = (over: Partial<EvalRunOut> = {}): EvalRunOut => ({
  id: "r1",
  status: "done",
  started_by: "admin1",
  started_at: "2026-10-20T08:00:00Z",
  finished_at: "2026-10-20T08:05:00Z",
  prompt_version: "builtin-10.t2.u0.mask",
  total: 3,
  passed: 2,
  not_scored: 0,
  results: [],
  error: null,
  ...over,
});

describe("评测题表单 ↔ 请求体", () => {
  it("新建默认是未启用的草稿：问数题、没有查询", () => {
    const form = emptyCaseForm();
    expect(form).toMatchObject({ expects: "answer", enabled: false, question: "", queryText: "" });
  });

  it("已有的题 → 表单：查询排成多行 JSON，短语一行一条；再转回去和原来一样", () => {
    const form = caseToForm(evalCase());
    expect(form.queryText).toContain("\n");
    const saved = formToCaseSave(form);
    expect(saved).toEqual({
      ok: true,
      value: {
        question: "2026 年 9 月各区域退款额",
        expects: "answer",
        query: QUERY,
        phrases: [],
        enabled: true,
      },
    });
  });

  it("问数题的查询要能解析、有模型 / 视图 / 至少一个度量，否则指出是“查询”这一栏", () => {
    const base = { ...emptyCaseForm(), question: "退款额" };
    for (const queryText of [
      "",
      "{不是 JSON",
      "[]",
      JSON.stringify({ ...QUERY, model_id: "" }),
      JSON.stringify({ model_id: "m", view: "v", query: { measures: [] } }),
      JSON.stringify({ model_id: "m", query: { measures: ["v.a"] } }),
    ]) {
      expect(formToCaseSave({ ...base, queryText })).toEqual({ ok: false, field: "query" });
    }
  });

  it("查询序列化后超过 20000 个字符：拒绝（与服务端一致）", () => {
    const huge = { ...QUERY, query: { measures: ["v.a"], filters: ["x".repeat(20_000)] } };
    expect(
      formToCaseSave({ ...emptyCaseForm(), question: "q", queryText: JSON.stringify(huge) }),
    ).toEqual({ ok: false, field: "query" });
  });

  it("题面去首尾空白，空的或超过 2000 字都不行", () => {
    const base = { ...emptyCaseForm(), queryText: JSON.stringify(QUERY) };
    expect(formToCaseSave({ ...base, question: "   " })).toEqual({ ok: false, field: "question" });
    expect(formToCaseSave({ ...base, question: "问".repeat(2001) })).toEqual({
      ok: false,
      field: "question",
    });
    expect(formToCaseSave({ ...base, question: "  退款额  " })).toMatchObject({
      ok: true,
      value: { question: "退款额" },
    });
  });

  it("ask / missing 题要至少一条短语，不带查询；短语去空行去重，最多 20 条、每条 200 字", () => {
    const base = { ...emptyCaseForm(), question: "上个月的估值", expects: "missing" as const };
    expect(formToCaseSave({ ...base, phrasesText: "  \n" })).toEqual({
      ok: false,
      field: "phrases",
    });
    expect(
      formToCaseSave({
        ...base,
        queryText: JSON.stringify(QUERY),
        phrasesText: "查不到\n\n查不到\n没有这个指标",
      }),
    ).toEqual({
      ok: true,
      value: {
        question: "上个月的估值",
        expects: "missing",
        query: null,
        phrases: ["查不到", "没有这个指标"],
        enabled: false,
      },
    });
    const many = Array.from({ length: 21 }, (_, i) => `短语${i}`).join("\n");
    expect(formToCaseSave({ ...base, phrasesText: many })).toEqual({
      ok: false,
      field: "phrases",
    });
    expect(formToCaseSave({ ...base, phrasesText: "长".repeat(201) })).toEqual({
      ok: false,
      field: "phrases",
    });
  });

  it("问数题不带短语", () => {
    const form = { ...emptyCaseForm(), question: "q", queryText: JSON.stringify(QUERY) };
    const saved = formToCaseSave({ ...form, phrasesText: "应该被丢掉" });
    expect(saved).toMatchObject({ ok: true, value: { phrases: [] } });
  });
});

describe("querySummary：列表里显示这道题查的是什么", () => {
  it("度量、维度、视图", () => {
    expect(querySummary(QUERY)).toEqual({
      view: "refunds",
      measures: ["refunds.amount"],
      dimensions: ["refunds.region"],
    });
  });

  it("没有查询或形状不对：null（ask / missing 题、手写坏的）", () => {
    expect(querySummary(null)).toBeNull();
    expect(querySummary({})).toBeNull();
    expect(querySummary({ view: "v", query: "x" })).toBeNull();
  });
});

describe("运行记录", () => {
  it("“上次评测”取最近一次正常跑完的；中止的不算（它的通过数只是一部分）", () => {
    const runs = [
      run({ id: "newest", status: "failed", passed: 1, total: 1 }),
      run({ id: "ok", status: "done" }),
      run({ id: "older", status: "done", passed: 0 }),
    ];
    expect(lastFinishedRun(runs)?.id).toBe("ok");
  });

  it("从没跑完过：没有", () => {
    expect(lastFinishedRun([])).toBeUndefined();
    expect(
      lastFinishedRun([run({ status: "running" }), run({ status: "failed" })]),
    ).toBeUndefined();
    expect(lastFinishedRun(undefined)).toBeUndefined();
  });

  it("有没有在跑的：决定按钮禁用和要不要继续轮询", () => {
    expect(hasRunning([run(), run({ status: "running" })])).toBe(true);
    expect(hasRunning([run(), run({ status: "failed" })])).toBe(false);
    expect(hasRunning(undefined)).toBe(false);
  });
});

describe("liftOf：带 / 不带记忆的通过率对比", () => {
  const run = (over: Partial<EvalRunOut>): EvalRunOut => ({
    id: Math.random().toString(),
    status: "done",
    memory: true,
    started_by: "admin1",
    started_at: "2026-10-31T00:00:00Z",
    finished_at: "2026-10-31T00:01:00Z",
    prompt_version: "builtin-31.t0.u1",
    total: 10,
    passed: 8,
    not_scored: 0,
    results: [],
    error: null,
    ...over,
  });

  it("各取最近一次完成的：通过率和差值（百分点）", () => {
    const lift = liftOf([
      run({ memory: true, passed: 9 }),
      run({ memory: false, passed: 6 }),
      run({ memory: true, passed: 1 }),
    ]);
    expect(lift).toEqual({ withMemory: 0.9, withoutMemory: 0.6, delta: 0.3 });
  });

  it("只有一种、或者还没跑完：不编一个差值", () => {
    expect(liftOf([run({ memory: true })])).toBeNull();
    expect(liftOf([run({ memory: true }), run({ memory: false, status: "running" })])).toBeNull();
    expect(liftOf([run({ memory: true }), run({ memory: false, total: 0 })])).toBeNull();
  });
});
