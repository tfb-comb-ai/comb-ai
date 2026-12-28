"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { DiffBar } from "@/components/code/diff-bar";
import { HistoryDialog } from "@/components/code/history-dialog";
import { LivePagePick } from "@/components/assistant/live-page-pick";
import { DataAppViewer } from "@/components/explorers/data-app-viewer";
import { ReportFileBar } from "@/components/explorers/report-file-bar";
import { AccessLogButton, ShareButton } from "@/components/explorers/report-access-dialogs";
import { recordView } from "@/lib/report-access";
import { useResourceAccess } from "@/lib/authorization-hooks";
import { accessText } from "@/lib/report-access-text";
import { Code2 } from "lucide-react";
import { History, Upload } from "@/components/icons/animated";
import type { SpaceSummary, ReportFile, CodeResource } from "@/lib/contracts.gen";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { ApiError } from "@/lib/api";
import { askFromHost } from "@/lib/assistant/ask-ai-actions";
import { useDock } from "@/lib/assistant/dock-store";
import { useArtifacts } from "@/lib/assistant/hooks";
import { copyOf, requestChange } from "@/lib/assistant/page-copy";
import { errorsOf, useCodeRepo, useCodeResource, useLiveResource } from "@/lib/code-change";
import { useUnsavedGuard } from "@/components/use-unsaved-guard";
import { useRequestedDocument } from "@/components/code/request-notice";
import { readAppFile } from "@/lib/data-app-bundle";
import { ApplyCancelled } from "@/lib/apply-flow";
import { saveDataApp } from "@/lib/report-code";
import { t as draftText } from "@/lib/draft-text";
import { editedTextSync } from "@/lib/open-file-sync";
import { useBaseline } from "@/lib/use-baseline";
import { useChunkNav } from "@/lib/use-chunk-nav";

const CodeEditor = dynamic(() => import("@/components/code/code-editor"), { ssr: false });
const t = (key: string) => translate(`common:codeRepo.dataApp.${key}`);

const htmlOf = (definition: unknown): string =>
  (definition as { config?: { html?: string } } | null | undefined)?.config?.html ?? "";






export function DataAppEditor({
  space,
  resource,
  projection,
  ownerId,
  onBack,
  readOnly = false,
}: {
  space: SpaceSummary;
  resource: CodeResource | undefined;
  projection: ReportFile | undefined;

  ownerId?: string;
  onBack: () => void;

  readOnly?: boolean;
}) {
  useLocale();
  const { canEdit } = useCodeRepo();
  const read = useCodeResource("dataapp", resource?.code ?? null);

  const document = useRequestedDocument(read.change.spaceId, read.data, read.change.apply.review);
  const html = htmlOf(resource ? document?.definition : projection?.document);


  const reportId = ownerId ?? projection?.id ?? "";
  const access = useResourceAccess(space.id, "report", reportId);
  const canExport = !!access.data?.allowed_actions.includes("export");


  const notMine = !!projection && !!access.data && !access.data.allowed_actions.includes("edit");
  const editable = !readOnly && canEdit && !space.archived && !!document && !notMine;
  const shareOff = !!access.data?.disabled_actions?.includes("share");
  const accessReady = !reportId || !access.isLoading;
  const errors = errorsOf(document);



  const dockArtifacts = useArtifacts(useDock().sessionId).data;
  const multiFile =
    !!document &&
    Object.keys(document.files).some((name) => name !== "dataapp.yaml" && name !== "index.html");

  const [draft, setDraft] = useState<string | null>(null);

  const [editedFrom, setEditedFrom] = useState("");
  useUnsavedGuard(draft !== null && draft !== html);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState(false);

  const liveDocument = useLiveResource(read.change, "dataapp", resource?.code ?? null);
  const liveHtml =
    liveDocument === undefined ? undefined : liveDocument ? htmlOf(liveDocument.definition) : null;
  const diff = useBaseline({
    live: liveHtml,
    saved: html,
    text: draft ?? html,
    ready: draft !== null,
  });
  const { nav, onView } = useChunkNav();

  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (draft === null) return;
    const timer = setTimeout(() => setPreview(draft), 500);
    return () => clearTimeout(timer);
  }, [draft]);


  const sync = draft === null ? "keep" : editedTextSync(draft, editedFrom, html);
  useEffect(() => {
    if (sync === "adopt") {
      setDraft(html);
      setEditedFrom(html);
    }
  }, [sync, html]);

  const viewedId = projection?.id;
  useEffect(() => {
    if (viewedId) void recordView(space.id, viewedId);
  }, [space.id, viewedId]);

  async function save(next: string): Promise<boolean> {
    setSaving(true);
    try {
      const title = await saveDataApp(read.change, document!, next);
      setEditedFrom(next);

      if (title !== null) toast.success(translate("common:codeRepo.change.saved", { title }));
      return true;
    } catch (error) {
      if (error instanceof ApplyCancelled) return false;
      toast.error(error instanceof Error ? error.message : translate("host:m_a056fb5a671d"));

      if (error instanceof ApiError && error.status === 409) void read.change.refresh();
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function replace(file: File) {
    try {
      const { html: next, warnings } = await readAppFile(file);
      if (warnings.length) toast.warning(warnings.slice(0, 3).join("；"));
      if (await save(next)) setDraft(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : translate("host:m_a056fb5a671d"));
    }
  }

  if (readOnly)
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-slot="dataapp-readonly">
        {resource && read.isPending ? (
          <p role="status" className="p-4">
            {translate("host:m_0800420db265")}
          </p>
        ) : (
          accessReady && (
            <DataAppViewer
              key={document?.files["index.html"] ?? projection?.revision}
              html={html}
              reportId={ownerId ?? projection?.id}
              canExport={canExport}
            />
          )
        )}
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ReportFileBar
        onBack={onBack}
        undeployed={!projection}
        resource={resource}
        settings={projection ? { id: ownerId ?? projection.id, name: projection.name } : undefined}
        title={resource?.name ?? projection?.name}

        extra={
          <>

            {editable && (
              <>
                <input
                  id="replace-html"
                  type="file"
                  accept=".html,.zip,text/html,application/zip"
                  className="hidden"
                  onChange={(event) => {
                    const picked = event.target.files?.[0];
                    event.target.value = "";
                    if (picked) void replace(picked);
                  }}
                />
                <Button size="sm" variant="ghost" asChild title={translate("host:m_f176cc9f5389")}>
                  <label htmlFor="replace-html" className="cursor-pointer">
                    <Upload /> {accessText().replaceHtml}
                  </label>
                </Button>
                {draft === null ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={multiFile}
                    title={multiFile ? t("multiFile") : undefined}
                    onClick={() => {
                      setDraft(html);
                      setEditedFrom(html);
                    }}
                  >
                    <Code2 /> {t("edit")}
                  </Button>
                ) : (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                      {t("close")}
                    </Button>
                    <Button
                      size="sm"
                      disabled={saving || draft === html}
                      onClick={() => void save(draft)}
                    >
                      {t("save")}
                    </Button>
                  </>
                )}
              </>
            )}


            {resource && (
              <Button size="sm" variant="ghost" onClick={() => setHistory(true)}>
                <History /> {translate("host:m_193a768c432a")}
              </Button>
            )}
            {projection ? (
              <>
                {!shareOff && (
                  <ShareButton spaceId={space.id} fileId={projection.id} title={projection.name} />
                )}
                <AccessLogButton spaceId={space.id} fileId={projection.id} />
              </>
            ) : null}
          </>
        }

        onAskAi={() => {
          const id = ownerId ?? projection?.id ?? resource?.code ?? "";
          if (id)
            askFromHost({ kind: "dataapp", id, label: resource?.name ?? projection?.name ?? "" });
        }}
      />
      {read.error && (
        <Alert variant="destructive" className="rounded-none">
          <AlertDescription>{read.error.message}</AlertDescription>
        </Alert>
      )}
      {errors.length > 0 && (
        <Alert variant="destructive" className="rounded-none">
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
      {sync === "stale" ? (
        <Alert className="rounded-none" data-slot="external-changed">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{draftText.externalChanged()}</span>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setDraft(html);
                setEditedFrom(html);
              }}
            >
              {draftText.reloadLatest()}
            </Button>
            <span className="text-muted-foreground text-xs">{draftText.reloadLatestHint()}</span>
          </AlertDescription>
        </Alert>
      ) : null}
      {resource && read.isPending ? (
        <p role="status" className="p-4">
          {translate("host:m_0800420db265")}
        </p>
      ) : draft !== null && editable ? (
        <div className="grid min-h-0 flex-1 grid-cols-2">
          <div className="flex min-h-0 flex-col overflow-hidden border-r">
            {liveHtml !== undefined && (
              <DiffBar
                mode={diff.mode}
                onMode={diff.setMode}
                chunks={diff.chunks}
                nav={nav}
                liveAvailable={diff.liveAvailable}
                savedAvailable={diff.savedAvailable}
                isNew={diff.isNew}
              />
            )}
            <div className="min-h-0 flex-1 overflow-hidden">
              <CodeEditor
                path="index.html"
                value={draft}
                label={t("editorLabel")}
                onChange={setDraft}
                onSave={() => void save(draft)}
                baseline={diff.baseline}
                onView={onView}
              />
            </div>
          </div>
          {accessReady && (
            <DataAppViewer html={preview} reportId={ownerId} canExport={canExport} canEdit />
          )}
        </div>
      ) : (
        accessReady &&
        (resource && reportId ? (

          <LivePagePick
            key={document?.files["index.html"] ?? projection?.revision}
            html={html}
            reportId={reportId}
            canExport={canExport}
            canEdit={editable}
            page={{ spaceId: space.id, code: resource.code, name: resource.name }}
            multiFile={multiFile}

            pending={document !== read.data}
            copyId={copyOf(dockArtifacts, resource.code)}

            onOpenCopy={() =>
              requestChange(
                { kind: "dataapp", id: reportId, label: resource.name },
                {
                  page: { spaceId: space.id, code: resource.code, name: resource.name, html },
                  items: [],
                  text: "",
                  mode: "add",
                },
              )
            }
          />
        ) : (
          <DataAppViewer
            key={document?.files["index.html"] ?? projection?.revision}
            html={html}
            reportId={ownerId}
            canExport={canExport}
            canEdit={editable}
          />
        ))
      )}
      {history && resource && (
        <HistoryDialog
          resource={{ kind: "dataapp", code: resource.code, name: resource.name }}
          onClose={() => setHistory(false)}
          onRestore={
            editable && !multiFile
              ? (version) => {

                  setDraft(htmlOf(version.definition));
                  setEditedFrom(html);
                  toast.info(translate("host:m_b493c285513d"));
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
