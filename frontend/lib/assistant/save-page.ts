










import { api } from "../api";
import { readRef, type ApplyState } from "../code-apply";
import { baseOf, fetchResource, reportId } from "../code-change";
import type {
  ArtifactDetail,
  ArtifactPublishCheck,
  ArtifactSavedRequest,
  MyArtifact,
  PageSaved,
} from "../assistant.gen";
import { applyProposal, appliedNote, liveMode, type SourceChange } from "./apply-proposal";
import { EMPTY_INDEX } from "./charts";
import { compileContext } from "./compile-context";
import { compileSource } from "./compile-source";

const SESSIONS = "/assistant/sessions";


export type SaveTarget = { code: string; name: string; parent: string };


export function existingTarget(artifact: {
  saved_to?: PageSaved | null;
  origin?: { kind: string; code: string; name: string; space_id: string } | null;
}): { spaceId: string; code: string; name: string } | null {
  if (artifact.saved_to)
    return {
      spaceId: artifact.saved_to.space_id,
      code: artifact.saved_to.code,
      name: artifact.saved_to.name,
    };
  if (artifact.origin?.kind === "dataapp")
    return {
      spaceId: artifact.origin.space_id,
      code: artifact.origin.code,
      name: artifact.origin.name,
    };
  return null;
}





export async function savedReportRef(
  saved: PageSaved | null | undefined,
  currentSpaceId: string | null | undefined,
): Promise<{ kind: "dataapp"; id: string; space?: string } | null> {
  if (!saved || saved.state !== "live") return null;
  const id = await reportId(saved.space_id, "dataapp", saved.code);
  return saved.space_id === currentSpaceId
    ? { kind: "dataapp", id }
    : { kind: "dataapp", id, space: saved.space_id };
}


export const savedIsBehind = (artifact: { latest_version: number; saved_to?: PageSaved | null }) =>
  !!artifact.saved_to && artifact.saved_to.version < artifact.latest_version;

export const publishCheck = (sessionId: string, artifactId: string) =>
  api.get<ArtifactPublishCheck>(`${SESSIONS}/${sessionId}/artifacts/${artifactId}/publish-check`);

export const markSaved = (sessionId: string, artifactId: string, body: ArtifactSavedRequest) =>
  api.put<ArtifactDetail>(`${SESSIONS}/${sessionId}/artifacts/${artifactId}/saved`, body);

export const myArtifactsPath = (spaceId: string | null | undefined) =>
  `/assistant/artifacts?limit=200${spaceId ? `&space_id=${encodeURIComponent(spaceId)}` : ""}`;

export const listMyArtifacts = (spaceId: string | null | undefined, signal?: AbortSignal) =>
  api.get<MyArtifact[]>(myArtifactsPath(spaceId), signal);

export type SaveResult =

  | { ok: true; state: "live" | "draft"; created: boolean; note: string }
  | { ok: false; message: string };

const inside = (parent: string, code: string) => (parent ? `${parent}/${code}` : code);





export async function savePage(args: {
  spaceId: string;
  sessionId: string;
  artifactId: string;
  target: SaveTarget;
  update: boolean;
  state: ApplyState;
  draftId: string | null;
}): Promise<SaveResult> {
  const { spaceId, sessionId, artifactId, target, state, draftId } = args;
  let update = args.update;
  let base: Record<string, string> | undefined;
  if (update) {

    const current = await fetchResource(
      spaceId,
      readRef(state, draftId, "dataapp", target.code),
      "dataapp",
      target.code,
    );

    if (current) base = baseOf(current);
    else update = false;

    if (current) {
      const html = (current.definition as { config?: { html?: string } } | null)?.config?.html;
      const page = await compileContext({
        spaceId,
        sessionId,
        owner: "",
        index: EMPTY_INDEX,
      }).fetchArtifact(artifactId);
      if (page.content === html) return { ok: true, state: "live", created: false, note: "" };
    }
  }
  const edit: SourceChange = {
    kind: "dataapp",
    code: target.code,
    name: target.name,
    artifact_id: artifactId,
    ...(base ? { base } : {}),
  };
  const live = liveMode(state, [edit]) === "sync";
  const ctx = compileContext({ spaceId, sessionId, owner: "", index: EMPTY_INDEX, live });
  const outcome = await applyProposal({
    spaceId,
    sessionId,
    edits: [edit],
    live,
    compile: async (item) => {
      const compiled = await compileSource(item, ctx);

      if ("create" in compiled.change)
        compiled.change.directory = inside(target.parent, target.code);
      return compiled;
    },
  });
  const item = outcome.items[0];
  if (!item) return { ok: false, message: "" };
  if (item.status === "applied" || item.status === "already")
    return {
      ok: true,
      state: live ? "live" : "draft",
      created: !update,
      note: appliedNote(item),
    };
  return { ok: false, message: item.message ?? item.status };
}


export function matchArtifact(item: Pick<MyArtifact, "title" | "session_title">, query: string) {
  const q = query.trim().toLocaleLowerCase();
  return (
    !q ||
    item.title.toLocaleLowerCase().includes(q) ||
    item.session_title.toLocaleLowerCase().includes(q)
  );
}
