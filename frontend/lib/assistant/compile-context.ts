




import { api } from "../api";
import { draftPath, fetchResource, type CodeResourceKind } from "../code-change";
import type { CodeDraft } from "../contracts.gen";
import type { ArtifactDetail } from "../assistant.gen";
import type { AssistantIndex } from "./charts";
import type { CompileContext } from "./compile-source";

const SESSIONS = "/assistant/sessions";

export function compileContext(args: {
  spaceId: string;
  sessionId: string;
  owner: string;
  index: AssistantIndex;

  live?: boolean;
}): CompileContext {
  const { spaceId, sessionId, owner, index, live = false } = args;
  return {
    spaceId,
    owner,
    index,
    loadChartDocument: async (request, chart, who, space) => {
      const { loadChartDocument } = await import("@/lightdash/adapter");
      return loadChartDocument(request, chart, who, space) as never;
    },
    fetchArtifact: async (artifactId) => {
      const detail = await api.get<ArtifactDetail>(
        `${SESSIONS}/${sessionId}/artifacts/${artifactId}`,
      );
      const latest = detail.versions.find((v) => v.version === detail.latest_version);
      if (!latest) throw new Error("这份产物读不到最新版本");
      return {
        kind: detail.kind,
        content: latest.content,
        versions: detail.versions.map((v) => v.content),
        origin: detail.origin,
      };
    },
    existing: async (kind, code) => {
      if (live) return fetchResource(spaceId, null, kind as CodeResourceKind, code);
      const draft = await api.get<CodeDraft | null>(draftPath(spaceId));
      return fetchResource(spaceId, draft?.id ?? null, kind as CodeResourceKind, code);
    },
  };
}
