"use client";

import { Archive, ArchiveRestore, Loader2, MoreHorizontal, Pencil, Search } from "lucide-react";
import { Plus, Trash2 } from "@/components/icons/animated";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/i18n/provider";
import type { SessionOut } from "@/lib/assistant.gen";
import { useDeleteSession, usePatchSession, useSessions } from "@/lib/assistant/hooks";
import { groupSessionsByTime } from "@/lib/assistant/session-groups";
import { isUnread, recordSeen, useLive, useSeen } from "@/lib/assistant/session-status";
import { t } from "@/lib/assistant/text";
import { confirmDialog } from "@/lib/confirm";
import { cn } from "@/lib/utils";

const BUCKET_LABEL = {
  proposals: t.officeProposals,
  today: t.today,
  week: t.thisWeek,
  earlier: t.earlier,
} as const;

function SessionRow({
  session,
  active,
  generating,
  unread,
  onSelect,
  onDeleted,
}: {
  session: SessionOut;
  active: boolean;

  generating: boolean;
  unread: boolean;
  onSelect: () => void;
  onDeleted: () => void;
}) {
  const patch = usePatchSession();
  const remove = useDeleteSession();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renaming) input.current?.select();
  }, [renaming]);

  const commit = () => {
    const title = draft.trim();
    setRenaming(false);
    if (title && title !== session.title) patch.mutate({ id: session.id, patch: { title } });
  };

  const confirmDelete = async () => {
    const ok = await confirmDialog({
      title: t.deleteTitle(),
      description: t.deleteDescription(),
      confirmLabel: t.delete(),
      destructive: true,
    });
    if (!ok) return;
    await remove.mutateAsync(session.id);
    onDeleted();
  };

  return (
    <li
      className={cn(
        "group hover:bg-accent flex items-center gap-1 rounded-md pr-1",
        active && "bg-accent",
      )}
    >
      {renaming ? (
        <Input
          ref={input}
          value={draft}
          aria-label={t.sessionName()}
          className="m-1 h-8"
          maxLength={120}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
            if (event.key === "Escape") setRenaming(false);
          }}
        />
      ) : (
        <button
          type="button"
          className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-sm"
          aria-current={active}
          data-session={session.id}
          onClick={onSelect}
        >
          {session.title || t.newChat()}
        </button>
      )}
      {generating ? (
        <Loader2
          className="text-muted-foreground size-3.5 shrink-0 animate-spin"
          role="status"
          aria-label={t.generatingState()}
          data-slot="session-generating"
        />
      ) : unread ? (
        <span
          className="size-2 shrink-0 rounded-full bg-blue-500"
          role="status"
          aria-label={t.newAnswer()}
          data-slot="session-unread"
        />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
            aria-label={session.title || t.newChat()}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              setDraft(session.title);
              setRenaming(true);
            }}
          >
            <Pencil /> {t.rename()}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              patch.mutate({ id: session.id, patch: { archived: !session.archived } })
            }
          >
            {session.archived ? <ArchiveRestore /> : <Archive />}
            {session.archived ? t.unarchive() : t.archive()}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => void confirmDelete()}>
            <Trash2 /> {t.delete()}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}


export function SessionList({
  activeId,
  onSelect,
  onNew,
  settings,
}: {
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;

  settings?: ReactNode;
}) {
  const { locale: uiLocale } = useLocale();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const sessions = useSessions(query, archived);
  const seen = useSeen();
  const live = useLive();

  useEffect(() => {
    if (sessions.data) recordSeen(sessions.data, activeId);
  }, [sessions.data, activeId]);
  const groups = useMemo(
    () => groupSessionsByTime(sessions.data ?? [], new Date()),
    [sessions.data],
  );

  return (
    <aside className="flex min-h-0 w-full flex-col gap-2" aria-label={t.searchSessions()}>
      <div className="flex gap-2">
        <Button type="button" className="flex-1" onClick={onNew}>
          <Plus /> {t.newChat()}
        </Button>
        {settings}
      </div>
      <div className="relative">
        <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
        <Input
          value={search}
          placeholder={t.searchSessions()}
          aria-label={t.searchSessions()}
          className="pl-8"
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <Button
        type="button"
        variant={archived ? "secondary" : "ghost"}
        size="sm"
        className="justify-start"
        onClick={() => setArchived((value) => !value)}
      >
        <Archive /> {archived ? t.backToSessions() : t.archived()}
      </Button>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {groups.length === 0 && !sessions.isPending ? (
          <p className="text-muted-foreground px-2 py-4 text-sm">
            {query || archived ? t.noMatchingSessions() : t.noSessions()}
          </p>
        ) : null}
        {groups.map((group) => (
          <section key={group.key} className="mb-3">
            <h3 className="text-muted-foreground px-2 pb-1 text-xs font-medium">
              {BUCKET_LABEL[group.key]()}
            </h3>
            <ul>
              {group.sessions.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  active={session.id === activeId}
                  generating={session.generating === true || live.has(session.id)}
                  unread={isUnread(session, seen, activeId)}
                  onSelect={() => onSelect(session.id)}
                  onDeleted={() => {
                    if (session.id === activeId) onNew();
                  }}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}
