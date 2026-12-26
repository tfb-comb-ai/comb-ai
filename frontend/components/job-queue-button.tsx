"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ListChecks, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { t } from "@/lib/draft-text";
import { useCancelJob, useJobs, useWhoAmI } from "@/lib/hooks";
import { dismissPublication, useWatchedPublications } from "@/lib/publish-watch";

const DAY = 24 * 60 * 60 * 1000;
const SEEN_KEY = "shuzi.jobs.failures-seen.v1";
const readSeen = () => {
  try {
    return Number(localStorage.getItem(SEEN_KEY) ?? 0);
  } catch {
    return 0;
  }
};

type Failure = {
  id: string;
  title: string;
  error: string;
  href: string;
  at: number;
  local?: boolean;
};

const KIND_LABEL: Record<string, string> = {
  get workflow() {
    return translate("host:m_c71d0bca46eb");
  },
  get export() {
    return translate("host:m_76420433f22d");
  },
  get landing() {
    return translate("host:m_33afc4103402");
  },

  get dataset() {
    return translate("host:m_bc51fb4e2e35");
  },
};


export function JobQueueButton() {
  const { locale: uiLocale } = useLocale();

  const router = useRouter();
  const active = useJobs("active");
  const done = useJobs("done");

  const me = useWhoAmI().data?.actor_id;
  const mine = (job: { actor_id?: string }) => !job.actor_id || job.actor_id === me;
  const cancel = useCancelJob();
  const count = active.data?.active_count ?? 0;
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(readSeen);



  const publications = useWatchedPublications();
  const failures: Failure[] = [
    ...(done.data?.items ?? [])
      .filter((job) => job.status === "failed" && mine(job))
      .map((job) => ({
        id: job.id,
        title: `${KIND_LABEL[job.kind] ?? job.kind} · ${localizedRecordField(job, "title", uiLocale)}`,
        error: job.error ?? "",
        href: job.detail_href ?? "",
        at: Date.parse(job.finished_at ?? job.queued_at),
      })),
    ...publications
      .filter((item) => item.failed)
      .map((item) => ({
        id: item.changeId,
        title: t.publishFailed(item.title),
        error: item.failed ?? "",
        href: item.href,
        at: item.at,
        local: true,
      })),
  ]
    .filter((item) => Date.now() - item.at < DAY)
    .sort((a, b) => b.at - a.at)
    .slice(0, 8);
  const unseen = failures.some((item) => item.at > seen);


  const previous = useRef<Set<string> | null>(null);
  const refetchDone = done.refetch;
  useEffect(() => {
    if (!active.data) return;
    const ids = new Set((active.data.items ?? []).map((job) => job.id));
    const before = previous.current;
    previous.current = ids;
    const left = before ? [...before].filter((id) => !ids.has(id)) : [];
    if (!left.length) return;
    void refetchDone().then(({ data }) => {
      for (const job of data?.items ?? []) {
        const own = !job.actor_id || job.actor_id === me;
        if (!left.includes(job.id) || job.status !== "failed" || !own) continue;
        const href = job.detail_href;
        toast.error(t.jobFailed(localizedRecordField(job, "title", uiLocale)), {
          id: `job-failed-${job.id}`,
          description: job.error ?? undefined,
          duration: 15_000,
          action: href ? { label: t.goFix(), onClick: () => router.push(href) } : undefined,
        });
      }
    });
  }, [active.data, refetchDone, router, uiLocale, me]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          void refetchDone();
          const now = Date.now();
          setSeen(now);
          try {
            localStorage.setItem(SEEN_KEY, String(now));
          } catch {

          }
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="relative"
          aria-label={translate("host:m_d7edee3f40ce")}
        >
          <ListChecks />
          {count > 0 && (
            <Badge className="absolute -top-1 -right-1 h-4 min-w-4 justify-center px-1 text-[10px]">
              {count > 99 ? "99+" : count}
            </Badge>
          )}
          {unseen && (
            <span
              data-testid="job-failures-unseen"
              className="bg-destructive absolute -bottom-0.5 -left-0.5 size-2 rounded-full"
            />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverTitle>{translate("host:m_640de544ffb3")}</PopoverTitle>
        <div className="mt-2 flex max-h-80 flex-col gap-1 overflow-y-auto">
          {!active.data?.items?.length && (
            <p className="text-muted-foreground py-4 text-center text-sm">
              {translate("host:m_9d6a46b58986")}
            </p>
          )}
          {active.data?.items?.map((job) => (
            <div
              key={job.id}
              className="hover:bg-muted flex items-center gap-2 rounded-md p-2 text-sm"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">
                  {KIND_LABEL[job.kind] ?? job.kind} ·{" "}
                  {localizedRecordField(job, "title", uiLocale)}
                </p>
                <p className="text-muted-foreground truncate text-xs" title={job.note || undefined}>
                  {job.status === "running"
                    ? translate("host:m_1f0eb99b7ed0")
                    : translate("host:m_d6f766f2adf5")}

                  {job.note ? ` · ${job.note}` : ""}
                </p>
                {job.status === "running" && job.progress_total ? (
                  <Progress
                    className="mt-1 h-1.5"
                    aria-label={job.note || job.title}
                    value={((job.progress_done ?? 0) / job.progress_total) * 100}
                  />
                ) : null}
              </div>
              {job.cancellable && (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate({ kind: job.kind, id: job.id })}
                >
                  {" "}
                  {translate("host:m_ca4d973c0b00")}{" "}
                </Button>
              )}
            </div>
          ))}
        </div>
        {failures.length > 0 && (
          <section aria-label={t.recentFailures()} className="mt-3 border-t pt-2">
            <p className="text-muted-foreground mb-1 text-xs font-medium">{t.recentFailures()}</p>
            <div className="flex max-h-60 flex-col gap-1 overflow-y-auto">
              {failures.map((item) => (
                <div key={item.id} className="hover:bg-muted flex items-start gap-2 rounded-md p-2">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="truncate font-medium">{item.title}</p>
                    {item.error && (
                      <p className="text-destructive line-clamp-2 text-xs" title={item.error}>
                        {item.error}
                      </p>
                    )}
                  </div>
                  {item.href && (
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        setOpen(false);
                        router.push(item.href);
                      }}
                    >
                      {t.goFix()}
                    </Button>
                  )}
                  {item.local && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t.dismiss()}
                      onClick={() => dismissPublication(item.id)}
                    >
                      <X />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </PopoverContent>
    </Popover>
  );
}
