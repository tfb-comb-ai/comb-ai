"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { api } from "@/lib/api";
import type { QueryResult } from "@/lib/contracts.gen";
import { toExplorerData, type ExplorerTool } from "@/lib/explorer-data";
import {
  explorerIdentity,
  fetchExplorerResult,
  isDatasetBinding,
  sourceHint,
  sourceLabel,
  type ExplorerBinding,
} from "@/lib/explorer-source";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { onKeptDropped, useKeptBusy, useKeptTabKey } from "@/components/keep-alive";
import { ConfigToolbar, type ExplorerControls } from "./config-toolbar";
const Perspective = dynamic(() => import("./perspective-editor"), {
  ssr: false,
  loading: () => <Skeleton className="h-96" />,
});
const isEmptyConfig = (config: unknown) =>
  config == null ||
  (Array.isArray(config)
    ? config.length === 0
    : typeof config === "object" && !Object.keys(config).length);

export function ModelExplorer({
  binding,
  tool,
  owner,
  modelPicker,
  initialConfig,
  onEditorReady,
  readOnly = false,
  canExport = true,
  beforeExport,
  reportId,
}: {
  binding: ExplorerBinding;
  tool: ExplorerTool;
  owner: string;
  modelPicker: ReactNode;
  initialConfig?: unknown;
  onEditorReady?: (controls: ExplorerControls | null) => void;
  readOnly?: boolean;
  canExport?: boolean;
  beforeExport?: () => Promise<void>;

  reportId?: string;
}) {
  const { locale: uiLocale } = useLocale();

  const [controls, setControls] = useState<ExplorerControls | null>(null),
    [error, setError] = useState(""),
    [result, setResult] = useState<QueryResult | null>(null),
    [retry, setRetry] = useState(0),
    [loading, setLoading] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const ready = useCallback((value: ExplorerControls | null) => setControls(value), []);
  const failed = useCallback((message: string) => setError(message), []);
  const resumed = useRef<ExplorerControls | null>(null);
  useEffect(() => {
    if (!controls || !onEditorReady) return;
    const skip = controls.resumed && resumed.current !== controls;
    if (skip) resumed.current = controls;
    let cancelled = false;
    void (async () => {
      try {


        if (!skip && !isEmptyConfig(initialConfig)) await controls.restore(initialConfig);
        controls.settled?.();
        if (!cancelled) onEditorReady(controls);
      } catch (e) {
        if (!cancelled) failed(e instanceof Error ? e.message : translate("host:m_1e11924d2d85"));
      }
    })();
    return () => {
      cancelled = true;
      onEditorReady(null);
    };
  }, [controls, initialConfig, onEditorReady, failed]);
  const keptKey = useKeptTabKey();
  const asked = useRef<unknown[]>([]);
  const fetching = useRef(0);
  useKeptBusy(() => fetching.current > 0);
  useEffect(() => {
    if (tool === "graphic") return;

    const wanted = [binding, retry, reportId];
    if (keptKey && asked.current.length && wanted.every((v, i) => v === asked.current[i])) return;
    asked.current = wanted;
    ctrl.current?.abort();
    const abort = new AbortController();
    ctrl.current = abort;
    fetching.current += 1;
    setLoading(true);
    setError("");
    setResult(null);
    void fetchExplorerResult(
      binding,
      (path, body) =>
        api.request<QueryResult>(path, { method: "POST", body, signal: abort.signal }),
      abort.signal,
      reportId,
    )
      .then((data) => {
        if (!abort.signal.aborted) setResult(data);
      })
      .catch((e) => {
        if (!abort.signal.aborted)
          setError(e instanceof Error ? e.message : translate("host:m_b78cd049a052"));
      })
      .finally(() => {
        fetching.current -= 1;
        if (!abort.signal.aborted) setLoading(false);
      });

    if (keptKey) onKeptDropped(keptKey, () => abort.abort());
    else return () => abort.abort();
  }, [binding, tool, retry, reportId, keptKey]);
  const identity = explorerIdentity(
    binding,
    tool,
    result?.columns.map((c) => c.name),
  );
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div
        aria-label={translate("host:m_086954dada25")}
        className="bg-card flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1.5"
      >
        {modelPicker}
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={translate("host:m_0b39f1257890")}
              title={translate("host:m_0b39f1257890")}
            >
              <Info />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="flex max-h-[60dvh] flex-col gap-2 overflow-auto text-sm"
          >
            <p className="font-medium">{sourceLabel(binding)}</p>
            <p className="text-muted-foreground">{sourceHint(binding)}</p>
            {!isDatasetBinding(binding) && (
              <p className="text-muted-foreground text-xs break-all">
                {" "}
                {translate("host:m_b5a7476294e6")} {binding.model.artifact_id}
              </p>
            )}
            {result && toExplorerData(result).exactFields.length > 0 && (
              <p className="text-muted-foreground text-xs">
                {" "}
                {translate("host:m_9103bff322a9")}
                {toExplorerData(result).exactFields.join("、")}。
              </p>
            )}
          </PopoverContent>
        </Popover>
        {owner && !readOnly && (
          <ConfigToolbar
            identity={identity}
            owner={owner}
            controls={controls}
            transferOnly={!!onEditorReady}
            canExport={canExport}
            beforeExport={beforeExport}
          />
        )}
      </div>
      {error && (
        <Alert variant="destructive" className="shrink-0 rounded-none border-x-0 border-t-0">
          <AlertDescription className="max-h-20 overflow-auto">{error}</AlertDescription>
        </Alert>
      )}
      <div
        data-explorer-content
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        {tool === "graphic" ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
            <p className="text-sm font-medium">
              {translate("common:reports.graphicRetired.title")}
            </p>
            <p className="text-muted-foreground max-w-md text-sm">
              {translate("common:reports.graphicRetired.description")}
            </p>
          </div>
        ) : loading ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-4">
            <p role="status">{translate("host:m_aed7184fa089")}</p>
            <Button
              variant="outline"
              onClick={() => {
                ctrl.current?.abort();
                setLoading(false);
                setError(translate("host:m_7c9979d2feb5"));
              }}
            >
              {" "}
              {translate("host:m_2cd0f3be8738")}{" "}
            </Button>
          </div>
        ) : result ? (
          <Perspective result={result} onReady={ready} onError={failed} />
        ) : (
          <div className="p-4">
            <Button variant="outline" onClick={() => setRetry((r) => r + 1)}>
              {" "}
              {translate("host:m_428538c451f3")}{" "}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
