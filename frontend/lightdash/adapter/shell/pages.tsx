"use client";

import "./installUpstreamWarningFilter";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { ReportDirtyContext } from "../unsaved";
import { LightdashShell } from "./LightdashShell";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { peekSharedHandoff, readHandoff, readSharedHandoff } from "../explore-handoff";
import { usePageOpening } from "@/components/page-opening-provider";
import { dashboardPath, explorerInitialPath, savedChartPath } from "./routing";
import { previewExploreName, type PreviewSource } from "../preview";

export function LightdashExplorer({
  space,
  model,
  view,
  explore,
  handoff,
}: {
  space: SpaceSummary;
  model?: string;
  view?: string;

  explore?: string;

  handoff?: string;
}) {
  const { account } = usePageOpening();

  const search = useMemo(
    () =>
      readHandoff(handoff, undefined, account) ?? peekSharedHandoff(handoff, account) ?? undefined,
    [handoff, account],
  );
  useEffect(() => {
    if (search !== undefined) readSharedHandoff(handoff, account);
  }, [handoff, account, search]);
  const path = explorerInitialPath(space.id, { model, view, explore, search });

  return <LightdashShell key={path} space={space} initialPath={path} />;
}



export function LightdashPreviewExplorer({
  space,
  preview,
  view,
  openWith,
}: {
  space: SpaceSummary;
  preview: PreviewSource;

  view?: string;

  openWith?: { route: string; nonce: number };
}) {
  const last = useRef<string | undefined>(undefined);
  const onPath = useCallback((path: string) => void (last.current = path), []);
  const first = `/projects/${space.id}/tables${view ? `/${encodeURIComponent(previewExploreName(preview.model.id, view))}` : ""}`;

  const opened = useRef(0);
  if (openWith && openWith.nonce !== opened.current) {
    opened.current = openWith.nonce;
    last.current = openWith.route;
  }
  return (
    <LightdashShell

      key={`${preview.artifactId}:${preview.viewAs ?? ""}:${opened.current}`}
      space={space}
      preview={preview}
      initialPath={last.current ?? first}
      onPath={onPath}
    />
  );
}


type EditorProps = {
  space: SpaceSummary;
  fileId: string;
  onDirtyChange?: (dirty: boolean) => void;

  readOnly?: boolean;
};

export function LightdashSavedChart({ space, fileId, onDirtyChange, readOnly }: EditorProps) {
  return (
    <ReportDirtyContext.Provider value={onDirtyChange ?? null}>
      <LightdashShell
        key={fileId}
        space={space}
        reportId={fileId}
        initialPath={savedChartPath(space.id, fileId)}
        readOnly={readOnly}
      />
    </ReportDirtyContext.Provider>
  );
}

export function LightdashDashboard({ space, fileId, onDirtyChange, readOnly }: EditorProps) {
  return (
    <ReportDirtyContext.Provider value={onDirtyChange ?? null}>
      <LightdashShell
        key={fileId}
        space={space}
        reportId={fileId}
        initialPath={dashboardPath(space.id, fileId)}
        readOnly={readOnly}
      />
    </ReportDirtyContext.Provider>
  );
}
