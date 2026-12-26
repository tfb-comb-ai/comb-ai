"use client";

import { ExternalLink } from "lucide-react";
import { History, PanelRightClose, Plus, Sparkles } from "@/components/icons/animated";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type KeyboardEvent, type PointerEvent } from "react";

import { PersonalSettingsButton } from "@/components/assistant-settings/personal-settings";
import { WorkspaceChat, useWorkspace } from "@/components/assistant/assistant-workspace";
import { SessionList } from "@/components/assistant/session-list";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLocale } from "@/i18n/provider";
import type { ChatContextItem } from "@/lib/assistant.gen";
import { dock, MAX_WIDTH, useDock } from "@/lib/assistant/dock-store";
import { useArtifacts } from "@/lib/assistant/hooks";
import { copyOf, type PageRequest } from "@/lib/assistant/page-copy";
import { t } from "@/lib/assistant/text";


const hasOwnChat = (pathname: string) => pathname === "/ai" || pathname === "/";


export function AssistantDockButton() {
  const { locale: uiLocale } = useLocale();
  const pathname = usePathname();
  const { open, generating } = useDock();
  if (hasOwnChat(pathname)) return null;
  const label = open ? t.closeDock() : t.openDock();
  return (
    <Button
      type="button"
      variant={open ? "secondary" : "ghost"}
      size="icon-sm"
      className="relative"
      aria-label={label}
      aria-pressed={open}
      title={label}
      data-slot="assistant-dock-button"
      onClick={dock.toggle}
    >
      <Sparkles className="size-4" />
      {generating ? (
        <span
          className="absolute top-1 right-1 size-2 animate-pulse rounded-full bg-blue-500"
          role="status"
          aria-label={t.generatingState()}
          data-slot="assistant-dock-generating"
        />
      ) : null}
    </Button>
  );
}

const STEP = 24;








export function AssistantDock() {
  const { locale: uiLocale } = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const { open, width, ask } = useDock();
  const ws = useWorkspace(null, open && !hasOwnChat(pathname));
  const [everOpened, setEverOpened] = useState(open);

  const [asked, setAsked] = useState<{
    forKey: number;
    item: ChatContextItem;
    suggestions: string[];
    page?: PageRequest & { nonce: number };
  } | null>(null);
  const forThisChat = asked && asked.forKey === ws.open.key ? asked : null;

  const current = ws.open.sessionId;
  useEffect(() => dock.setSession(current ?? null), [current]);
  const artifacts = useArtifacts(current).data;
  useEffect(() => {

    if (!ask || pathname === "/") return;

    const reuse = !!ask.page && !!copyOf(artifacts, ask.page.page.code);
    if (!reuse) ws.startNew();
    setView("chat");

    if (ask.page && width < MAX_WIDTH) dock.setWidth(MAX_WIDTH);
    setAsked({
      forKey: reuse ? ws.open.key : ws.open.key + 1,
      item: ask.item,
      suggestions: ask.suggestions,

      page: ask.page && { ...ask.page, nonce: ask.nonce },
    });
    dock.clearAsk();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask?.nonce]);
  const [history, setHistory] = useState(false);

  const [view, setView] = useState<"chat" | "list">("chat");
  useEffect(() => {
    if (open) setEverOpened(true);
  }, [open]);

  const resize = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (moved: globalThis.PointerEvent) =>
      dock.setWidth(window.innerWidth - moved.clientX);
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };
  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") dock.setWidth(width + STEP);
    else if (event.key === "ArrowRight") dock.setWidth(width - STEP);
    else return;
    event.preventDefault();
  };


  const visible = open && !hasOwnChat(pathname);
  return (
    <aside
      aria-label={t.assistantName()}
      data-slot="assistant-dock"
      style={{ "--dock-width": `${width}px` } as React.CSSProperties}
      className={`bg-background relative z-40 flex-col border-l max-md:fixed max-md:inset-0 md:sticky md:top-0 md:h-dvh md:w-(--dock-width) md:shrink-0 ${visible ? "flex" : "hidden"}`}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t.resizePanel()}
        aria-valuenow={width}
        tabIndex={0}
        className="hover:bg-primary/30 focus-visible:bg-primary/40 absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize md:block"
        onPointerDown={resize}
        onKeyDown={resizeByKey}
      />
      <header className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
        <Sparkles className="text-muted-foreground size-4" />
        <span className="flex-1 truncate text-sm font-medium">{t.assistantName()}</span>
        <Popover open={history} onOpenChange={setHistory}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t.history()}
              title={t.history()}
            >
              <History className="size-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="flex h-[28rem] w-80 flex-col">
            <SessionList
              activeId={ws.open.sessionId}
              onSelect={(id) => {
                ws.select(id);
                setView("chat");
                setHistory(false);
              }}
              onNew={() => {
                ws.startNew();
                setView("chat");
                setHistory(false);
              }}
            />
          </PopoverContent>
        </Popover>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t.newChat()}
          title={t.newChat()}
          onClick={() => {
            ws.startNew();
            setView("chat");
          }}
        >
          <Plus className="size-4" />
        </Button>
        <PersonalSettingsButton />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t.openFullPage()}
          title={t.openFullPage()}
          onClick={() => {
            const id = ws.open.sessionId;
            dock.setOpen(false);
            router.push(id ? `/ai?session=${id}` : "/ai");
          }}
        >
          <ExternalLink className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t.closeDock()}
          title={t.closeDock()}
          onClick={() => dock.setOpen(false)}
        >
          <PanelRightClose className="size-4" />
        </Button>
      </header>
      <div className="min-h-0 flex-1 p-2">

        {everOpened ? (
          <div className={view === "chat" ? "h-full" : "hidden"}>
            <WorkspaceChat
              ws={ws}
              onBusyChange={dock.setGenerating}

              initialContext={forThisChat && !forThisChat.page ? [forThisChat.item] : undefined}
              suggestions={forThisChat?.suggestions}
              pageRequest={forThisChat?.page}
              onBack={() => setView("list")}
              backLabel={t.backToSessions()}
            />
          </div>
        ) : null}
        {view === "list" ? (
          <div className="flex h-full min-h-0 flex-col" data-slot="dock-session-list">
            <SessionList
              activeId={ws.open.sessionId}
              onSelect={(id) => {

                if (id !== ws.open.sessionId) ws.select(id);
                setView("chat");
              }}
              onNew={() => {

                if (ws.open.sessionId) ws.startNew();
                setView("chat");
              }}
            />
          </div>
        ) : null}
      </div>
    </aside>
  );
}
