"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  Compass,
  FolderOpen,
  History,
  LayoutTemplate,
  MessageSquare,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Plus,
  Puzzle,
  Search,
  Send,
  Sparkles,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  useDefaultLayout,
  type LayoutStorage,
  type PanelImperativeHandle,
} from "react-resizable-panels";

import { PersonalSettingsButton } from "@/components/assistant-settings/personal-settings";
import type { ComposeRequest } from "@/components/assistant/assistant-chat";
import {
  WorkspaceChat,
  useWorkspace,
  type WorkspaceTarget,
} from "@/components/assistant/assistant-workspace";
import { ArtifactPane } from "@/components/assistant/artifact-pane";
import { OfficeFileTab } from "@/components/office/office-file-tab";
import { SessionList } from "@/components/assistant/session-list";
import { HelpTip } from "@/components/help-tip";
import { AssetLibrary, useStudioAssets } from "@/components/studio/asset-library";
import { DatasetDetail, FileView, ReportView, ViewDetail } from "@/components/studio/asset-views";
import { MyTableDetail } from "@/components/studio/my-table-detail";
import { RepoFileView } from "@/components/files/repo-file-view";
import { CodeBlockTab } from "@/components/files/code-block-tab";
import { registerCodeTab, stashCodeBlock } from "@/lib/assistant/code-tab-bus";
import { SkillsPanel } from "@/components/studio/skills-panel";
import { ViewOnlyFrame } from "@/components/studio/view-only";
import { ExploreTab, TemplatesTab, Workbench } from "@/components/studio/workbench";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useLocale } from "@/i18n/provider";
import type { ChatContextItem } from "@/lib/assistant.gen";
import { confirmDialog } from "@/lib/confirm";
import { useAssistantContext, useContextItems } from "@/lib/assistant/context-registry";
import { dock, useDock } from "@/lib/assistant/dock-store";
import type { PageRequest } from "@/lib/assistant/page-copy";
import { useArtifacts, useDeleteFile } from "@/lib/assistant/hooks";
import { ot } from "@/lib/office/text";
import { splitUpload } from "@/lib/office/upload-split";
import { useSheetUpload } from "@/components/assistant/upload-choice";
import { useFileMenu } from "@/components/studio/file-menu";
import { useNewOffice } from "@/lib/office/use-new-office";
import { t } from "@/lib/assistant/text";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import {
  askFromOtherSpace,
  buildAssetGroups,
  labelIndex,
  type AssetFilter,
} from "@/lib/studio/assets";
import {
  contextOf,
  splitView,
  tabsFromQuery,
  tabsReducer,
  tabsToQuery,
  parseRepoFile,
  repoFileId,
  type AssetRef,
  type OpenTab,
} from "@/lib/studio/tabs";
import { st } from "@/lib/studio/text";
import { cn } from "@/lib/utils";

type Side = "assets" | "skills" | "history";


const WIDE = "(min-width: 1024px)";
function useWide() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}





const SIDE_MIN = 240;
const CHAT_MIN = 340;
const WORK_MIN = 360;
const THREE_COLUMNS = SIDE_MIN + CHAT_MIN + WORK_MIN + 16;
function useFits(min: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setFits(entry.contentRect.width >= min));
    observer.observe(el);
    return () => observer.disconnect();
  }, [min]);
  return [ref, fits] as const;
}


const storage: LayoutStorage = {
  getItem: (key) => {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key, value) => {
    try {
      window.localStorage.setItem(key, value);
    } catch {

    }
  },
};


function TabContext({ item }: { item: ChatContextItem | null }) {
  useAssistantContext(item);
  return null;
}

let nonce = 0;







export function StudioWorkspace({ search }: { search: string }) {
  useLocale();
  const router = useRouter();
  const client = useQueryClient();
  const wide = useWide();
  const [first] = useState(() => tabsFromQuery(search));
  const [tabs, dispatch] = useReducer(tabsReducer, first.tabs);
  const [target, setTarget] = useState<WorkspaceTarget>(() =>
    first.session ? { id: first.session, nonce: ++nonce } : null,
  );
  const ws = useWorkspace(target);
  const session = ws.open.sessionId;




  const written = useRef<string | null>(null);
  const [sync, resync] = useReducer((n: number) => n + 1, 0);
  const pending = useRef<{ go: string | null; again: boolean } | null>(null);
  const seen = useRef<string | null>(null);

  useEffect(() => () => void (seen.current = null), []);
  useEffect(() => {

    const again = seen.current !== null && seen.current !== search;
    seen.current = search;
    if (search === written.current) return;
    const mount = written.current === null;
    const params = new URLSearchParams(search);
    if (params.has("go") || !(params.has("open") || params.has("tab"))) {
      pending.current = { go: params.get("go"), again };
      const id = params.get("session");
      if (!mount && id && id !== ws.open.sessionId) setTarget({ id, nonce: ++nonce });
      written.current = "\u0000";
      resync();
      return;
    }
    written.current = search;
    if (mount) return;
    const next = tabsFromQuery(search);
    dispatch({ type: "load", state: next.tabs });
    if (next.session && next.session !== ws.open.sessionId)
      setTarget({ id: next.session, nonce: ++nonce });

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  useEffect(() => {
    const next = tabsToQuery(tabs, session);
    if (next === written.current) return;
    written.current = next;
    router.replace(next ? `/?${next}` : "/", { scroll: false });
  }, [tabs, session, router, sync]);

  const assets = useStudioAssets(session, ws.spaceId);
  const labels = useMemo(
    () => labelIndex(buildAssetGroups({ ...assets, query: "", filter: "all" })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assets.models, assets.datasets, assets.reports, assets.files, assets.spaceId],
  );

  const artifacts = useArtifacts(session).data;
  const lastSession = useRef(session);
  useEffect(() => {
    const previous = lastSession.current;
    lastSession.current = session;
    if (!previous || previous === session) return;
    for (const tab of tabs.open)
      if (tab.kind === "artifact") dispatch({ type: "close", key: tab.key });

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);


  const officeIds = useMemo(
    () =>
      new Set([
        ...assets.office.map((file) => file.id),
        ...(artifacts ?? []).filter((a) => a.kind === "office").map((a) => a.id),
      ]),
    [assets.office, artifacts],
  );
  const openArtifact = (id: string, kind?: string) =>
    openAsset({ kind: kind === "office" || officeIds.has(id) ? "office" : "artifact", id });
  useEffect(() => {
    for (const tab of tabs.open)
      if (tab.kind === "artifact" && officeIds.has(tab.id)) {
        dispatch({ type: "close", key: tab.key });
        dispatch({ type: "open", ref: { kind: "office", id: tab.id } });
      }
  }, [tabs.open, officeIds]);


  const artifactAfterSwitch = useRef<{ session: string; id: string } | null>(null);
  useEffect(() => {
    const want = artifactAfterSwitch.current;
    if (!want || want.session !== session) return;
    artifactAfterSwitch.current = null;
    openAsset({ kind: "artifact", id: want.id });

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);
  const openMyArtifact = (item: { id: string; session_id: string }) => {
    if (item.session_id === session) return openAsset({ kind: "artifact", id: item.id });
    artifactAfterSwitch.current = { session: item.session_id, id: item.id };
    ws.select(item.session_id);
  };
  const officeTitle = (id: string) =>
    assets.office.find((file) => file.id === id)?.title ??
    artifacts?.find((a) => a.id === id)?.title;

  const officeContext = (tab: OpenTab): ChatContextItem | null => {
    const file = assets.office.find((item) => item.id === tab.id);
    if (!file) return null;
    return {
      kind: "office",
      id: `${file.id}@${file.latest_version}`,
      label: file.title,
      office: { artifact_id: file.id, version: file.latest_version, format: file.format },
    } as ChatContextItem;
  };
  const contextFor = (tab: OpenTab) =>
    tab.kind === "office" ? officeContext(tab) : contextOf(tab, labelOf(tab));
  const labelOf = (tab: OpenTab) =>
    (tab.kind === "artifact" ? artifacts?.find((a) => a.id === tab.id)?.title : undefined) ??
    (tab.kind === "office" ? officeTitle(tab.id) : undefined) ??
    (tab.kind === "repofile" ? parseRepoFile(tab.id)?.path.split("/").pop() : undefined) ??
    labels.get(tab.key) ??
    tab.label ??
    (tab.kind === "view" ? splitView(tab.id).view : tab.id);
  const active = tabs.open.find((tab) => tab.key === tabs.active);
  const activeContext = active ? contextFor(active) : null;


  const chatPanel = useRef<PanelImperativeHandle | null>(null);
  const [rootRef, roomy] = useFits(THREE_COLUMNS);
  const [side, setSide] = useState<Side | null>("assets");
  const [sheet, setSheet] = useState<Side | "work" | null>(null);
  const [filter, setFilter] = useState<AssetFilter>("all");

  const sideInline = wide && roomy;


  const [maxed, setMaxed] = useState(false);
  const restoreChat = () => {
    chatPanel.current?.expand();
    setMaxed(false);
  };
  useEffect(() => {
    if (!maxed) return;

    const frame = requestAnimationFrame(() => chatPanel.current?.collapse());
    return () => cancelAnimationFrame(frame);
  }, [maxed]);
  const showSide = (next: Side, toggle = false) => {
    if (!sideInline) return setSheet(next);
    setSide((current) => (toggle && current === next ? null : next));
    restoreChat();
  };


  const [sender, setSender] = useState<((text: string) => boolean) | undefined>();
  const [compose, setCompose] = useState<ComposeRequest>();
  const fill = (request: Omit<ComposeRequest, "nonce">) => {
    setCompose((current) => ({ ...request, nonce: (current?.nonce ?? 0) + 1 }));
    restoreChat();
    if (!wide) setSheet(null);
  };
  const upload = useRef<HTMLInputElement>(null);
  const pickFile = () => upload.current?.click();
  const openAsset = (ref: AssetRef, label?: string) => {
    dispatch({ type: "open", ref, label });
    if (!wide) setSheet("work");
  };

  const openAssetRef = useRef(openAsset);
  useEffect(() => {
    openAssetRef.current = openAsset;
  });
  useEffect(
    () =>
      registerCodeTab((block) => {

        if (window.location.pathname !== "/") return false;
        openAssetRef.current(
          { kind: "codeblock", id: stashCodeBlock(block) },
          block.lang || "code",
        );
        return true;
      }),
    [],
  );

  const newOffice = useNewOffice({
    spaceId: assets.spaceId,
    onOpened: (id) => openAsset({ kind: "office", id }),
  });
  const removeFile = useDeleteFile();
  const deleteOfficeFile = async (id: string, label: string) => {
    const ok = await confirmDialog({
      title: ot.deleteFileTitle(label),
      description: ot.deleteFileHint(),
      confirmLabel: ot.deleteFile(),
      destructive: true,
    });
    if (!ok) return;
    try {
      await removeFile.mutateAsync(id);
      dispatch({ type: "close", key: `office:${id}` });
      toast.success(ot.deletedFile(label));
    } catch (error) {
      toast.error(ot.deleteFileFailed(), {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const fileMenu = useFileMenu({
    files: assets.office,
    askable: assets.askable,
    onDelete: (id, label) => void deleteOfficeFile(id, label),
  });


  const sheetUpload = useSheetUpload("assets");
  const takeUpload = async (files: File[]) => {
    const importAll = async (list: File[]) => {
      for (const file of list) await newOffice({ kind: "import", file });
    };
    await sheetUpload.take(files, {
      online: (sheets) => void importAll(sheets),
      rest: (others) => {
        const { office, rest } = splitUpload(others);
        if (rest.length) fill({ files: rest });
        void importAll(office);
      },
    });
  };
  const activate = (key: string) => {
    dispatch({ type: "activate", key });
    if (!wide) setSheet("work");
  };


  useEffect(() => {
    const { go = null, again = false } = pending.current ?? {};
    pending.current = null;
    if (go === "new") ws.startNew();
    else if (go === "assets" || go === "skills" || go === "history")

      showSide(go, again);
    else if (go === "templates" || go === "explore") activate(go);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync]);


  const { ask } = useDock();
  const [asked, setAsked] = useState<{
    forKey: number;
    item: ChatContextItem;
    suggestions: string[];
    page?: PageRequest & { nonce: number };
  } | null>(null);
  useEffect(() => {
    if (!ask) return;

    if (askFromOtherSpace(tabs.open, ask.item, assets.spaceId)) {
      toast.info(st.viewOnlyHelp());
      dock.clearAsk();
      return;
    }
    if (ask.page) {

      setAsked({
        forKey: ws.open.key,
        item: ask.item,
        suggestions: [],
        page: { ...ask.page, nonce: ask.nonce },
      });
      dock.clearAsk();
      return;
    }
    ws.startNew();
    setAsked({ forKey: ws.open.key + 1, item: ask.item, suggestions: ask.suggestions });
    dock.clearAsk();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask?.nonce]);
  const forThisChat = asked && asked.forKey === ws.open.key ? asked : null;


  const showWork = tabs.active !== "";
  const [chatCollapsed, setChatCollapsed] = useState(false);
  useEffect(() => {
    if (showWork) return;

    if (maxed || chatCollapsed) restoreChat();
    setSheet((current) => (current === "work" ? null : current));

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showWork]);
  const toggleMax = () => {
    if (chatCollapsed || maxed) restoreChat();
    else {
      setSide(null);

      setMaxed(true);
    }
  };
  const panelIds = [
    ...(sideInline && side ? ["side"] : []),
    "chat",
    ...(wide && showWork ? ["work"] : []),
  ];
  const layout = useDefaultLayout({
    id: "shuzi.studio.layout",
    panelIds,
    storage,
    onlySaveAfterUserInteractions: true,
  });

  const sidePanel = (kind: Side, onClose: () => void) => (
    <SidePanel kind={kind} onClose={onClose}>
      {kind === "assets" ? (
        <AssetLibrary
          assets={assets}
          filter={filter}
          onFilter={setFilter}
          activeKey={tabs.active}
          onOpen={openAsset}
          onUpload={pickFile}
          onOffice={(action) => void newOffice(action)}
          onDeleteFile={(id, label) => void deleteOfficeFile(id, label)}
          fileMenu={fileMenu.menu}
          onOpenArtifact={openMyArtifact}
        />
      ) : kind === "skills" ? (
        <SkillsPanel onUse={(name) => fill({ text: `/${name}` })} />
      ) : (
        <div className="flex min-h-0 flex-1 px-3 pb-3">
          <SessionList
            activeId={session}
            onSelect={(id) => {
              ws.select(id);
              if (!wide) setSheet(null);
            }}
            onNew={() => {
              ws.startNew();
              if (!wide) setSheet(null);
            }}
            settings={<PersonalSettingsButton />}
          />
        </div>
      )}
    </SidePanel>
  );

  const renderAsset = (tab: OpenTab) => {
    if (tab.kind === "view") {
      const { model, view } = splitView(tab.id);
      return (
        <ViewDetail
          model={assets.published.find((m) => m.id === model)}
          viewName={view}
          onAsk={(text) => fill({ text })}
        />
      );
    }
    if (tab.kind === "table") return <MyTableDetail id={tab.id} label={labelOf(tab)} />;
    if (tab.kind === "dataset")
      return <DatasetDetail record={assets.collections.find((c) => c.draft.id === tab.id)} />;
    if (tab.kind === "office")
      return (
        <OfficeFileTab
          fileId={tab.id}

          sessionId={artifacts?.some((a) => a.id === tab.id) ? session : null}
          onClose={() => dispatch({ type: "close", key: tab.key })}
          onOpenFile={(id) => openAsset({ kind: "office", id })}
        />
      );
    if (tab.kind === "artifact")

      return (
        <ArtifactPane
          sessionId={session}
          artifactId={tab.id}
          sendText={sender}
          onClose={() => dispatch({ type: "close", key: tab.key })}
          onOpenArtifact={openArtifact}

          onOpenReport={(ref, label) => openAsset(ref, label)}
        />
      );
    if (tab.kind === "codeblock") return <CodeBlockTab id={tab.id} />;
    if (tab.kind === "repofile") {
      const file = parseRepoFile(tab.id);
      return file ? (
        <RepoFileView
          file={file}
          onOpen={(target) => openAsset({ kind: "repofile", id: repoFileId(target) })}
        />
      ) : null;
    }
    if (tab.kind === "file")
      return (
        <FileView
          sessionId={session}
          meta={assets.attachments.find((a) => a.id === tab.id)}

          onOpenArtifact={(id) => openAsset({ kind: "office", id })}

          onOpenPage={(id) => openAsset({ kind: "artifact", id })}
        />
      );
    return (
      <ReportView
        kind={tab.kind}
        id={tab.id}
        label={labelOf(tab)}
        spaceId={tab.space}
        copies={artifacts}
        onOpenCopy={openArtifact}
      />
    );
  };

  const workbench = (
    <Workbench
      tabs={tabs}
      labelOf={labelOf}
      onActivate={(key) => dispatch({ type: "activate", key })}
      onClose={(key) => dispatch({ type: "close", key })}

      renderAsset={(tab) => (
        <ViewOnlyFrame viewOnly={!assets.askable(tab)}>{renderAsset(tab)}</ViewOnlyFrame>
      )}
      maximized={chatCollapsed}
      onToggleMax={wide ? toggleMax : undefined}
      onUpload={pickFile}
      onPickAsset={() => showSide("assets")}
      explore={
        <ExploreTab
          published={assets.published}
          onInsights={() => {
            setFilter("report");
            showSide("assets");
          }}
          onKnowledge={() => {
            setFilter("all");
            showSide("assets");
          }}
          onTemplates={() => activate("templates")}
          onExtensions={() => showSide("skills")}
          onAsk={(text) => fill({ text })}
          onTask={(text, tag) => fill({ text, tag })}
        />
      }
      templates={
        <TemplatesTab onUse={(text) => fill({ text })} onUseTag={(tag) => fill({ tag })} />
      }
    />
  );

  const chat = (
    <WorkspaceChat
      ws={ws}
      welcome={<Welcome onLibrary={() => showSide("assets")} onUpload={pickFile} />}
      compose={compose}
      currentContext={activeContext}

      onOpenArtifact={openArtifact}
      onSender={(send) => setSender(() => send)}

      headerLeading={
        wide ? (
          <HistoryButton activeId={session} onSelect={ws.select} onNew={ws.startNew} />
        ) : undefined
      }
      initialContext={forThisChat && !forThisChat.page ? [forThisChat.item] : undefined}
      suggestions={forThisChat?.suggestions}
      pageRequest={forThisChat?.page}

      onBusyChange={(busy) =>
        !busy && void client.invalidateQueries({ queryKey: ["assistant", "attachments"] })
      }
    />
  );

  return (
    <div ref={rootRef} className="bg-muted/50 flex min-h-0 flex-1 gap-2 p-2" data-slot="studio">
      {tabs.open.map((tab) => (
        <TabContext
          key={`${tab.key}:${tab.opened}`}
          item={assets.askable(tab) ? contextFor(tab) : null}
        />
      ))}
      {sheetUpload.element}
      {fileMenu.element}
      <input
        ref={upload}
        type="file"
        multiple
        hidden
        data-slot="studio-upload"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length) void takeUpload(files);
        }}
      />
      <ResizablePanelGroup
        orientation="horizontal"
        className="min-w-0 flex-1"
        defaultLayout={layout.defaultLayout}
        onLayoutChanged={layout.onLayoutChanged}
      >
        {sideInline && side ? (
          <ResizablePanel id="side" defaultSize={296} minSize={SIDE_MIN} maxSize={480}>
            {sidePanel(side, () => setSide(null))}
          </ResizablePanel>
        ) : null}
        {sideInline && side ? <ResizableHandle className="w-2 bg-transparent" /> : null}
        <ResizablePanel
          id="chat"
          panelRef={chatPanel}

          defaultSize={wide && showWork ? 440 : undefined}
          minSize={wide ? CHAT_MIN : undefined}
          collapsible={wide && maxed}
          collapsedSize={0}
          onResize={(size) => {
            const collapsed = wide && size.inPixels < 1;
            setChatCollapsed(collapsed);

            if (!collapsed && size.inPixels >= CHAT_MIN) setMaxed(false);
          }}
        >
          <section
            className={cn(
              "bg-card h-full min-h-0 flex-col rounded-xl border px-3 pb-3",
              chatCollapsed ? "hidden" : "flex",
            )}
            aria-label={t.assistantName()}
            data-slot="studio-chat"
          >
            {!wide ? (
              <NarrowBar
                onSide={setSheet}
                onNew={ws.startNew}

                onWork={() => (showWork ? setSheet("work") : activate("explore"))}
              />
            ) : null}
            <div className="min-h-0 flex-1">{chat}</div>
          </section>
        </ResizablePanel>
        {wide && showWork ? <ResizableHandle className="w-2 bg-transparent" /> : null}
        {wide && showWork ? (
          <ResizablePanel id="work" minSize={WORK_MIN}>
            <div className="flex h-full min-h-0 gap-2">
              {chatCollapsed ? <ChatRail onRestore={restoreChat} /> : null}
              <div className="bg-card h-full min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border">
                {workbench}
              </div>
            </div>
          </ResizablePanel>
        ) : null}
      </ResizablePanelGroup>
      {wide && !roomy ? (
        <Sheet
          open={sheet !== null && sheet !== "work"}
          onOpenChange={(open) => !open && setSheet(null)}
        >
          <SheetContent
            side="left"
            showCloseButton={false}
            onOpenAutoFocus={(event) => event.preventDefault()}
            className="w-80 gap-0 p-2 sm:max-w-sm"
            data-slot="studio-sheet-side"
          >
            <SheetTitle className="sr-only">{st.title()}</SheetTitle>
            {sheet && sheet !== "work" ? sidePanel(sheet, () => setSheet(null)) : null}
          </SheetContent>
        </Sheet>
      ) : null}
      {!wide ? (
        <>
          <Sheet
            open={sheet !== null && sheet !== "work"}
            onOpenChange={(open) => !open && setSheet(null)}
          >
            <SheetContent
              side="left"
              showCloseButton={false}

              onOpenAutoFocus={(event) => event.preventDefault()}
              className="w-[88vw] gap-0 p-2 sm:max-w-sm"
              data-slot="studio-sheet-side"
            >
              <SheetTitle className="sr-only">{st.title()}</SheetTitle>
              {sheet && sheet !== "work" ? sidePanel(sheet, () => setSheet(null)) : null}
            </SheetContent>
          </Sheet>
          <Sheet open={sheet === "work"} onOpenChange={(open) => !open && setSheet(null)}>
            <SheetContent
              side="right"
              className="w-[96vw] gap-0 p-0 pt-11 sm:max-w-[96vw]"
              data-slot="studio-sheet-work"
            >
              <SheetTitle className="sr-only">{st.workspace()}</SheetTitle>
              {workbench}
            </SheetContent>
          </Sheet>
        </>
      ) : null}
    </div>
  );
}





function ChatRail({ onRestore }: { onRestore: () => void }) {
  return (
    <button
      type="button"
      onClick={onRestore}
      title={st.restore()}
      aria-label={`${st.restore()} · ${t.assistantName()}`}
      data-slot="studio-chat-rail"
      className="bg-card text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:ring-ring/50 flex w-10 shrink-0 flex-col items-center gap-3 rounded-xl border py-3 transition-colors outline-none focus-visible:ring-[3px]"
    >
      <PanelLeftOpen className="size-4" />
      <MessageSquare className="size-4" />
      <span className="text-xs [text-orientation:upright] [writing-mode:vertical-rl]">
        {t.assistantName()}
      </span>
    </button>
  );
}


function HistoryButton({
  activeId,
  onSelect,
  onNew,
}: {
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
}) {
  const [open, setOpen] = useState(false);
  const close = <T extends unknown[]>(action: (...args: T) => void) => {
    return (...args: T) => {
      setOpen(false);
      action(...args);
    };
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={st.history()}
          title={st.history()}
          data-slot="studio-history"
        >
          <History className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex h-[min(30rem,70vh)] w-80 p-3"
        data-slot="studio-history-list"
      >
        <SessionList activeId={activeId} onSelect={close(onSelect)} onNew={close(onNew)} />
      </PopoverContent>
    </Popover>
  );
}

const SIDE_TITLE: Record<Side, () => string> = {
  assets: () => st.assets(),
  skills: () => st.extensions(),
  history: () => st.history(),
};
const SIDE_HELP: Record<Side, () => string> = {
  assets: () => st.assetsHelp(),
  skills: () => st.skillsHelp(),
  history: () => st.historyHelp(),
};

function SidePanel({
  kind,
  onClose,
  children,
}: {
  kind: Side;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <section
      className="bg-card flex h-full min-h-0 flex-col rounded-xl border"
      data-slot="studio-side"
      data-side={kind}
    >
      <header className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-4">
        <h2 className="text-sm font-medium">{SIDE_TITLE[kind]()}</h2>
        <HelpTip>{SIDE_HELP[kind]()}</HelpTip>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="ml-auto"
          aria-label={st.closePanel()}
          title={st.closePanel()}
          onClick={onClose}
        >
          <X />
        </Button>
      </header>
      {children}
    </section>
  );
}

function NarrowBar({
  onSide,
  onNew,
  onWork,
}: {
  onSide: (side: Side) => void;
  onNew: () => void;
  onWork: () => void;
}) {
  const items: [Side, LucideIcon, string][] = [
    ["assets", FolderOpen, st.assets()],
    ["skills", Puzzle, st.extensions()],
    ["history", History, st.history()],
  ];
  return (
    <div
      className="flex shrink-0 items-center gap-0.5 border-b py-1.5"
      data-slot="studio-narrow-bar"
    >
      {items.map(([kind, Icon, label]) => (
        <Button
          key={kind}
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          title={label}
          data-narrow={kind}
          onClick={() => onSide(kind)}
        >
          <Icon />
        </Button>
      ))}
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={t.newChat()}
        title={t.newChat()}
        onClick={onNew}
      >
        <MessageSquarePlus />
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="ml-auto"
        data-narrow="work"
        onClick={onWork}
      >
        <PanelRight /> {st.workspace()}
      </Button>
    </div>
  );
}


function Welcome({ onLibrary, onUpload }: { onLibrary: () => void; onUpload: () => void }) {
  useLocale();
  const reduced = usePrefersReducedMotion();
  const words = [st.wordAnalysis(), st.wordDashboard(), st.wordReport()];
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % 3), 3200);
    return () => clearInterval(timer);
  }, [reduced]);
  const count = useContextItems().length;

  const [before, after] = st.slogan("\u0001").split("\u0001");
  return (
    <div
      className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center"
      data-slot="studio-welcome"
    >
      <h2 className="text-xl font-semibold tracking-tight lg:text-2xl">
        {before}
        <span
          key={index}
          className="decoration-primary animate-in fade-in slide-in-from-bottom-1 inline-block underline decoration-2 underline-offset-8 duration-500"
        >
          {words[index]}
        </span>
        {after}
      </h2>
      <p className="text-muted-foreground max-w-sm text-sm leading-relaxed">{st.welcomeLine()}</p>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="mt-1 rounded-full"
            data-slot="studio-add-context"
          >
            <Plus /> {count ? st.contextAdded(count) : st.addContext()}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center">
          <DropdownMenuItem onSelect={onLibrary}>
            <FolderOpen /> {st.fromLibrary()}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onUpload}>
            <Upload /> {st.uploadFile()}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
