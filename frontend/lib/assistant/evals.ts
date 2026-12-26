import type { EvalCaseOut, EvalCaseSave, EvalRunOut } from "@/lib/assistant.gen";

import { charCount } from "./line-diff";


export const EVAL_LIMITS = { question: 2000, phrases: 20, phrase: 200, query: 20_000 } as const;

type Expects = EvalCaseSave["expects"];

export type CaseForm = {
  question: string;
  expects: Expects;

  queryText: string;

  phrasesText: string;
  enabled: boolean;
};

export type CaseFormField = "question" | "query" | "phrases";


export const emptyCaseForm = (): CaseForm => ({
  question: "",
  expects: "answer",
  queryText: "",
  phrasesText: "",
  enabled: false,
});

export const caseToForm = (c: EvalCaseOut): CaseForm => ({
  question: c.question,
  expects: c.expects,
  queryText: c.query ? JSON.stringify(c.query, null, 2) : "",
  phrasesText: (c.phrases ?? []).join("\n"),
  enabled: c.enabled ?? false,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);


function parseQuery(text: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const inner = parsed.query;
  if (typeof parsed.model_id !== "string" || !parsed.model_id) return null;
  if (typeof parsed.view !== "string" || !parsed.view) return null;
  if (!isRecord(inner) || !Array.isArray(inner.measures) || inner.measures.length === 0)
    return null;
  if (JSON.stringify(parsed).length > EVAL_LIMITS.query) return null;
  return parsed;
}

export type CaseSaveResult =
  { ok: true; value: EvalCaseSave } | { ok: false; field: CaseFormField };

export function formToCaseSave(form: CaseForm): CaseSaveResult {
  const question = form.question.trim();
  if (!question || charCount(question) > EVAL_LIMITS.question)
    return { ok: false, field: "question" };
  if (form.expects === "answer") {
    const query = parseQuery(form.queryText);
    if (!query) return { ok: false, field: "query" };
    return {
      ok: true,
      value: { question, expects: "answer", query, phrases: [], enabled: form.enabled },
    };
  }
  const phrases = parseLines(form.phrasesText);
  if (
    phrases.length === 0 ||
    phrases.length > EVAL_LIMITS.phrases ||
    phrases.some((p) => charCount(p) > EVAL_LIMITS.phrase)
  )
    return { ok: false, field: "phrases" };
  return {
    ok: true,
    value: { question, expects: form.expects, query: null, phrases, enabled: form.enabled },
  };
}


export function querySummary(
  query: EvalCaseOut["query"],
): { view: string; measures: string[]; dimensions: string[] } | null {
  if (!isRecord(query) || typeof query.view !== "string" || !isRecord(query.query)) return null;
  const names = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  return {
    view: query.view,
    measures: names(query.query.measures),
    dimensions: names(query.query.dimensions),
  };
}


export const lastFinishedRun = (runs: EvalRunOut[] | undefined): EvalRunOut | undefined =>
  runs?.find((r) => r.status === "done");

export const hasRunning = (runs: EvalRunOut[] | undefined): boolean =>
  !!runs?.some((r) => r.status === "running");


function parseLines(text: string): string[] {
  return [
    ...new Set(
      text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}





export function liftOf(
  runs: EvalRunOut[] | undefined,
): { withMemory: number; withoutMemory: number; delta: number } | null {
  const done = (memory: boolean) =>
    runs?.find((r) => r.status === "done" && (r.memory ?? true) === memory && r.total > 0);
  const on = done(true);
  const off = done(false);
  if (!on || !off) return null;
  const withMemory = on.passed / on.total;
  const withoutMemory = off.passed / off.total;
  return { withMemory, withoutMemory, delta: Math.round((withMemory - withoutMemory) * 1e6) / 1e6 };
}
