






import { api, ApiError } from "@/lib/api";
import type {
  ArtifactDetail,
  OfficeDryRunOut,
  OfficeExecOut,
  OfficeLost,
} from "@/lib/assistant.gen";

import { rollbackFile } from "../api";
import type { CommandChange, MdChange, OfficeProposal } from "./ops";
import { ait } from "./text";

const BASE = "/assistant/sessions";

export type DiffRow = { where: string; before: string; after: string };
export type DiffBlock = { op: string; where: string; rows: DiffRow[]; more?: number };






export type OfficeImpact = {
  fidelity: "clean" | "lossy" | "unchecked" | null;
  problems: string[];
  lost: OfficeLost[];
  warnings: string[];
};

export const impactOf = (
  out: Pick<OfficeDryRunOut, "fidelity" | "problems" | "lost" | "warnings">,
): OfficeImpact => ({
  fidelity: out.fidelity ?? null,
  problems: out.problems ?? [],
  lost: out.lost ?? [],
  warnings: out.warnings ?? [],
});






export function impactNotice(impact: OfficeImpact): {
  tone: "warn" | "muted" | null;
  lossy: boolean;
  items: string[];
} {
  const lossy = impact.fidelity === "lossy";
  const items = impact.problems.length
    ? impact.problems
    : [...impact.lost.map((l) => (l.where ? `${l.where}：${l.text}` : l.text)), ...impact.warnings];
  if (lossy || impact.problems.length) return { tone: "warn", lossy, items };
  if (impact.fidelity === "unchecked") return { tone: "muted", lossy, items };
  return { tone: null, lossy, items: [] };
}

export type Verdict =
  | {
      status: "ready";
      version: number;

      run: { blocks: DiffBlock[]; readback: string };

      impact: OfficeImpact;
    }
  | { status: "already" | "conflict"; version: number; message?: string }
  | { status: "invalid"; version: number; message: string }
  | { status: "unavailable"; version: number };


export function blocksOf(proposal: OfficeProposal): DiffBlock[] {
  if (proposal.format !== "md")
    return (proposal.changes as CommandChange[]).map((c) => ({
      op: c.command,
      where: JSON.stringify(c.params).slice(0, 160),
      rows: [],
    }));
  return (proposal.changes as MdChange[]).map((c) => ({
    op: c.op,
    where:
      c.op === "insert_lines"
        ? ait.afterLine(c.after)
        : c.op === "replace_text" || c.start === c.end
          ? ait.lineLabel(c.op === "replace_text" ? c.line : c.start)
          : ait.linesLabel(c.start, c.end),
    rows: [
      c.op === "replace_text"
        ? { where: "", before: c.old, after: c.new }
        : { where: "", before: "", after: c.text },
    ],
  }));
}

export const artifactKey = (sessionId: string, artifactId: string) =>
  ["assistant", "artifact", sessionId, artifactId, false] as const;

export const fetchArtifact = (sessionId: string, artifactId: string) =>
  api.get<ArtifactDetail>(`${BASE}/${sessionId}/artifacts/${artifactId}`);


export async function evaluate(
  sessionId: string,
  proposal: OfficeProposal,
  ref: { messageId: string; callId: string; locale: string },
): Promise<Verdict> {
  let out: OfficeDryRunOut;
  try {
    out = await api.post<OfficeDryRunOut>(
      `${BASE}/${sessionId}/office/${proposal.artifactId}/assistant/dry-run`,
      { message_id: ref.messageId, call_id: ref.callId, locale: ref.locale },
    );
  } catch (error) {
    if (error instanceof ApiError && error.code === "OFFICE_EXEC_UNAVAILABLE")
      return { status: "unavailable", version: proposal.baseVersion };
    throw error;
  }
  if (out.status === "conflict" || out.status === "already")
    return { status: out.status, version: out.latest_version };
  if (out.status !== "ready")
    return { status: "invalid", version: out.latest_version, message: out.message || out.status };
  return {
    status: "ready",
    version: out.latest_version,
    run: { blocks: blocksOf(proposal), readback: (out.output ?? []).join("\n") },
    impact: impactOf(out),
  };
}







export async function undoApplied(
  sessionId: string,
  artifactId: string,
  applied: number,
  base: number,
  messageId?: string,
): Promise<ArtifactDetail | null> {
  const detail = await fetchArtifact(sessionId, artifactId);
  if (detail.latest_version !== applied) return null;
  const version = detail.versions.find((v) => v.version === applied);
  if (version?.source !== "assistant") return null;
  if (messageId && version.message_id && version.message_id !== messageId) return null;

  return rollbackFile(artifactId, base);
}






export async function executeOnServer(
  sessionId: string,
  proposal: OfficeProposal,
  ref: { messageId: string; callId: string },
  locale: string,
): Promise<OfficeExecOut | null> {
  try {
    return await api.post<OfficeExecOut>(
      `${BASE}/${sessionId}/office/${proposal.artifactId}/assistant/execute`,
      { message_id: ref.messageId, call_id: ref.callId, locale },
    );
  } catch (error) {
    if (error instanceof ApiError && error.code === "OFFICE_EXEC_UNAVAILABLE") return null;
    throw error;
  }
}


export async function serverExecution(
  sessionId: string,
  proposal: OfficeProposal,
  ref: { messageId: string; callId: string },
): Promise<OfficeExecOut | null> {
  const query = new URLSearchParams({ message_id: ref.messageId, call_id: ref.callId });
  try {
    return await api.get<OfficeExecOut>(
      `${BASE}/${sessionId}/office/${proposal.artifactId}/assistant/execution?${query}`,
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}
