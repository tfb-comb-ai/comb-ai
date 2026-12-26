








import { fingerprint } from "@/lib/assistant/proposal-view";

export type OfficeFormat = "xlsx" | "docx" | "pptx" | "md";


export type SourceRef = { query_id: string; columns: string[]; header?: boolean };


export type MdChange =
  | { op: "replace_text"; line: number; old: string; new: string }
  | { op: "replace_lines"; start: number; end: number; text: string }
  | { op: "insert_lines"; after: number; text: string };





export interface CommandChange {
  command: string;
  params: Record<string, unknown>;
  source?: SourceRef;
}


export type LegacyChange = { op: string; [key: string]: unknown };

export type OfficeChange = MdChange | CommandChange | LegacyChange;

const MD_OPS = ["replace_text", "replace_lines", "insert_lines"];

export interface OfficeProposal {
  summary: string;
  artifactId: string;
  baseVersion: number;
  format: OfficeFormat;
  changes: OfficeChange[];

  sources: Record<string, Record<string, unknown>>;
  notes: string[];

  legacy: boolean;
}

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

const FORMATS = new Set<string>(["xlsx", "docx", "pptx", "md"]);

const isCommand = (c: unknown): c is CommandChange =>
  isObject(c) && typeof c.command === "string" && isObject(c.params);





export function officeProposalOf(input: unknown, output: unknown): OfficeProposal | null {
  const args = loose(input);
  const out = loose(output);
  if (!isObject(args) || !isObject(out) || out.proposed !== true) return null;
  const format = out.format;
  if (typeof format !== "string" || !FORMATS.has(format)) return null;
  const changes = loose(out.changes ?? args.changes);
  if (!Array.isArray(changes) || !changes.length) return null;
  const isOp = (c: unknown) => isObject(c) && typeof c.op === "string";
  const md = format === "md";
  if (
    md
      ? !changes.every((c) => isOp(c) && MD_OPS.includes(String(c.op)))
      : !changes.every((c) => isCommand(c) || isOp(c))
  )
    return null;
  const legacy = !md && !changes.every(isCommand);
  const artifactId = String(out.artifact_id ?? args.artifact_id ?? "");
  const baseVersion = Number(out.base_version ?? args.base_version);
  if (!artifactId || !Number.isInteger(baseVersion) || baseVersion < 1) return null;
  const sources = isObject(out.sources)
    ? (Object.fromEntries(Object.entries(out.sources).filter(([, v]) => isObject(v))) as Record<
        string,
        Record<string, unknown>
      >)
    : {};
  return {
    summary: typeof args.summary === "string" ? args.summary : "",
    artifactId,
    baseVersion,
    format: format as OfficeFormat,
    changes: changes as OfficeChange[],
    sources,
    notes: Array.isArray(out.notes)
      ? out.notes.filter((n): n is string => typeof n === "string")
      : [],
    legacy,
  };
}


export const officeProposalKey = (callId: string, proposal: OfficeProposal): string =>
  `${callId}:${fingerprint(JSON.stringify([proposal.artifactId, proposal.baseVersion, proposal.changes]))}`;


export function splitRange(text: string): [string | null, string] {
  const quoted = /^'((?:[^']|'')+)'!(.+)$/.exec(text.trim());
  if (quoted) return [quoted[1]!.replace(/''/g, "'"), quoted[2]!];
  const at = text.lastIndexOf("!");
  return at < 0 ? [null, text.trim()] : [text.slice(0, at), text.slice(at + 1)];
}
