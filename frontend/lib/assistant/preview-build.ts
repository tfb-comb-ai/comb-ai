





import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { ApiError, api } from "../api";
import { codeApi } from "../code-repo";
import { draftPath } from "../code-change";
import type { CodeDraft, CodePreviewBuild } from "../contracts.gen";
import { t } from "./edit-text";

export type PreviewBuildState = {

  status: "idle" | "pending" | "running" | "success" | "failed" | "discarded";
  error: string;
};





export function previewBuildState(
  builds: CodePreviewBuild[] | undefined,
  dataset: string,
  known: ReadonlySet<string>,
): PreviewBuildState {
  const latest = (builds ?? []).find((b) => b.dataset === dataset && !known.has(b.job_id));
  if (!latest) return { status: "pending", error: "" };
  if (latest.status === "queued" || latest.status === "running") {
    return { status: "running", error: "" };
  }
  if (latest.status === "success") {
    return { status: latest.usable ? "success" : "discarded", error: "" };
  }
  return { status: "failed", error: latest.error || t.previewBuildCancelled() };
}

const MAX_ERROR = 200;
const oneLine = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_ERROR ? `${flat.slice(0, MAX_ERROR)}…` : flat;
};





export function previewBuildRepair(dataset: string, error: string): string {
  return [t.previewRepairHead(dataset), t.repairDataNote(), `- ${oneLine(error)}`].join("\n");
}


export function usePreviewBuild({ spaceId, dataset }: { spaceId: string; dataset: string }) {
  const [run, setRun] = useState<{ changeId: string; known: string[] } | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const known = new Set(run?.known ?? []);
  const builds = useQuery({
    queryKey: ["assistant", "preview-builds", spaceId, run?.changeId],
    enabled: !!run,
    staleTime: 0,
    queryFn: ({ signal }) =>
      api.get<CodePreviewBuild[]>(
        codeApi(spaceId, `/changes/${run!.changeId}/preview/builds`),
        signal,
      ),
    refetchInterval: (query) => {
      const status = previewBuildState(query.state.data, dataset, new Set(run?.known ?? [])).status;
      return status === "pending" || status === "running" ? 2000 : false;
    },
  });
  const state: PreviewBuildState = run
    ? previewBuildState(builds.data, dataset, known)
    : { status: "idle", error: "" };

  async function start() {
    if (starting) return;
    setStarting(true);
    setError("");
    try {
      const draft = await api.get<CodeDraft | null>(draftPath(spaceId));
      if (!draft) throw new Error(t.previewBuildNoDraft());
      const before = await api.get<CodePreviewBuild[]>(
        codeApi(spaceId, `/changes/${draft.id}/preview/builds`),
      );
      await api.post(
        codeApi(
          spaceId,
          `/changes/${draft.id}/preview/datasets/${encodeURIComponent(dataset)}/build`,
        ),
      );
      setRun({ changeId: draft.id, known: before.map((b) => b.job_id) });
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? t.previewBuildForbidden()
          : e instanceof Error
            ? e.message
            : String(e),
      );
    } finally {
      setStarting(false);
    }
  }
  return { state, start, starting, error };
}
