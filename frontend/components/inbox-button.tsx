"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Bell } from "@/components/icons/animated";
import { usePageTabs } from "@/components/page-tabs-provider";
import { useSpace } from "@/components/space-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UserRef } from "@/components/user-ref";
import { useLocale } from "@/i18n/provider";
import { localizedRecordField } from "@/i18n/record-text";
import { api } from "@/lib/api";
import { listApplyRequests } from "@/lib/code-apply";
import { codeApi } from "@/lib/code-repo";
import type {
  CodeApplyRecord,
  CodePublishRequestItem,
  InboxNotice,
  InboxTodo,
} from "@/lib/contracts.gen";
import { formatRelative } from "@/lib/format";
import { INBOX_KEY, groupBySpace, noticePath, todoPath, useInbox, useMarkRead } from "@/lib/inbox";
import { inboxText as t } from "@/lib/inbox-text";
import { cn } from "@/lib/utils";



const ReviewDialog = dynamic(
  () => import("@/components/code/review-dialog").then((m) => m.ReviewDialog),
  { ssr: false },
);
const ApplyReviewDialog = dynamic(
  () => import("@/components/code/apply-review-dialog").then((m) => m.ApplyReviewDialog),
  { ssr: false },
);

type Reviewing = { spaceId: string } & (
  { publish: CodePublishRequestItem } | { apply: CodeApplyRecord }
);


async function loadRequest(todo: InboxTodo): Promise<Reviewing | null> {
  const spaceId = todo.space_id ?? "";
  if (todo.source === "apply") {
    const record = (await listApplyRequests(spaceId)).find((r) => r.id === todo.id);
    return record?.state === "pending_review" ? { spaceId, apply: record } : null;
  }

  const [item] = await api.get<CodePublishRequestItem[]>(
    codeApi(spaceId, `/publish-requests?change=${encodeURIComponent(todo.id)}`),
  );
  return item ? { spaceId, publish: item } : null;
}






export function InboxButton() {
  const { locale } = useLocale();
  const client = useQueryClient();
  const router = useRouter();
  const { spaces, current } = useSpace();
  const { switchSpace } = usePageTabs();
  const inbox = useInbox();
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<Reviewing | null>(null);
  const [tab, setTab] = useState("todos");
  const markRead = useMarkRead();
  const items = inbox.data?.items ?? [];
  const notices = inbox.data?.notices ?? [];
  const unread = notices.filter((n) => !n.read).map((n) => n.id);

  const refresh = () => void client.invalidateQueries({ queryKey: INBOX_KEY });

  const go = (spaceId: string | null | undefined, path: string) => {
    setOpen(false);
    if (spaceId && spaceId !== current?.id) switchSpace(spaceId, path);
    else router.push(path);
  };

  async function pickNotice(notice: InboxNotice) {
    if (!notice.read) markRead.mutate([notice.id]);
    setOpening(notice.id);
    try {
      go(notice.space_id, await noticePath(notice));
    } finally {
      setOpening(null);
    }
  }

  async function pick(todo: InboxTodo) {
    setOpening(todo.id);
    try {
      if (todo.kind === "approve") {
        const found = await loadRequest(todo);
        if (found) {
          setOpen(false);
          setReviewing(found);
        } else {
          toast.info(t.gone());
          refresh();
        }
        return;
      }
      go(todo.space_id, await todoPath(todo));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setOpening(null);
    }
  }


  const closeReview = () => {
    setReviewing(null);
    refresh();
    setOpen(true);
  };

  const spaceName = (id: string | null, fallback: string) => {
    if (id === null) return t.platform();
    const space = spaces.find((s) => s.id === id);
    return (space && localizedRecordField(space, "name", locale)) || fallback;
  };

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) setTab(items.length === 0 && unread.length > 0 ? "notices" : "todos");
          setOpen(next);
        }}
      >
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="relative"
            aria-label={[
              items.length ? t.count(items.length) : t.center(),
              ...(unread.length ? [t.unread()] : []),
            ].join(" · ")}
            data-testid="inbox-button"
          >
            <Bell />
            {items.length > 0 && (
              <Badge
                aria-hidden
                data-testid="inbox-count"
                className="absolute -top-1 -right-1 h-4 min-w-4 justify-center px-1 text-[10px]"
              >
                {items.length > 99 ? "99+" : items.length}
              </Badge>
            )}
            {unread.length > 0 && (
              <UnreadDot
                testId="inbox-dot"
                className={cn("absolute right-0.5", items.length > 0 ? "bottom-0.5" : "top-0.5")}
              />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-96 max-w-[calc(100vw-1rem)]"
          aria-label={t.center()}
          data-testid="inbox-panel"
        >
          {inbox.isPending ? (
            <Loader2 className="text-muted-foreground mx-auto my-4 size-5 animate-spin" />
          ) : inbox.isError && !inbox.data ? (
            <div className="flex flex-col items-center gap-2 py-4 text-sm" role="alert">
              <p className="text-muted-foreground">{t.failedToLoad()}</p>
              <Button variant="outline" size="xs" onClick={() => void inbox.refetch()}>
                {t.retry()}
              </Button>
            </div>
          ) : (
            <Tabs value={tab} onValueChange={setTab}>
              <div className="flex items-center justify-between gap-2">
                <TabsList variant="line">
                  <TabsTrigger value="todos">
                    {t.title()}
                    {items.length > 0 && <span className="tabular-nums">{items.length}</span>}
                  </TabsTrigger>
                  <TabsTrigger value="notices">
                    {t.notices()}
                    {unread.length > 0 && <UnreadDot label={t.unread()} />}
                  </TabsTrigger>
                </TabsList>
                {tab === "notices" && unread.length > 0 && (
                  <Button
                    variant="ghost"
                    size="xs"
                    data-testid="inbox-read-all"
                    onClick={() =>
                      markRead.mutate(unread, { onError: (error) => toast.error(error.message) })
                    }
                  >
                    {t.readAll()}
                  </Button>
                )}
              </div>
              <TabsContent value="todos" className={PANE}>
                {items.length === 0 ? (
                  <Empty>{t.empty()}</Empty>
                ) : (
                  groupBySpace(items, current?.id).map(([id, rows]) => {
                    const name = spaceName(id, rows[0].space_name ?? "");
                    return (
                      <section key={id ?? ""} aria-label={name} data-testid="inbox-space">
                        <h3 className="text-muted-foreground truncate px-2 pb-1 text-xs">{name}</h3>
                        <ul>
                          {rows.map((todo) => (
                            <li key={`${todo.kind}:${todo.id}`}>
                              <Row
                                item={todo}
                                testId="inbox-item"
                                label={t.kind[todo.kind]()}
                                title={todo.title}
                                detail={
                                  todo.stale
                                    ? `${todo.detail} · ${t.stale[todo.stale]()}`
                                    : todo.detail
                                }
                                count={todo.count}
                                busy={opening === todo.id}
                                disabled={opening !== null}
                                onPick={() => void pick(todo)}
                              />
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })
                )}
              </TabsContent>
              <TabsContent value="notices" className={PANE}>
                {notices.length === 0 ? (
                  <Empty>{t.noNotices()}</Empty>
                ) : (
                  <ul>
                    {notices.map((notice) => (
                      <li key={notice.id}>
                        <Row
                          item={notice}
                          testId="inbox-notice"
                          label={t.notice[notice.kind]()}
                          title={
                            notice.title ||
                            notice.resources?.map((r) => r.code).join("、") ||
                            t.deployment()
                          }
                          space={spaceName(notice.space_id ?? null, notice.space_name ?? "")}
                          unread={!notice.read}
                          busy={opening === notice.id}
                          disabled={opening !== null}
                          onPick={() => void pickNotice(notice)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </TabsContent>
            </Tabs>
          )}
        </PopoverContent>
      </Popover>
      {reviewing && "publish" in reviewing && (
        <ReviewDialog spaceId={reviewing.spaceId} item={reviewing.publish} onClose={closeReview} />
      )}
      {reviewing && "apply" in reviewing && (
        <ApplyReviewDialog
          spaceId={reviewing.spaceId}
          record={reviewing.apply}
          onClose={closeReview}
        />
      )}
    </>
  );
}

const PANE = "mt-1 flex max-h-[min(28rem,60vh)] flex-col gap-3 overflow-y-auto";

const BAD = new Set<InboxTodo["kind"] | InboxNotice["kind"]>([
  "returned",
  "failed",
  "live_failed",
  "build_failed",
  "import_failed",
  "row_policy_stale",
]);

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="text-muted-foreground py-4 text-center text-sm" role="status">
      {children}
    </p>
  );
}


function UnreadDot({
  label,
  testId,
  className,
}: {
  label?: string;
  testId?: string;
  className?: string;
}) {
  return (
    <span
      className={cn("bg-destructive size-2 shrink-0 rounded-full", className)}
      data-testid={testId}
      aria-hidden={label ? undefined : true}
    >
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}

function Row({
  item,
  testId,
  label,
  title,
  detail = item.detail,
  count = 1,
  space,
  unread = false,
  busy,
  disabled,
  onPick,
}: {
  item: InboxTodo | InboxNotice;
  testId: string;
  label: string;
  title?: string;
  detail?: string;
  count?: number;
  space?: string;
  unread?: boolean;
  busy: boolean;
  disabled: boolean;
  onPick: () => void;
}) {

  return (
    <button
      type="button"
      data-testid={testId}
      data-kind={item.kind}
      data-unread={unread || undefined}
      disabled={disabled}
      className="hover:bg-muted focus-visible:ring-ring grid w-full grid-cols-1 gap-0.5 rounded-md p-2 text-left text-sm focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
      onClick={onPick}
    >
      <span className="flex items-center gap-2">
        <Badge variant={BAD.has(item.kind) ? "destructive" : "secondary"}>{label}</Badge>
        <span className="min-w-0 flex-1 truncate font-medium" title={title}>
          {title}
        </span>
        {count > 1 && <span className="tabular-nums">{count}</span>}
        {unread && <UnreadDot label={t.unreadItem()} />}
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
      </span>
      {detail && (
        <span className="text-muted-foreground truncate text-xs" title={detail}>
          {detail}
        </span>
      )}
      <span className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
        {space && (
          <>
            <span className="truncate">{space}</span>
            <span aria-hidden>·</span>
          </>
        )}
        {item.actor && (
          <>
            <UserRef id={item.actor} name={item.actor_name} plain />
            <span aria-hidden>·</span>
          </>
        )}
        <span className="shrink-0">{formatRelative(item.at)}</span>
      </span>
    </button>
  );
}
