import type { ArtifactDetail, ArtifactVersionOut } from "@/lib/assistant.gen";
import type { UiPart } from "./tool-groups";

export type ArtifactKind = ArtifactDetail["kind"];

export type ArtifactRef = {
  id: string;
  version: number;
  step: number;
  kind: ArtifactKind;
  title: string;
};

const KINDS = new Set<string>(["report", "html", "svg", "mermaid"]);
const EXTENSIONS: Record<ArtifactKind, string> = {
  report: "md",
  html: "html",
  svg: "svg",
  mermaid: "mmd",

  office: "json",
};

export const fileExtension = (kind: ArtifactKind) => EXTENSIONS[kind];


export function artifactFromPart(part: UiPart): ArtifactRef | null {
  if (part.type !== "tool-write_artifact" && part.type !== "tool-edit_artifact") return null;
  if (part.state !== "output-available") return null;
  const output = part.output as Record<string, unknown> | null | undefined;
  if (!output || typeof output !== "object") return null;
  const { artifact_id: id, version, kind, title, step } = output;
  if (typeof id !== "string" || typeof version !== "number" || typeof title !== "string")
    return null;
  if (typeof kind !== "string" || !KINDS.has(kind)) return null;
  return {
    id,
    version,
    step: typeof step === "number" ? step : 0,
    kind: kind as ArtifactKind,
    title,
  };
}

export const latestOf = (versions: ArtifactVersionOut[]): ArtifactVersionOut | undefined =>
  versions.reduce<ArtifactVersionOut | undefined>(
    (best, v) => (!best || v.version > best.version ? v : best),
    undefined,
  );
