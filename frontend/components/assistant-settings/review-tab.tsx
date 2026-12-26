"use client";

import { UserRef } from "@/components/user-ref";
import { History } from "@/components/icons/animated";
import { useEffect, useState } from "react";

import { FeedbackList } from "@/components/assistant-settings/feedback-list";
import { ReviewViewer } from "@/components/assistant-settings/review-viewer";
import { SessionId } from "@/components/assistant-settings/session-id";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { useAccessLog, useAdminSessions, type ReviewFilters } from "@/lib/assistant/admin-hooks";
import { accessActionLabel } from "@/lib/assistant/memory";
import { t } from "@/lib/assistant/text";

function AccessLog({ onBack, onOpen }: { onBack: () => void; onOpen: (id: string) => void }) {
  const { locale: uiLocale } = useLocale();
  const log = useAccessLog(true);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          {t.backToList()}
        </Button>
        <h2 className="text-base font-medium">{t.accessLog()}</h2>
      </div>
      {log.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {log.data && log.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t.noAccessLog()}</p>
      ) : null}
      {log.data && log.data.length > 0 ? (
        <table className="w-full text-sm" data-slot="access-log">
          <thead className="text-muted-foreground text-left text-xs">
            <tr>
              <th className="py-1">{t.timeLabel()}</th>
              <th>{t.adminLabel()}</th>
              <th>{t.actionLabel()}</th>
              <th>{t.userLabel()}</th>
              <th>{t.sessionLabel()}</th>
            </tr>
          </thead>
          <tbody>
            {log.data.map((entry) => (
              <tr key={entry.id} className="border-t" data-action={entry.action}>
                <td className="py-1">{new Date(entry.at).toLocaleString(uiLocale)}</td>
                <td>
                  <UserRef id={entry.admin_id} />
                </td>
                <td>{accessActionLabel(entry.action)}</td>
                <td>
                  <UserRef id={entry.owner_id} />
                </td>
                <td>
                  {entry.session_id ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto p-0 font-mono text-xs"
                      title={entry.session_id}
                      onClick={() => onOpen(entry.session_id!)}
                    >
                      {entry.session_id.slice(0, 8)}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}


export function ReviewTab() {
  const { locale: uiLocale } = useLocale();
  const [filters, setFilters] = useState<ReviewFilters>({
    userId: "",
    q: "",
    since: "",
    until: "",
  });

  const [applied, setApplied] = useState(filters);
  useEffect(() => {
    const timer = setTimeout(() => setApplied(filters), 300);
    return () => clearTimeout(timer);
  }, [filters]);
  const sessions = useAdminSessions(applied);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [view, setView] = useState<"sessions" | "feedback">("sessions");

  if (openId)
    return <ReviewViewer key={openId} sessionId={openId} onBack={() => setOpenId(null)} />;
  if (showLog)
    return (
      <AccessLog
        onBack={() => setShowLog(false)}
        onOpen={(id) => {
          setShowLog(false);
          setOpenId(id);
        }}
      />
    );

  const field = (name: keyof ReviewFilters, value: string) =>
    setFilters({ ...filters, [name]: value });
  return (
    <div className="max-w-4xl space-y-3">
      <Alert>
        <AlertDescription className="space-y-1">
          <p>{t.reviewLogNotice()}</p>
        </AlertDescription>
      </Alert>
      <div className="flex gap-1" role="group" data-slot="review-views">
        {(["sessions", "feedback"] as const).map((name) => (
          <Button
            key={name}
            type="button"
            size="sm"
            variant={view === name ? "secondary" : "ghost"}
            aria-pressed={view === name}
            data-view={name}
            onClick={() => setView(name)}
          >
            {name === "sessions" ? t.reviewViewSessions() : t.reviewViewFeedback()}
          </Button>
        ))}
      </div>
      {view === "feedback" ? <FeedbackList onOpen={setOpenId} /> : null}
      {view === "sessions" ? (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <Input
              className="w-40"
              aria-label={t.userLabel()}
              placeholder={t.userLabel()}
              value={filters.userId}
              onChange={(e) => field("userId", e.target.value)}
            />
            <Input
              className="w-52"
              aria-label={t.keywordOrIdLabel()}
              placeholder={t.keywordOrIdLabel()}
              value={filters.q}
              onChange={(e) => field("q", e.target.value)}
            />
            <label className="text-muted-foreground flex items-center gap-1 text-xs">
              {t.sinceLabel()}
              <Input
                type="date"
                className="w-36"
                value={filters.since}
                onChange={(e) => field("since", e.target.value)}
              />
            </label>
            <label className="text-muted-foreground flex items-center gap-1 text-xs">
              {t.untilLabel()}
              <Input
                type="date"
                className="w-36"
                value={filters.until}
                onChange={(e) => field("until", e.target.value)}
              />
            </label>
            <div className="flex-1" />
            <Button type="button" variant="outline" size="sm" onClick={() => setShowLog(true)}>
              <History /> {t.accessLog()}
            </Button>
          </div>
          {sessions.isPending ? <Skeleton className="h-24 w-full" /> : null}
          {sessions.data && sessions.data.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t.noMatchingSessions()}</p>
          ) : null}
          <ul className="divide-y rounded-md border" data-slot="review-list">
            {sessions.data?.map((session) => (
              <li key={session.id}>
                <button
                  type="button"
                  className="hover:bg-accent flex w-full items-center gap-3 px-3 py-2 text-left text-sm"
                  onClick={() => setOpenId(session.id)}
                >
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {session.title || t.newChat()}
                  </span>
                  {session.failed_steps ? (
                    <Badge variant="destructive" data-slot="failed-steps">
                      {t.failedSteps(session.failed_steps)}
                    </Badge>
                  ) : null}
                  {session.hidden ? <Badge variant="secondary">{t.hiddenByUser()}</Badge> : null}
                  <SessionId id={session.id} short />
                  <UserRef
                    id={session.owner_id}
                    plain
                    className="text-muted-foreground shrink-0 text-xs"
                  />
                  <span className="text-muted-foreground shrink-0 text-xs">
                    {t.messageCount(session.message_count)}
                  </span>
                  <span className="text-muted-foreground shrink-0 text-xs">
                    {new Date(session.last_message_at).toLocaleString(uiLocale)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
