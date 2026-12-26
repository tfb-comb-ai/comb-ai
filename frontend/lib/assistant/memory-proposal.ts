




import { findUnique, insertionFor } from "@/lib/assistant/fuzzy-text";
import { fingerprint } from "@/lib/assistant/proposal-view";

export type MemoryOp =
  { op: "append"; text: string } | { op: "replace_text"; old: string; new: string };
export type MemoryChange =
  | { action: "general"; ops: MemoryOp[] }
  | {
      action: "create";
      title: string;
      description: string;
      body: string;
      bind?: { kind: string; code: string }[];
    }
  | { action: "update"; title: string; ops: MemoryOp[] }
  | { action: "delete"; title: string };
export type MemoryProposal = { summary: string; change: MemoryChange };

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);


function loose(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

const isOp = (op: unknown): op is MemoryOp =>
  isObject(op) &&
  ((op.op === "append" && typeof op.text === "string") ||
    (op.op === "replace_text" && typeof op.old === "string" && typeof op.new === "string"));

function changeOf(value: unknown): MemoryChange | null {
  const change = loose(value);
  if (!isObject(change)) return null;
  const ops =
    Array.isArray(change.ops) && change.ops.every(isOp) ? (change.ops as MemoryOp[]) : null;
  const title = typeof change.title === "string" ? change.title : null;
  switch (change.action) {
    case "general":
      return ops ? { action: "general", ops } : null;
    case "update":
      return ops && title !== null ? { action: "update", title, ops } : null;
    case "delete":
      return title !== null ? { action: "delete", title } : null;
    case "create":
      if (title === null || typeof change.body !== "string") return null;
      return {
        action: "create",
        title,
        description: typeof change.description === "string" ? change.description : "",
        body: change.body,
        bind: Array.isArray(change.bind) ? (change.bind as { kind: string; code: string }[]) : [],
      };
    default:
      return null;
  }
}

export function memoryProposalOf(input: unknown): MemoryProposal | null {
  const value = loose(input);
  if (!isObject(value) || typeof value.summary !== "string") return null;
  const change = changeOf(value.change);
  return change ? { summary: value.summary, change } : null;
}


export function applyOps(body: string, ops: MemoryOp[]): string | null {
  let text = body;
  for (const op of ops) {
    if (op.op === "append") {
      text = text && !text.endsWith("\n") ? `${text}\n${op.text}` : text + op.text;
      continue;
    }
    const match = findUnique(text, op.old);
    if (match.kind !== "one") return null;
    text = text.slice(0, match.start) + insertionFor(text, match, op.new) + text.slice(match.end);
  }
  return text;
}


export function previewBody(
  current: string | undefined,
  change: MemoryChange,
): { before: string; after: string | null } {
  const before = current ?? "";
  if (change.action === "create") return { before: "", after: change.body };
  if (change.action === "delete") return { before, after: "" };
  return { before, after: applyOps(before, change.ops) };
}


export const memoryProposalKey = (callId: string, proposal: MemoryProposal): string =>
  `${callId}:${fingerprint(JSON.stringify([proposal.summary, proposal.change]))}`;



export function targetBody(
  list: { general: { body: string } | null; work: { title: string; body: string }[] },
  change: MemoryChange,
): string | null | undefined {
  if (change.action === "create") return undefined;
  if (change.action === "general") return list.general?.body ?? "";
  return list.work.find((w) => w.title === change.title)?.body ?? null;
}
