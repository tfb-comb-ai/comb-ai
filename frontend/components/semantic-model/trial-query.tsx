"use client";
import { translate } from "@/i18n/runtime";

import { Loader2 } from "lucide-react";
import { RefreshCw } from "@/components/icons/animated";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import {
  ExploreQuerySheet,
  type DraftInsight,
} from "@/components/model-access/explore-query-sheet";
import { useSpace } from "@/components/space-provider";
import {
  ViewAsBanner,
  ViewAsPicker,
  type ViewAsTarget,
} from "@/components/semantic-model/trial-view-as";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { HelpTip } from "@/components/help-tip";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CodePreviewModel, NativeQueryRequest, SemanticModelDraft } from "@/lib/contracts.gen";
import { useCodeRepo } from "@/lib/code-change";
import { ee } from "@/lib/ee";
import { t } from "@/lib/model-editor-text";
import { t as perfText } from "@/lib/perf/text";
import { canViewAsOthers } from "@/lib/row-policy";
import { previewBase, previewModel, previewSql } from "@/lib/semantic-model-code";
import {
  isLightdashRuntimeSupported,
  LightdashPreviewExplorer,
  lastExploreTiming,
  previewBringBack,
  previewSource,
  useLastExploreQuery,
  type PreviewOpenWith,
} from "@/lightdash/adapter";


export type PreviewHost = {

  canPreview: boolean;

  dirty: boolean;

  key: string;

  prepare: () => Promise<{ change: string; key: string } | null>;

  refresh: () => Promise<boolean>;
};

type Compiled = { model: CodePreviewModel; change: string; key: string };







export function TrialQuery({
  id,
  leading,
  active,
  host,
  draft,
  sourceLabel,
}: {
  id: string;

  leading?: ReactNode;

  active: boolean;
  host: PreviewHost;
  draft: SemanticModelDraft;
  sourceLabel: (cube: string) => string;
}) {
  const space = useSpace().current;
  const spaceId = space?.id ?? "";

  const [viewAs, setViewAs] = useState<ViewAsTarget | null>(null);
  const { level } = useCodeRepo();
  const canViewAs = canViewAsOthers(level, space?.permissions);
  const [compiled, setCompiled] = useState<Compiled>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const stale = !!compiled && (host.dirty || compiled.key !== host.key);


  const refreshedFrom = useRef<string | null>(null);
  async function compile() {
    setBusy(true);
    setError("");
    try {
      const saved = await host.prepare();
      if (!saved) return;
      const model = await previewModel(spaceId, saved.change, id);
      if (refreshedFrom.current && refreshedFrom.current === model.artifact_id)
        toast.info(t.refreshSame());
      refreshedFrom.current = null;
      setCompiled({ model, change: saved.change, key: saved.key });
    } catch (e) {
      refreshedFrom.current = null;

      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }




  const [refreshed, setRefreshed] = useState(0);
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      if (!(await host.refresh())) return;
      refreshedFrom.current = compiled?.model.artifact_id ?? null;
      setRefreshed((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (refreshed) void compile();

  }, [refreshed]);
  const wasActive = useRef(false);
  useEffect(() => {
    const entering = active && !wasActive.current;
    wasActive.current = active;
    if (!entering || !host.canPreview || busy || (compiled && !stale)) return;
    void compile();

  }, [active]);

  const name = draft.name || id;
  const source = useMemo(
    () =>
      compiled &&
      previewSource(compiled.model, {
        name,
        path: previewBase(spaceId, compiled.change),
        spaceId,
        viewAs: viewAs?.id,
      }),
    [compiled, name, spaceId, viewAs?.id],
  );
  const insight = useMemo<DraftInsight | undefined>(
    () =>
      compiled && {

        key: `${compiled.model.artifact_id}:${viewAs?.id ?? ""}`,
        model: draft,
        sourceLabel,
        sql: (request) =>
          previewSql(spaceId, compiled.change, {
            ...request,
            artifact_id: compiled.model.artifact_id,
            ...(viewAs ? { view_as: viewAs.id } : {}),
          }),
      },
    [compiled, draft, sourceLabel, spaceId, viewAs?.id],
  );


  const lastQuery = useLastExploreQuery(true);
  const [openWith, setOpenWith] = useState<PreviewOpenWith>();

  const analyzable =
    compiled &&
    lastQuery &&
    lastQuery.model_id === compiled.model.model &&
    compiled.model.views.includes(lastQuery.view)
      ? lastQuery
      : undefined;

  async function bringBack(variant: NativeQueryRequest): Promise<boolean> {
    if (!source) return false;
    try {
      const out = await previewBringBack(source, variant, spaceId);
      setOpenWith(out.openWith);
      toast.success(perfText.broughtBack());
      if (out.dropped) toast.warning(perfText.broughtBackDropped(out.dropped));
      return true;
    } catch (e) {
      toast.error(perfText.bringBackFailed(e instanceof Error ? e.message : String(e)));
      return false;
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">

      <div
        data-slot="trial-toolbar"
        className="flex h-10 shrink-0 items-center gap-1.5 overflow-x-auto border-b px-3"
      >
        {leading}
        <HelpTip>{translate("host:m_5f1e31150664")}</HelpTip>
        {busy ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span role="status" className="text-muted-foreground inline-flex">
                <Loader2 className="size-3.5 animate-spin" />
                <span className="sr-only">{t.preparingPreview()}</span>
              </span>
            </TooltipTrigger>
            <TooltipContent>{t.preparingPreview()}</TooltipContent>
          </Tooltip>
        ) : null}
        <div className="min-w-2 flex-1" />
        {canViewAs && host.canPreview ? (
          <ViewAsPicker spaceId={spaceId} value={viewAs} onChange={setViewAs} disabled={busy} />
        ) : null}

        {host.canPreview ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void refresh()}>
                <RefreshCw />
                {t.refresh()}
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-72">{t.refreshHint()}</TooltipContent>
          </Tooltip>
        ) : null}
        {host.canPreview ? (
          <Tooltip open={stale && !busy ? undefined : false}>
            <TooltipTrigger asChild>
              <Button
                size="sm"
                variant={!compiled || stale ? "default" : "outline"}
                disabled={busy}
                data-stale={stale || undefined}
                onClick={() => void compile()}
              >
                {stale ? <span className="bg-warning size-1.5 rounded-full" /> : null}
                {translate("common:codeRepo.modelEditor.previewCompile")}
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-72">{translate("host:m_72b22e84ef96")}</TooltipContent>
          </Tooltip>
        ) : null}
        {compiled
          ? ee.trialQueryActions.map((Action, i) => (
              <Action
                key={i}
                space={space}
                analyzable={analyzable}
                clientTiming={() => lastExploreTiming(true)}
                subject={{ id, label: name }}
                previewTarget={{
                  space_id: spaceId,
                  change_id: compiled.change,
                  artifact_id: compiled.model.artifact_id,
                }}
                bringBack={bringBack}
              />
            ))
          : null}
        {insight ? <ExploreQuerySheet draft={insight} /> : null}
      </div>
      {viewAs ? (
        <ViewAsBanner target={viewAs} onExit={() => setViewAs(null)} space={space} />
      ) : null}
      {!host.canPreview && (
        <p className="text-warning px-3 py-2 text-xs">
          {translate("common:codeRepo.modelEditor.previewNeedChange")}
        </p>
      )}
      {error && (
        <Alert variant="destructive" className="m-3 w-auto">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {source && space ? (
        isLightdashRuntimeSupported() ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <LightdashPreviewExplorer
              space={space}
              preview={source}
              view={compiled?.model.views[0]}
              openWith={openWith}
            />
          </div>
        ) : (
          <Alert className="m-3 w-auto">
            <AlertDescription>{translate("host:m_40f5ad66996a")}</AlertDescription>
          </Alert>
        )
      ) : null}
    </div>
  );
}
