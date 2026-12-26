



import { modelApplyText } from "../model-apply-text";
import { ait } from "../office/ai/text";
import { ot } from "../office/text";
import {
  isCreate,
  isEdit,
  LIVE_NOTE,
  QUEUED_NOTE,
  REQUESTED_NOTE,
  type ProposedEdit,
  type SourceChange,
} from "./apply-proposal";
import { textDiff, textsDiff, type WholeDiff } from "../code-diff";
import { applyOps, previewOp, type EditOp } from "./edit-ops";
import { findUnique } from "./fuzzy-text";
import { t } from "./edit-text";
import type { Receipt, ReceiptItem } from "./receipt";
import type { UiPart } from "./tool-groups";

export type Proposal = { summary: string; edits: ProposedEdit[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function readOp(raw: unknown): EditOp | null {
  if (!isObject(raw) || typeof raw.path !== "string") return null;

  const implied = !("op" in raw) && "old" in raw && "new" in raw && !("value" in raw);
  const value = implied ? { ...raw, op: "replace_text" } : raw;
  const path = raw.path;
  if (value.op === "add" || value.op === "replace") {
    return "value" in value ? { op: value.op, path, value: value.value } : null;
  }
  if (value.op === "remove") return { op: "remove", path };
  if (value.op === "replace_text") {
    return typeof value.old === "string" && typeof value.new === "string"
      ? { op: "replace_text", path, old: value.old, new: value.new }
      : null;
  }
  return null;
}





const looseJson = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};
const looseList = (value: unknown): unknown => {
  const parsed = looseJson(value);
  return isObject(parsed) ? [parsed] : parsed;
};

const REPORT_KINDS = ["chart", "dashboard", "dataapp"];
const str = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value : undefined;


function readSource(
  value: Record<string, unknown>,
  kind: "chart" | "dashboard" | "dataapp",
  code: string,
): SourceChange | null {
  const out: SourceChange = { kind, code };
  const name = str(value.name);
  const description = str(value.description);
  if (name) out.name = name;
  if (description) out.description = description;
  if (kind === "chart") {
    const chartId = str(value.chart_id);
    if (!chartId) return null;
    out.chart_id = chartId;
  } else if (kind === "dataapp") {
    const artifactId = str(value.artifact_id);
    if (!artifactId) return null;
    out.artifact_id = artifactId;
    if ("base" in value) {

      const base = looseJson(value.base);
      if (!isObject(base) || !Object.values(base).every((v) => typeof v === "string")) return null;
      out.base = base as Record<string, string>;
    }
  } else {
    const tiles = looseList(value.tiles);
    if (!Array.isArray(tiles) || tiles.length === 0) return null;
    const read = tiles.map((tile) => (isObject(tile) ? str(tile.chart) : undefined));
    if (read.some((chart) => chart === undefined)) return null;
    out.tiles = read.map((chart) => ({ chart: chart! }));
    if ("base" in value) {
      const base = looseJson(value.base);
      if (!isObject(base) || !Object.values(base).every((v) => typeof v === "string")) return null;
      out.base = base as Record<string, string>;
    }
  }
  return out;
}

function readEdit(value: unknown): ProposedEdit | null {
  if (!isObject(value)) return null;
  const { kind, code } = value;
  const known =
    kind === "model" || kind === "dataset" || kind === "doc" || REPORT_KINDS.includes(String(kind));
  if (!known || typeof code !== "string" || !code) return null;

  if (kind === "doc" && code.split("/").pop() !== "AGENTS.md") return null;
  const type = kind as "model" | "dataset" | "chart" | "dashboard" | "dataapp" | "doc";
  if ("create" in value) {

    const create = looseJson(value.create);
    if ("base" in value || "ops" in value || REPORT_KINDS.includes(type)) return null;
    if (!isObject(create) || Object.keys(create).length === 0) return null;
    return { kind: type as "model" | "dataset" | "doc", code, create };
  }
  const hasOps = "ops" in value;
  if (REPORT_KINDS.includes(type) && !hasOps) {
    return readSource(value, type as "chart" | "dashboard" | "dataapp", code);
  }
  if ("chart_id" in value || "artifact_id" in value || "tiles" in value) return null;
  const base = looseJson(value.base);
  const ops = looseList(value.ops);
  if (!isObject(base) || !Object.values(base).every((v) => typeof v === "string")) return null;
  if (!Array.isArray(ops) || ops.length === 0) return null;
  const read = ops.map(readOp);
  if (read.some((op) => op === null)) return null;
  return { kind: type, code, base: base as Record<string, string>, ops: read as EditOp[] };
}


export function proposalOf(input: unknown): Proposal | null {
  if (!isObject(input) || typeof input.summary !== "string" || !input.summary.trim()) return null;
  const list = looseList(input.edits);
  if (!Array.isArray(list) || list.length === 0) return null;
  const edits = list.map(readEdit);
  if (edits.some((edit) => edit === null)) return null;
  return { summary: input.summary.trim(), edits: edits as ProposedEdit[] };
}


export function opText(op: EditOp): string | null {
  if (op.op === "replace_text") return op.new;
  if ((op.op === "add" || op.op === "replace") && typeof op.value === "string") return op.value;
  return null;
}

export type EditedValue = { kind: string; code: string; path: string; value: string };





export function withOverrides<E extends ProposedEdit>(
  edits: E[],
  overrides: Record<string, string>,
): { edits: E[]; edited: EditedValue[] } {
  const edited: EditedValue[] = [];
  const next = edits.map((edit, editIndex) => {
    if (!isEdit(edit)) return edit;
    return {
      ...edit,
      ops: edit.ops.map((op, opIndex): EditOp => {
        const text = opText(op);
        const override = overrides[`${editIndex}:${opIndex}`];
        if (text === null || override === undefined || override === text) return op;
        edited.push({ kind: edit.kind, code: edit.code, path: op.path, value: override });
        if (op.op === "remove") return op;
        return op.op === "replace_text" ? { ...op, new: override } : { ...op, value: override };
      }),
    };
  });
  return { edits: next as E[], edited };
}


export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}





export const proposalKey = (callId: string, proposal: Proposal): string =>
  `${callId}:${fingerprint(JSON.stringify([proposal.summary, proposal.edits]))}`;












export function isConfirmed(parts: UiPart[], part: UiPart): boolean {
  const output = looseJson(part.output);
  if (!isLastCall(parts, part) || part.state !== "output-available") return false;
  if (!isObject(output) || output.proposed !== true) return false;
  if (!part.unfinished) return true;
  const meta = part.callProviderMetadata;
  return isObject(meta) && isObject(meta.shuzi) && meta.shuzi.single_call === true;
}


export function isLastCall(parts: UiPart[], part: UiPart): boolean {
  const last = parts.findLast(
    (other) => other.type.startsWith("tool-") && other.toolCallId === part.toolCallId,
  );
  return last === part;
}

export type CardPhase = "waiting" | "pending" | "resolved" | "ignored" | "unclear";








export function cardPhase(args: {
  partState: string;
  receipt: Receipt | undefined;
  answered: boolean;
  confirmed: boolean;
}): CardPhase {
  if (args.receipt) return "resolved";
  if (args.partState !== "output-available") return "waiting";
  if (args.answered) return "ignored";
  return args.confirmed ? "pending" : "unclear";
}

export type OpView = {
  verb: EditOp["op"];
  path: string;
  before?: string;
  after?: string;

  fuzzy?: boolean;
};



const SHOW_LIMIT = 20_000;

function show(value: unknown): string {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  return text.length > SHOW_LIMIT ? `${text.slice(0, SHOW_LIMIT)}…` : text;
}





export function opViews(definition: unknown, ops: EditOp[]): OpView[] {
  let current = definition;
  return ops.map((op) => {
    const view: OpView = { verb: op.op, path: op.path };
    if (op.op === "replace_text") {

      const target = current === undefined ? undefined : previewOp(current, op).before;
      const match = typeof target === "string" ? findUnique(target, op.old) : null;
      if (match?.kind === "one" && typeof target === "string") {
        view.before = show(target.slice(match.start, match.end));
        if (match.fuzzy) view.fuzzy = true;
      } else {
        view.before = show(op.old);
      }
      view.after = show(op.new);
    } else {

      const before = current === undefined ? undefined : previewOp(current, op).before;
      if (before !== undefined) view.before = show(before);
      if (op.op !== "remove") view.after = show(op.value);
    }
    if (current !== undefined) {
      const next = applyOps(current, [op]);
      if (next.ok) current = next.value;
    }
    return view;
  });
}

const KIND_LABELS: Record<string, () => string> = {
  model: () => t.kindModel(),
  dataset: () => t.kindDataset(),
  chart: () => t.kindChart(),
  dashboard: () => t.kindDashboard(),
  dataapp: () => t.kindDataapp(),
  memory: () => t.kindMemory(),
  doc: () => t.kindDoc(),
  office: () => ot.kindOffice(),
};
export const kindLabel = (kind: string) => KIND_LABELS[kind]?.() ?? kind;


export function itemPhrase(item: ReceiptItem): string {
  switch (item.status) {
    case "applied":
      if (item.kind === "memory") return t.resultMemoryApplied();
      if (item.kind === "component") return t.resultComponentApplied();

      if (item.kind === "office") return ait.officeApplied();
      if (item.message?.startsWith(QUEUED_NOTE)) return t.resultQueued();
      if (item.message?.startsWith(REQUESTED_NOTE)) return modelApplyText.pending();
      return item.message?.startsWith(LIVE_NOTE) ? t.resultLive() : t.resultApplied();
    case "already":
      return t.resultAlready();
    case "conflict":

      if (item.kind === "component") return t.resultInvalid(item.message ?? "");
      return item.created ? t.resultConflictCreate() : t.resultConflict();
    case "invalid":
      return t.resultInvalid(item.message ?? "");
    case "failed":
      return t.resultFailed(item.message ?? "");
    case "skipped":
      return t.resultSkipped();
    case "rejected":
      return t.resultRejected();
    case "undone":
      return t.resultUndone();
  }
}


export function receiptLine(receipt: Receipt): string {
  const parts = receipt.items.map((item) =>
    t.itemLine(
      item.created ? t.createBadge(kindLabel(item.kind)) : kindLabel(item.kind),
      item.code,
      itemPhrase(item),
    ),
  );
  return t.receiptLead(parts.join("；"));
}


export function editorHref(kind: string, code: string, reportFileId?: string): string {
  if (kind === "doc") return `/code?file=${encodeURIComponent(code)}`;
  if (REPORT_KINDS.includes(kind)) {
    return reportFileId ? `/reports?file=${encodeURIComponent(reportFileId)}` : "/reports";
  }
  const id = encodeURIComponent(code);
  return kind === "model" ? `/models/edit?id=${id}` : `/admin/collections/edit?id=${id}`;
}

export type CreateView = { name: string; summary: string[]; json: string };

const items = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
const count = (value: unknown) => (Array.isArray(value) ? value.length : 0);
const text = (value: unknown) => (typeof value === "string" ? value : "");






export function createView(create: Record<string, unknown>): CreateView {
  const summary: string[] = [];
  for (const table of items(create.tables)) {
    const id = text(table.id);
    const name = text(table.name);
    const columns = count(table.columns);
    summary.push(
      name && name !== id ? t.createTableLine(name, id, columns) : t.createTableIdLine(id, columns),
    );
  }
  const native = isObject(create.native) ? create.native : {};
  for (const cube of items(native.cubes)) {
    summary.push(t.createCubeLine(text(cube.name), count(cube.dimensions), count(cube.measures)));
  }
  for (const view of items(native.views)) summary.push(t.createViewLine(text(view.name)));
  return { name: text(create.name), summary, json: JSON.stringify(create, null, 2) };
}





export function wholeDiff(
  before: unknown,
  ops: EditOp[],

  textOf?: (definition: unknown) => string,
): WholeDiff | null {
  if (before === undefined) return null;
  const applied = applyOps(before, ops);
  if (!applied.ok) return null;
  return textOf
    ? textsDiff(textOf(before), textOf(applied.value))
    : textDiff(before, applied.value);
}


export const docText = (definition: unknown): string =>
  (definition as { text?: unknown } | null)?.text?.toString() ?? "";

export { textDiff, type WholeDiff };
