"use client";

import "./installUpstreamWarningFilter";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { ReportDirtyContext } from "../unsaved";
import { LightdashShell } from "./LightdashShell";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { peekSharedHandoff, readHandoff, readSharedHandoff } from "../explore-handoff";
import { usePageOpening } from "@/components/page-opening-provider";
import { useKeptTabKey } from "@/components/keep-alive";
import { HOME_PATH } from "@/lib/page-tabs";
import { readTabState, writeTabState } from "@/lib/tab-state";
import { dashboardPath, explorerInitialPath, savedChartPath, toHostUrl } from "./routing";
import { previewExploreName, type PreviewSource } from "../preview";





function useLastPath(what: string, first: string) {
  const kept = useKeptTabKey();

  const tabKey = kept === HOME_PATH ? null : kept;
  const [initialPath] = useState(() => {
    const last = tabKey
      ? (readTabState(tabKey, "lightdash.path") as { what: string; path: string } | undefined)
      : undefined;

    const host = (path: string) => toHostUrl(path.split("?")[0]);
    return last?.what === what && host(last.path) === host(first) ? last.path : first;
  });
  const onPath = useCallback(
    (path: string) => {
      if (tabKey) writeTabState(tabKey, "lightdash.path", { what, path });
    },
    [tabKey, what],
  );
  return { initialPath, onPath };
}

function KeptShell({
  what,
  initialPath,
  ...shell
}: Omit<Parameters<typeof LightdashShell>[0], "onPath"> & { what: string }) {
  return <LightdashShell {...shell} {...useLastPath(what, initialPath)} />;
}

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

  const what = JSON.stringify([space.id, model, view, explore, handoff]);
  return <KeptShell key={path} what={what} space={space} initialPath={path} />;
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
      <KeptShell
        key={fileId}
        what={fileId}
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
      <KeptShell
        key={fileId}
        what={fileId}
        space={space}
        reportId={fileId}
        initialPath={dashboardPath(space.id, fileId)}
        readOnly={readOnly}
      />
    </ReportDirtyContext.Provider>
  );
}
