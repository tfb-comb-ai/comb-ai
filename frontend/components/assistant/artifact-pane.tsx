"use client";

import { PublishToCenterDialog } from "@/components/report-center/publish-dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Maximize2, Share2, TriangleAlert, X } from "lucide-react";
import { Download, History } from "@/components/icons/animated";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { CardSource, CardSourceEntries } from "@/components/assistant/card-source";
import { MermaidView } from "@/components/assistant/blocks/mermaid-view";
import { SvgView } from "@/components/assistant/blocks/svg-view";
import { kindLabel } from "@/components/assistant/artifact-card";
import { useAssistantActions } from "@/components/assistant/assistant-context";
import { EditPanel } from "@/components/assistant/edit-panel";
import { PageToolbar } from "@/components/assistant/page-toolbar";
import { SavePageButton } from "@/components/assistant/save-page-button";
import { PickHint } from "@/components/assistant/pick-hint";
import { PickPopover } from "@/components/assistant/pick-popover";
import { RunLog } from "@/components/assistant/run-log";
import { ModelGoneNotice } from "@/components/assistant/model-gone-notice";
import { newRegistry, ReportView } from "@/components/assistant/report-view";
import { SaveTemplateDialog } from "@/components/assistant/save-template-dialog";
import { ShareDialog } from "@/components/assistant/share-dialog";
import {
  OldVersionBar,
  SaveVersionDialog,
  VersionHistory,
} from "@/components/assistant/version-history";
import {
  DataAppViewer,
  type EditHooks,
  type PickBridge,
} from "@/components/explorers/data-app-viewer";
import { NotesPanel } from "@/components/assistant/notes-panel";
import { OfficePane } from "@/components/office/office-pane";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { fileExtension, latestOf } from "@/lib/assistant/artifacts";
import { usePagePick } from "@/lib/assistant/use-page-pick";
import { usePageEdit } from "@/lib/assistant/use-page-edit";
import { usePageStatusReport } from "@/lib/assistant/page-status-report";
import { declaredRequestOfCard } from "@/lib/assistant/card-props";
import { editTarget } from "@/lib/assistant/edit-target";
import { pe } from "@/lib/assistant/page-edit-text";
import { ancestorsOf, indexTags } from "@/lib/assistant/page-source";
import { pinContext, releaseOnceContext } from "@/lib/assistant/context-registry";
import { addSnippetToChat, snippetItem } from "@/lib/assistant/snippet";
import { elementItem } from "@/lib/assistant/picked";
import { ev } from "@/lib/assistant/edit-v2-text";
import {
  addNotes,
  badgesOf,
  NOTE_CONTEXT_LIMIT,
  notesMessage,
  removeNote,
  updateNote,
  type PageNote,
} from "@/lib/assistant/page-notes";
import { readShotPref, saveShotPref, shotFile } from "@/lib/assistant/pick-shot";
import { addFilesToComposer, addToComposer } from "@/lib/assistant/composer-bus";
import { editableSrc, type PickedElement } from "@/lib/data-app";
import { styleVars } from "@/lib/assistant/style-vars";
import type { ArtifactDetail } from "@/lib/assistant.gen";
import {
  entriesOf,
  goneRequests,
  recordQuery,
  recordSnapshot,
  requestsOf,
  snapshotOf,
  type CardQueries,
  type QueryEvent,
  type SnapshotStore,
} from "@/lib/assistant/card-queries";
import { assertExportable, reportToHtml, reportToMarkdownZip } from "@/lib/assistant/export";
import { splitReport } from "@/lib/assistant/report";
import {
  useArtifact,
  useSession,
  useSetArtifactStyle,
  useSharedArtifact,
  type SharedArtifactDetail,
} from "@/lib/assistant/hooks";
import { useChatOptions } from "@/lib/assistant/options";
import { withComponents, type PageStatus } from "@/lib/data-app";
import {
  buildOfflinePage,
  fetchAssets,
  fetchPlatformText,
  inlineFonts,
  pageAssets,
} from "@/lib/page-export";
import { currentLibs, fetchPageStatics, sourcesFrom, styleOf } from "@/lib/page-kit";
import { secretWhere } from "@/lib/assistant/share";
import { t } from "@/lib/assistant/text";
import { saveToDownloadCenter } from "@/lib/download-center";
import { cn } from "@/lib/utils";

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const CODE_LANG = {
  report: "markdown",
  html: "html",
  svg: "svg",
  mermaid: "mermaid",
  office: "json",
} as const;

const CodeReader = dynamic(() => import("@/components/code/code-reader"), { ssr: false });

const CODE_EXT = {
  report: "md",
  html: "html",
  svg: "svg",
  mermaid: "mmd",
  office: "json",
} as const;





export function ArtifactPane({
  sessionId,
  artifactId,
  onClose,
  admin = false,
  share,
  sendText: given,
  onOpenArtifact,
  onOpenReport,
}: {
  sessionId: string | null;
  artifactId: string;
  onClose: () => void;

  admin?: boolean;

  share?: string;




  sendText?: (text: string) => boolean;

  onOpenArtifact?: (id: string) => void;

  onOpenReport?: (ref: { kind: "dataapp"; id: string; space?: string }, label: string) => void;
}) {
  const { locale: uiLocale } = useLocale();
  const { sendText: inChat, openArtifact } = useAssistantActions();
  const sendText = given ?? inChat;
  const own = useArtifact(share ? null : sessionId, artifactId, admin);
  const shared = useSharedArtifact(share ?? null, artifactId);
  const query = share ? shared : own;
  const [sharing, setSharing] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);

  const [publishing, setPublishing] = useState(false);
  const sessionDetail = useSession(publishing ? (sessionId ?? null) : null);

  const [savingVersion, setSavingVersion] = useState<number | null>(null);
  const setStyle = useSetArtifactStyle(sessionId);
  const statics = useQuery({
    queryKey: ["page-statics"],
    queryFn: fetchPageStatics,
    staleTime: Infinity,
  }).data;
  const styles = statics?.styles;

  const styleId = styleOf(
    (query.data ? latestOf(query.data.versions)?.content : "") ?? "",
    (styles ?? []).map((item) => item.id),
  );
  const vars =
    useQuery({
      queryKey: ["page-style-vars", styleId],
      queryFn: async () => {
        const response = await fetch(`/page-kit/styles/${styleId}.css`);
        return response.ok ? styleVars(await response.text()) : [];
      },
      staleTime: Infinity,
      enabled: Boolean(styles?.length),
    }).data ?? [];
  const [picked, setPicked] = useState<number | null>(null);
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [full, setFull] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);

  const [reload, setReload] = useState(0);


  const [cardQueries, setCardQueries] = useState<CardQueries>({});
  const snapshot = useRef<SnapshotStore>({});

  const busy = useRef(0);
  const client = useQueryClient();

  const options = useChatOptions(!share && !admin);
  const [source, setSource] = useState<{ id: string; title: string } | null>(null);

  const [runStatus, setRunStatus] = useState<PageStatus | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const record = (event: QueryEvent) => {
    setCardQueries((state) => recordQuery(state, event));
    snapshot.current = recordSnapshot(snapshot.current, event);
  };




  const shownVersion = picked ?? (query.data ? latestOf(query.data.versions)?.version : undefined);
  const pick = usePagePick([picked, tab, full, artifactId]);
  const { area, picking, picks } = pick;


  const latestVersion = query.data ? latestOf(query.data.versions) : undefined;
  const edit = usePageEdit({
    sessionId,
    artifactId,
    latest: latestVersion
      ? { version: latestVersion.version, content: latestVersion.content }
      : undefined,
  });
  const viewingLatest = picked === null;

  const [mobile, setMobile] = useState(false);

  useEffect(() => {
    if (!edit.active) return;
    const onKey = (event: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;

      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        edit.selection &&
        editableSrc(edit.selection.src)
      ) {
        if (el?.closest('[role="dialog"], [role="menu"], [role="listbox"]')) return;
        event.preventDefault();
        const failure = edit.apply({ remove: true }, pe.deleteElement());
        if (failure) toast.error(failure);
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) edit.redo();
      else edit.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    edit.leave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, reload, tab, full, artifactId]);
  const pageHtml =
    viewingLatest && edit.display !== null
      ? edit.display
      : ((query.data?.versions.find((v) => v.version === picked) ?? latestVersion)?.content ?? "");




  const pageReady = useCallback(() => {
    setCardQueries((state) => (Object.keys(state).length ? {} : state));
    setRunStatus(null);
    snapshot.current = {};
  }, []);
  const registry = useRef(newRegistry());

  const pickBridge = useRef<PickBridge | null>(null);
  const [notes, setNotes] = useState<PageNote[]>([]);
  const [notesOpen, setNotesOpen] = useState(false);
  const [noteShots, setNoteShots] = useState(readShotPref);
  const noteId = useRef(0);
  useEffect(() => {
    pickBridge.current?.notes(badgesOf(notes));
  }, [notes]);
  useEffect(() => {
    setNotes([]);
    setNotesOpen(false);
  }, [artifactId, picked]);

  const lastId = useRef(artifactId);
  useEffect(() => {
    if (lastId.current === artifactId) return;
    lastId.current = artifactId;
    setPicked(null);
    setHistoryOpen(false);
    setSource(null);
    setLogOpen(false);
    registry.current = newRegistry();
  }, [artifactId]);




  const editPanelShown = edit.active && Boolean(edit.selection);
  useEffect(() => {
    if (edit.save.kind === "error" && !editPanelShown)
      toast.error(pe.notSaved(edit.save.message), { id: "page-edit-save" });
  }, [edit.save, editPanelShown]);


  usePageStatusReport({
    sessionId,
    artifactId,
    version: latestVersion?.version,
    content: latestVersion?.content,
    status: runStatus,
    enabled:
      !share &&
      !admin &&
      query.data?.kind === "html" &&
      viewingLatest &&
      !edit.active &&
      tab === "preview",
  });
  if (query.isPending)
    return (
      <div className="space-y-2 p-3" role="status">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (query.isError || !query.data)
    return <p className="text-muted-foreground p-3 text-sm">{t.artifactMissing()}</p>;


  if (query.data.kind === "office")
    return (
      <OfficePane
        sessionId={share ? null : sessionId}
        artifact={query.data}
        admin={admin || Boolean(share)}
        onClose={onClose}
        onOpenArtifact={onOpenArtifact ?? openArtifact}
      />
    );

  const artifact = { ...query.data, title: query.data.title || kindLabel(query.data.kind) };
  const textRemoved = share && (artifact as SharedArtifactDetail).text_removed;
  const shown = artifact.versions.find((v) => v.version === picked) ?? latestOf(artifact.versions);
  const content = shown?.content ?? "";
  const base = artifact.title.replace(/[\\/:*?"<>|]+/g, "_");

  const downloadSource = () =>
    void saveToDownloadCenter(
      content,
      `${base}.${fileExtension(artifact.kind)}`,
      "text/plain;charset=utf-8",
    );


  const exportReport = async (kind: "html" | "zip") => {
    const { charts: makers, tables, models, fetchedAt } = registry.current;
    try {
      await assertExportable(models.values());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      return;
    }
    const charts = new Map<number, string | Uint8Array>();
    for (const [index, make] of makers) {
      try {
        const blob = await make();
        charts.set(
          index,
          kind === "html" ? await blobToDataUrl(blob) : new Uint8Array(await blob.arrayBuffer()),
        );
      } catch {

      }
    }
    const input = {
      title: artifact.title,
      segments: splitReport(content),
      charts,
      tables,
      fetchedAt,
      labels: {
        dataAsOf: t.dataAsOf((fetchedAt ?? new Date()).toLocaleString(uiLocale)),
        chartMissing: t.chartNotExported(),
        tableEmpty: t.tableNoData(),
      },
    };
    if (kind === "html")
      await saveToDownloadCenter(
        await reportToHtml(input),
        `${base}.html`,
        "text/html;charset=utf-8",
      );
    else
      await saveToDownloadCenter(
        new Blob([reportToMarkdownZip(input) as BlobPart], { type: "application/zip" }),
        `${base}.zip`,
        "application/zip",
      );
  };





  const exportOffline = async () => {
    if (busy.current > 0) {
      toast.info(t.pageStillFetching());
      return;
    }
    try {
      const statics = await client.ensureQueryData({
        queryKey: ["page-statics"],
        queryFn: fetchPageStatics,
        staleTime: Infinity,
      });


      const resolved = withComponents(currentLibs(content, statics.libs), statics);
      const queries = snapshotOf(snapshot.current);
      await assertExportable(queries.map((item) => item.request.model_id));
      const style = styleOf(
        resolved,
        statics.styles.map((item) => item.id),
      );
      const origin = window.location.origin;
      const [libs, styleCss, themeJs] = await Promise.all([
        fetchAssets(pageAssets(resolved), origin, sourcesFrom(options.data)),

        fetchPlatformText(`/page-kit/styles/${style}.css`).then((css) => inlineFonts(css)),
        fetchPlatformText(`/page-kit/styles/${style}.js`),
      ]);
      const exportedAt = new Date();
      const timezoneLabel = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const { html: file, missing } = buildOfflinePage({
        html: resolved,
        title: artifact.title,
        styleCss,
        themeJs,
        libs,
        queries,
        exportedAt,
        timezoneLabel,
        locale: uiLocale,
        labels: {
          banner: t.offlineBanner(exportedAt.toLocaleString(uiLocale), timezoneLabel),
          noData: t.offlineNoData(),
          unsupported: t.offlineUnsupported(),
        },
      });
      await saveToDownloadCenter(file, `${base}.html`, "text/html;charset=utf-8");
      if (missing.length) toast.warning(t.offlineMissingLibs(missing.length, missing.join(", ")));
    } catch (error) {
      toast.error(t.offlineExportFailed(error instanceof Error ? error.message : String(error)));
    }
  };

  const html = artifact.kind === "html";

  const mine = !share && !admin && Boolean(sessionId);

  const gone = goneRequests(cardQueries);


  const secretWarning = mine ? (artifact.secret_warning ?? null) : null;

  const canHistory = !share && Boolean(sessionId);

  const editable = html && mine && viewingLatest && tab === "preview";
  const toggleHistory = () => {
    pick.closePopover();
    setSource(null);
    setNotesOpen(false);
    edit.select(null);
    setHistoryOpen((open) => !open);
  };

  const addNote = (items: PickedElement[]) => {
    const { notes: next, added } = addNotes(notes, items, () => (noteId.current += 1));
    if (!added && items.length && next.length === notes.length) toast.info(ev.notesFull());
    setNotes(next);
    setHistoryOpen(false);
    setSource(null);
    edit.select(null);
    setNotesOpen(true);
  };

  const sendNotes = async () => {
    const version = shown?.version ?? 1;
    const html = edit.display === null ? pageHtml : undefined;
    const items = notes
      .slice(0, NOTE_CONTEXT_LIMIT)
      .map((note) => elementItem({ id: artifact.id, version, html }, note.element));
    const text = notesMessage(notes, ev.notesHeader());
    if (noteShots) {
      const files = await Promise.all(
        notes.map(async (note, index) => {
          const image =
            note.element.image ??
            (await pickBridge.current?.shot({
              src: note.element.src,
              selector: note.element.selector ?? note.element.path,
            }));
          return image ? shotFile(image, `${index + 1}-${note.element.tag}`) : null;
        }),
      );
      const ready = files.filter((file): file is File => file !== null);
      if (ready.length < notes.length) toast.warning(ev.shotFailed());
      if (!addToComposer(items, text)) return void toast.info(ev.needChat());
      if (ready.length) addFilesToComposer(ready);
      setNotes([]);
      return;
    }
    if (!sendText) return void toast.error(t.stillGenerating());
    for (const item of items) pinContext(item, { once: true });
    if (!sendText(text)) {
      releaseOnceContext();
      toast.error(t.stillGenerating());
      return;
    }
    setTimeout(releaseOnceContext, 15_000);
    setNotes([]);
  };

  const askAbout = async (text: string | null) => {
    const item = edit.selection;
    if (!item) return;
    await edit.flushNow();
    const saved = client.getQueryData<ArtifactDetail>([
      "assistant",
      "artifact",
      sessionId,
      artifactId,
      false,
    ]);
    const version = (saved ? latestOf(saved.versions) : latestVersion)?.version ?? 1;
    const context = elementItem({ id: artifact.id, version }, item);
    if (text === null) {
      pinContext(context);
      return;
    }
    if (!sendText) return toast.error(t.stillGenerating());
    pinContext(context, { once: true });
    if (!sendText(text)) {
      releaseOnceContext();
      toast.error(t.stillGenerating());
      return;
    }
    setTimeout(releaseOnceContext, 15_000);
  };
  const editHooks: EditHooks | undefined = editable
    ? {
        active: edit.active,
        onSelect: (item) => {
          setHistoryOpen(false);
          setSource(null);
          edit.select(item);
        },
        onText: (src, before, after) => {
          if (edit.text(src, before, after, pe.textEdited()) === "not-static")
            toast.warning(pe.notStatic());
        },
        onExit: () => (edit.selection ? edit.select(null) : edit.stop()),
        onRemove: (src) => {
          const failure = edit.apply({ remove: true }, pe.deleteElement(), src);
          if (failure) toast.error(failure);
        },
        onMove: (src, where, to) => {

          const failure = edit.apply({ move: { where, target: to } }, pe.moved(), src, true);
          if (failure) {
            toast.error(failure);
            edit.redraw();
          }
        },
        onUndo: (redo) => (redo ? edit.redo() : edit.undo()),
        labels: { remove: pe.deleteElement(), parent: pe.selectParent(), card: pe.card() },
        bridge: edit.bridge,
      }
    : undefined;

  const ancestors =
    edit.selection && edit.active
      ? ancestorsOf(edit.source, edit.selection.src).map((tag) => ({
          src: tag.src,
          label:
            tag.attrs["data-card-title"] ||
            tag.attrs["data-card"] ||
            `${tag.name}${tag.attrs.class ? `.${tag.attrs.class.split(/\s+/)[0]}` : ""}`,
        }))
      : [];
  const target =
    edit.selection && statics
      ? editTarget(edit.source, edit.selection.src, statics.components, statics.card ?? [])
      : null;
  const body = (height: string, interactive = false) =>
    !content.trim() ? (
      <p className="text-muted-foreground p-3 text-sm">{t.nothingYet()}</p>
    ) : tab === "code" ? (
      <div className={cn("flex min-h-[16rem] flex-col", height)} data-slot="artifact-code">
        <CodeReader
          path={`${artifact.title || artifact.kind}.${CODE_EXT[artifact.kind]}`}
          lang={CODE_LANG[artifact.kind]}
          text={content}
          onAddToChat={
            shownVersion
              ? (sel) =>
                  addSnippetToChat(
                    snippetItem(
                      {
                        source: "artifact",
                        artifactId: artifact.id,
                        version: shownVersion,
                        name: artifact.title || artifact.kind,
                      },
                      sel.lines,
                      sel.text,
                    ),
                  )
              : undefined
          }
        />
      </div>
    ) : artifact.kind === "report" ? (
      <div className="p-3">
        <ReportView
          content={content}
          title={artifact.title}
          registry={registry}
          sendText={sendText}
        />
      </div>
    ) : artifact.kind === "html" ? (
      <div
        className={cn(
          "flex flex-col",
          height,

          interactive && mobile && "mx-auto w-[390px] max-w-full border-x shadow-sm",
        )}
        data-device={interactive && mobile ? "mobile" : "desktop"}
      >
        <DataAppViewer

          key={interactive ? reload : "full"}
          html={interactive ? pageHtml : content}
          canExport
          picking={interactive && mine ? picking : null}
          onPicked={pick.onPicked}
          onPickEnd={pick.end}
          onQuery={interactive && mine ? record : undefined}
          onStatus={interactive ? setRunStatus : undefined}
          onReady={interactive ? pageReady : undefined}
          edit={interactive ? editHooks : undefined}
          mark={interactive && mine}
          canEdit={mine}
          pickBridge={interactive && mine ? pickBridge : undefined}
          onQueryBusy={
            interactive && mine
              ? (delta) => {
                  busy.current += delta;
                }
              : undefined
          }
        />
      </div>
    ) : artifact.kind === "svg" ? (
      <div className="p-3">
        <SvgView code={content} />
      </div>
    ) : (
      <div className="p-3">
        <MermaidView code={content} />
      </div>
    );

  return (
    <section className="flex h-full min-h-0 flex-col rounded-md border" data-slot="artifact-pane">
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{artifact.title}</div>
          <div className="text-muted-foreground text-xs">{kindLabel(artifact.kind)}</div>
        </div>
        {html && mine && sessionId ? (

          <SavePageButton sessionId={sessionId} artifact={artifact} onOpenReport={onOpenReport} />
        ) : null}
        {!html && canHistory ? (
          <Button
            type="button"
            variant={historyOpen ? "secondary" : "ghost"}
            size="icon"
            className="size-7"
            aria-label={t.versionHistory()}
            aria-pressed={historyOpen}
            title={t.versionHistory()}
            data-tool="history"
            onClick={toggleHistory}
          >
            <History className="size-4" />
          </Button>
        ) : null}
        {!html ? (
          <>
            <div className="flex items-center gap-1" role="tablist">
              {(["preview", "code"] as const).map((name) => (
                <Button
                  key={name}
                  type="button"
                  role="tab"
                  aria-selected={tab === name}
                  variant={tab === name ? "secondary" : "ghost"}
                  size="sm"
                  className="h-7 px-2 text-xs capitalize"
                  onClick={() => setTab(name)}
                >
                  {name === "preview" ? t.preview() : t.codeFileName()}
                </Button>
              ))}
            </div>
            {artifact.kind === "report" ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={t.download()}
                    title={t.download()}
                  >
                    <Download className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    disabled={tab !== "preview"}
                    onSelect={() => void exportReport("html")}
                  >
                    {t.exportHtml()}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={tab !== "preview"}
                    onSelect={() => void exportReport("zip")}
                  >
                    {t.exportMarkdownZip()}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={downloadSource}>
                    {t.downloadSourceFile()}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={t.download()}
                title={t.download()}
                onClick={downloadSource}
              >
                <Download className="size-4" />
              </Button>
            )}
            {!share && !admin && sessionId && shown ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={t.shareThisVersion()}
                title={t.shareThisVersion()}
                data-slot="share-version"
                onClick={() => setSharing(true)}
              >
                <Share2 className="size-4" />
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t.fullscreen()}
              title={t.fullscreen()}
              onClick={() => setFull(true)}
            >
              <Maximize2 className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t.close()}
              title={t.close()}
              onClick={onClose}
            >
              <X className="size-4" />
            </Button>
          </>
        ) : null}
      </header>
      {picked !== null && shown && shown.version !== latestVersion?.version ? (

        <OldVersionBar createdAt={shown.created_at} onBack={() => setPicked(null)} />
      ) : null}
      {textRemoved ? (
        <p className="text-muted-foreground border-b px-3 py-2 text-xs" data-slot="text-removed">
          {t.sharedTextRemoved()}
        </p>
      ) : null}
      {mine && artifact.origin ? (


        <div
          className="bg-muted/40 flex items-center gap-2 border-b px-3 py-1.5 text-xs"
          data-slot="copy-banner"
        >
          <span
            className="text-muted-foreground min-w-0 flex-1 truncate"

            title={t.copyBanner(artifact.origin.name)}
          >
            {t.copyBanner(artifact.origin.name)}
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!sendText}
            title={sendText ? undefined : t.stillGenerating()}
            data-slot="copy-publish"
            onClick={() => {
              if (!sendText?.(t.copyPublishAsk(artifact.origin!.name))) {
                toast.error(t.stillGenerating());
                return;
              }

              if (secretWarning)
                toast.warning(t.secretWarning(), {
                  description: t.secretWarningWhere(secretWhere(secretWarning)),
                });
            }}
          >
            {t.copyPublish()}
          </Button>
        </div>
      ) : null}
      {secretWarning ? (
        <div
          className="flex items-start gap-2 border-b bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300"
          role="status"
          data-slot="secret-warning"
        >
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">{t.secretWarning()}</span>
            <span className="block">{t.secretWarningWhere(secretWhere(secretWarning))}</span>
          </span>
        </div>
      ) : null}
      {gone.length ? (
        <div
          className="flex items-center gap-2 border-b bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300"
          role="status"
        >
          <TriangleAlert className="size-3.5 shrink-0" />
          <ModelGoneNotice
            className="min-w-0 flex-1"
            title={artifact.title}
            used={gone}
            sendText={sendText}
          />
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {html ? (

            <div
              ref={area}

              className={`relative min-h-0 flex-1 ${edit.active ? "bg-muted/40 pt-11" : ""}`}
              data-slot="page-area"
            >
              <div className="h-full overflow-auto">{body("h-full min-h-96", true)}</div>
              <PageToolbar
                readOnly={!mine}
                picking={picking}
                onPicking={(mode) => {

                  if (mode) edit.stop();
                  pick.start(mode);
                }}
                mobile={mobile}
                onMobile={setMobile}
                editing={edit.active}
                onEdit={
                  editable
                    ? (on) => {
                        if (on) {
                          pick.end();
                          edit.start();
                        } else edit.stop();
                      }
                    : undefined
                }
                tab={tab}
                onTab={setTab}
                onReload={() => {
                  pick.closePopover();
                  setReload((n) => n + 1);
                }}
                onHistory={canHistory ? toggleHistory : undefined}
                historyOpen={historyOpen}

                onStatus={runStatus ? () => setLogOpen((open) => !open) : undefined}
                statusOpen={logOpen}
                statusErrors={runStatus?.cards.filter((c) => c.state === "error").length}
                styles={mine && styles?.length ? styles : undefined}
                currentStyle={styleOf(
                  latestOf(artifact.versions)?.content ?? "",
                  (styles ?? []).map((item) => item.id),
                )}
                stylePending={setStyle.isPending}
                onStyle={(id) =>
                  setStyle.mutate(
                    { artifactId: artifact.id, style: id },
                    {
                      onSuccess: () => setPicked(null),
                      onError: (error) => toast.error(error.message),
                    },
                  )
                }
                onShare={mine && shown ? () => setSharing(true) : undefined}
                onDownload={downloadSource}
                onExportOffline={mine ? () => void exportOffline() : undefined}
                onSaveTemplate={mine ? () => setSavingTemplate(true) : undefined}
                onSaveVersion={mine && shown ? () => setSavingVersion(shown.version) : undefined}
                onPublishToCenter={mine && sessionId ? () => setPublishing(true) : undefined}
                onFullscreen={() => setFull(true)}
                onClose={onClose}
                onNotes={
                  mine
                    ? () => {
                        setHistoryOpen(false);
                        setSource(null);
                        edit.select(null);
                        setNotesOpen((open) => !open);
                      }
                    : undefined
                }
                notesOpen={notesOpen}
                notesCount={notes.length}
              />
              {edit.active && !edit.selection ? (
                <div
                  className="bg-background/95 text-muted-foreground pointer-events-none absolute bottom-3 left-1/2 z-10 max-w-[90%] -translate-x-1/2 rounded-full border px-3 py-1.5 text-xs shadow-md"
                  data-slot="edit-hint"
                >
                  {ev.panelHint()}
                </div>
              ) : null}
              {picking && !picks ? (
                <PickHint
                  picking={picking}

                  onMode={pick.start}
                  onCancel={pick.end}
                />
              ) : null}
              {mine && picks && shown ? (
                <PickPopover
                  key={picks.nonce}
                  items={picks.items}

                  artifact={{
                    id: artifact.id,
                    version: shown.version,
                    html: edit.display === null ? pageHtml : undefined,
                  }}
                  bounds={picks.bounds}
                  sendText={sendText}
                  onAddNote={addNote}
                  shoot={(item) =>
                    pickBridge.current?.shot({
                      src: item.src,
                      selector: item.selector ?? item.path,
                    }) ?? Promise.resolve(null)
                  }
                  latestRequest={(card) => requestsOf(cardQueries, card).at(-1)}
                  onSource={(card) => {
                    setHistoryOpen(false);
                    edit.select(null);
                    setSource(card);
                  }}

                  onProps={
                    editable && picks.items.length === 1 && picks.items[0]!.card
                      ? (card) => {
                          const src = indexTags(latestVersion?.content ?? "").find(
                            (tag) => tag.attrs["data-card"] === card.id,
                          )?.src;
                          pick.end();
                          setHistoryOpen(false);
                          setSource(null);
                          edit.start();
                          if (src)

                            setTimeout(
                              () =>
                                void edit.bridge.current
                                  ?.select(src)
                                  .then((item) => item && edit.select(item)),
                              50,
                            );
                        }
                      : undefined
                  }
                  onClose={pick.closePopover}
                />
              ) : null}
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">{body("h-full min-h-96")}</div>
          )}
        </div>
        {historyOpen && canHistory ? (
          <VersionHistory
            sessionId={sessionId}
            artifact={{ id: artifact.id, kind: artifact.kind, versions: artifact.versions }}
            shown={shown?.version}
            readOnly={!mine}

            onPreview={(version) => setPicked(version === latestVersion?.version ? null : version)}
            onRolledBack={() => setPicked(null)}
            onClose={() => setHistoryOpen(false)}
          />
        ) : null}
        {edit.active && edit.selection && editable ? (
          <EditPanel
            key={edit.selection.src}
            item={edit.selection}
            target={target}
            ancestors={ancestors}
            history={{
              canUndo: edit.canUndo,
              canRedo: edit.canRedo,
              undo: edit.undo,
              redo: edit.redo,
            }}
            onSelectSrc={(src) =>
              void edit.bridge.current?.select(src).then((item) => item && edit.select(item))
            }
            source={edit.source}
            vars={vars}
            save={edit.save}
            changed={edit.changed}
            canAsk={Boolean(sendText)}
            querySection={
              edit.selection.card ? (
                <CardSourceEntries
                  card={{
                    id: edit.selection.card,
                    title: edit.selection.title ?? edit.selection.card,
                  }}
                  entries={entriesOf(cardQueries, edit.selection.card)}
                  declared={declaredRequestOfCard(edit.source, edit.selection.card)}
                />
              ) : undefined
            }
            onApply={(change, label) => edit.apply(change, label)}
            onAsk={(text) => void askAbout(text)}
            onAdd={() => void askAbout(null)}
            onReset={edit.reset}
            onRetry={edit.retry}
            onReload={edit.reload}
            onClose={() => {
              edit.select(null);
              void edit.bridge.current?.select(null);
            }}
          />
        ) : null}
        {notesOpen && mine && !(edit.active && edit.selection) ? (
          <NotesPanel
            notes={notes}
            canSend={Boolean(sendText) || noteShots}
            shots={noteShots}
            onShots={(on) => {
              setNoteShots(on);
              saveShotPref(on);
            }}
            onText={(id, text) => setNotes((list) => updateNote(list, id, text))}
            onRemove={(id) => setNotes((list) => removeNote(list, id))}
            onClear={() => setNotes([])}
            onSend={() => void sendNotes()}
            onClose={() => setNotesOpen(false)}
          />
        ) : null}
        {source && mine && !(edit.active && edit.selection) ? (
          <CardSource
            card={source}
            entries={entriesOf(cardQueries, source.id)}
            declared={declaredRequestOfCard(pageHtml, source.id)}
            onClose={() => setSource(null)}
          />
        ) : null}
      </div>
      {html && runStatus && tab === "preview" ? (
        <RunLog
          status={runStatus}
          open={logOpen}
          onOpen={setLogOpen}

          onRepair={
            mine && sendText
              ? (message) => {
                  if (!sendText(message)) toast.error(t.stillGenerating());
                }
              : undefined
          }
        />
      ) : null}
      {sharing && sessionId && shown ? (
        <ShareDialog
          sessionId={sessionId}
          artifact={{ id: artifact.id, title: artifact.title, version: shown.version }}
          secretWarning={secretWarning}
          onClose={() => setSharing(false)}
        />
      ) : null}
      {publishing && sessionId ? (
        <PublishToCenterDialog
          artifactId={artifact.id}
          title={artifact.title}
          version={latestVersion?.version}
          spaceId={sessionDetail.data?.session.space_id}
          secretWarning={secretWarning}
          sendText={sendText}
          onClose={() => setPublishing(false)}
        />
      ) : null}
      {savingTemplate && sessionId ? (
        <SaveTemplateDialog
          sessionId={sessionId}
          artifactId={artifact.id}
          title={artifact.title}
          onClose={() => setSavingTemplate(false)}
        />
      ) : null}
      {savingVersion !== null ? (
        <SaveVersionDialog
          sessionId={sessionId}
          artifact={artifact}
          version={savingVersion}
          onClose={() => setSavingVersion(null)}
        />
      ) : null}
      <Dialog open={full} onOpenChange={setFull}>
        <DialogContent className="h-[90dvh] max-w-[95vw] overflow-auto sm:max-w-[95vw]">
          <DialogHeader>
            <DialogTitle>{artifact.title}</DialogTitle>
            <DialogDescription className="sr-only">{kindLabel(artifact.kind)}</DialogDescription>
          </DialogHeader>
          {full ? body("h-[75dvh]") : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
