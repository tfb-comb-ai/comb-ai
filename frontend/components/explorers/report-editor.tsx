"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Database, Save } from "lucide-react";
import { Download, Eye } from "@/components/icons/animated";
import { ApiError } from "@/lib/api";
import { useWhoAmI } from "@/lib/hooks";
import type { CodeResource, ReportDocument, ReportFile, SpaceSummary } from "@/lib/contracts.gen";
import { explorerAsk } from "@/lib/assistant/ask-ai";
import { askFromHost } from "@/lib/assistant/ask-ai-actions";
import { baseOf, errorsOf, useCodeRepo, useCodeResource } from "@/lib/code-change";
import { useRequestedDocument } from "@/components/code/request-notice";
import { reportFingerprint } from "@/lib/report-session";
import { ApplyCancelled } from "@/lib/apply-flow";
import { isExploreKind, saveExplore } from "@/lib/report-code";
import { downloadText } from "@/lib/explorer-data";
import { useResourceAccess } from "@/lib/authorization-hooks";
import { assertResourceExport } from "@/lib/resource-export";
import {
  explorerIdentity,
  isDatasetBinding,
  sourceLabel,
  type ExplorerBinding,
} from "@/lib/explorer-source";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buildReportDocument } from "@/lib/report-document";
import { ReportFileBar } from "./report-file-bar";
import { AccessLogButton } from "./report-access-dialogs";
import { recordView } from "@/lib/report-access";
import { ModelExplorer } from "./explorer-page";
import { SourceSwitcher } from "./source-picker";
import type { ExplorerControls } from "./config-toolbar";


const bindingKey = (binding: ExplorerBinding | null) =>
  !binding
    ? ""
    : isDatasetBinding(binding)
      ? `dataset:${binding.dataset_id}`
      : `cube:${binding.model.id}:${binding.view_name}`;










export function ReportEditor({
  space,
  resource,
  projection,
  ownerId,
  published,
  onBack,
  onDirtyChange,
}: {
  space: SpaceSummary;
  resource: CodeResource | undefined;
  projection: ReportFile | undefined;

  ownerId?: string;
  published: boolean;
  onBack: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  useLocale();
  const router = useRouter();
  const who = useWhoAmI();
  const { canEdit } = useCodeRepo();
  const fromRepo = !!resource && !published;
  const read = useCodeResource(
    resource && isExploreKind(resource.kind) ? resource.kind : "graphic",
    fromRepo ? resource.code : null,
  );

  const document = useRequestedDocument(
    read.change.spaceId,
    fromRepo ? read.data : undefined,
    read.change.apply.review,
  );
  const definition = (fromRepo ? document?.definition : projection?.document) as
    ReportDocument | null | undefined;
  const tool = (resource?.kind ?? projection?.kind) === "graphic" ? "graphic" : "perspective";
  const retired = tool === "graphic";
  const reportId = projection?.id;
  const access = useResourceAccess(space.id, "report", reportId ?? "");

  const notMine = !!projection && !!access.data && !access.data.allowed_actions.includes("edit");
  const editable = !retired && fromRepo && canEdit && !space.archived && !!document && !notMine;
  const canExport =
    !!reportId &&
    !access.error &&
    !projection?.source_file_id &&
    !!access.data?.allowed_actions.includes("export");
  const beforeExport = useCallback(
    () => (reportId ? assertResourceExport(space.id, "report", reportId) : Promise.resolve()),
    [space.id, reportId],
  );
  const controls = useRef<ExplorerControls | null>(null);
  const viewedId = projection?.id;
  useEffect(() => {
    if (viewedId) void recordView(space.id, viewedId);
  }, [space.id, viewedId]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [generation, setGeneration] = useState(0);

  const [base, setBase] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    if (base === null && document) setBase(baseOf(document));
  }, [base, document]);
  const binding: ExplorerBinding | null = definition?.binding ?? null;
  const missingView =
    binding &&
    !isDatasetBinding(binding) &&
    !binding.model.members.some((v) => v.name === binding.view_name);


  const askId = ownerId ?? projection?.id ?? resource?.code ?? "";
  const ask = askId
    ? explorerAsk(tool, askId, resource?.name ?? projection?.name ?? askId, binding)
    : null;

  const onReady = useCallback((value: ExplorerControls | null) => {
    controls.current = value;
    setReady(!!value);
  }, []);


  const current = useCallback(async (): Promise<ReportDocument | null> => {
    if (!controls.current || !definition) return null;
    const config = JSON.parse(
      JSON.stringify(await controls.current.save()),
    ) as ReportDocument["config"];
    return { ...definition, config };
  }, [definition]);


  useEffect(() => {
    if (!editable) return;
    const timer = setInterval(() => {
      void current()
        .then((next) => {
          if (next)
            setDirty(reportFingerprint(next.config) !== reportFingerprint(definition?.config));
        })
        .catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [editable, current, definition]);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApplyCancelled) return;
      setError(e instanceof Error ? e.message : translate("host:m_0c3b4cf7aa25"));

      if (e instanceof ApiError && e.status === 409) {
        setBase(null);
        void read.change.refresh();
      }
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    await act(async () => {
      const next = await current();
      if (!next || !document) return;
      const { title, saved } = await saveExplore(read.change, document, next, base ?? {});
      setBase(baseOf(saved));
      setDirty(false);
      if (title !== null) toast.success(translate("common:codeRepo.change.saved", { title }));
    });
  }

  async function applySource(next: ExplorerBinding) {
    await act(async () => {
      if (!document) return;
      const { title, saved } = await saveExplore(
        read.change,
        document,
        { ...buildReportDocument(tool, next), localizations: definition?.localizations ?? {} },
        base ?? {},
      );
      setBase(baseOf(saved));
      controls.current = null;
      setReady(false);
      setDirty(false);
      setGeneration((g) => g + 1);
      if (title !== null) toast.success(translate("common:codeRepo.change.saved", { title }));
    });
  }

  const sourceSwitcher = (
    <SourceSwitcher
      tool={tool}
      current={binding}
      disabled={!editable || busy}
      onPick={applySource}
    />
  );
  const errors = definition ? errorsOf(document) : [];
  if (fromRepo && read.isPending)
    return (
      <p className="p-4" role="status">
        {translate("host:m_0800420db265")}
      </p>
    );
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ReportFileBar
        onBack={onBack}
        undeployed={!projection}
        onAskAi={ask ? () => askFromHost(ask) : undefined}
        resource={resource}
        settings={projection ? { id: ownerId ?? projection.id, name: projection.name } : undefined}
        title={resource?.name ?? projection?.name}
        extra={
          projection ? <AccessLogButton spaceId={space.id} fileId={projection.id} /> : undefined
        }
      />
      {(editable || (projection && fromRepo)) && (
        <div
          data-slot="workspace-toolbar"
          className="bg-card flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b px-2 py-1"
        >
          <span role="status" className="text-muted-foreground flex-1 text-xs">
            {dirty ? translate("common:codeRepo.unsaved") : ""}
          </span>
          {editable && (
            <Button size="sm" disabled={!ready || busy || !definition} onClick={() => void save()}>
              <Save /> {translate("common:codeRepo.reports.save")}
            </Button>
          )}
          {projection && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={translate("host:m_2707a0adba54")}
              title={translate("host:m_2707a0adba54")}
              onClick={() => router.push(`/reports?file=${projection.id}&published=1`)}
            >
              <Eye />
            </Button>
          )}
        </div>
      )}
      {(error || read.error) && (
        <Alert variant="destructive" className="shrink-0 rounded-none">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {error || read.error?.message}

            {binding && (
              <Button
                size="sm"
                variant="outline"
                disabled={!canExport || busy}
                onClick={() =>
                  void act(async () => {
                    await beforeExport();
                    const config = controls.current
                      ? await controls.current.save()
                      : definition?.config;
                    downloadText(
                      (resource?.name ?? projection?.name ?? "") + translate("host:m_18fe66302024"),
                      JSON.stringify(
                        { format: 1, ...explorerIdentity(binding, tool), config },
                        null,
                        2,
                      ),
                    );
                  })
                }
              >
                <Download /> {translate("host:m_7e101f4e4abf")}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      {errors.length > 0 && (
        <Alert variant="destructive" className="shrink-0 rounded-none">
          <AlertDescription>
            <p>{translate("common:codeRepo.reports.issues", { count: errors.length })}</p>
            <ul className="list-disc pl-5">
              {errors.map((issue) => (
                <li key={`${issue.path}:${issue.message}`}>{issue.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {retired ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <Database className="text-muted-foreground size-8" />
          <p className="text-sm font-medium">{translate("common:reports.graphicRetired.title")}</p>
          <p className="text-muted-foreground max-w-md text-sm">
            {translate("common:reports.graphicRetired.description")}
          </p>
          {binding && <p className="text-muted-foreground text-xs">{sourceLabel(binding)}</p>}
        </div>
      ) : binding && !missingView ? (
        <ModelExplorer
          key={`${generation}:${bindingKey(binding)}`}
          binding={binding}
          tool={tool}
          owner={who.data ? who.data.tenant_id + ":" + who.data.actor_id : ""}
          modelPicker={sourceSwitcher}
          initialConfig={definition?.config}
          onEditorReady={onReady}
          readOnly={!editable}
          canExport={canExport}
          beforeExport={beforeExport}
          reportId={reportId}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            data-slot="workspace-toolbar"
            aria-label={translate("host:m_086954dada25")}
            className="bg-card flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1.5"
          >
            {sourceSwitcher}
          </div>
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
            <Database className="text-muted-foreground size-8" />
            <p className="text-sm font-medium">
              {missingView ? translate("host:m_0324f251d96a") : translate("host:m_d0721c641abc")}
            </p>
            <p className="text-muted-foreground max-w-sm text-sm">
              {missingView ? translate("host:m_e0cefc30e005") : translate("host:m_1bb36df60d26")}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
