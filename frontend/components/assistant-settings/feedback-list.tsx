"use client";

import { UserRef } from "@/components/user-ref";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { useAdminFeedback, useDraftEvalCase } from "@/lib/assistant/admin-hooks";
import { REASONS, type FeedbackFilters } from "@/lib/assistant/feedback";
import { reasonLabel } from "@/lib/assistant/feedback-labels";
import { t } from "@/lib/assistant/text";

const selectClass =
  "border-input bg-background h-9 rounded-md border px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50";





export function FeedbackList({ onOpen }: { onOpen: (sessionId: string) => void }) {
  const { locale: uiLocale } = useLocale();
  const [filters, setFilters] = useState<FeedbackFilters>({
    rating: "",
    reason: "",
    llmModel: "",
    promptVersion: "",
  });

  const [applied, setApplied] = useState(filters);
  useEffect(() => {
    const timer = setTimeout(() => setApplied(filters), 300);
    return () => clearTimeout(timer);
  }, [filters]);
  const feedback = useAdminFeedback(applied);
  const draft = useDraftEvalCase();
  return (
    <div className="space-y-3" data-slot="feedback-list">
      <div className="flex flex-wrap items-end gap-2">
        <select
          className={selectClass}
          aria-label={t.feedbackAllRatings()}
          value={filters.rating}
          onChange={(e) => setFilters({ ...filters, rating: e.target.value as "" | "up" | "down" })}
        >
          <option value="">{t.feedbackAllRatings()}</option>
          <option value="up">{t.feedbackRatingUp()}</option>
          <option value="down">{t.feedbackRatingDown()}</option>
        </select>
        <select
          className={selectClass}
          aria-label={t.feedbackAllReasons()}
          value={filters.reason}
          onChange={(e) =>
            setFilters({ ...filters, reason: e.target.value as FeedbackFilters["reason"] })
          }
        >
          <option value="">{t.feedbackAllReasons()}</option>
          {REASONS.map((reason) => (
            <option key={reason} value={reason}>
              {reasonLabel(reason)}
            </option>
          ))}
        </select>
        <Input
          className="w-44"
          aria-label={t.feedbackModelFilter()}
          placeholder={t.feedbackModelFilter()}
          value={filters.llmModel}
          onChange={(e) => setFilters({ ...filters, llmModel: e.target.value })}
        />
        <Input
          className="w-52"
          aria-label={t.feedbackVersionFilter()}
          placeholder={t.feedbackVersionFilter()}
          value={filters.promptVersion}
          onChange={(e) => setFilters({ ...filters, promptVersion: e.target.value })}
        />
      </div>
      {feedback.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {feedback.data && feedback.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t.noFeedback()}</p>
      ) : null}
      <ul className="divide-y rounded-md border" data-slot="feedback-rows">
        {feedback.data?.map((row) => (
          <li key={row.message_id} className="hover:bg-accent flex items-start">
            <button
              type="button"
              className="flex min-w-0 flex-1 items-start gap-3 px-3 py-2 text-left text-sm"
              data-slot="feedback-row"
              data-rating={row.rating}
              onClick={() => onOpen(row.session_id)}
            >
              {row.rating === "up" ? (
                <ThumbsUp className="mt-0.5 size-4 shrink-0" aria-label={t.feedbackRatingUp()} />
              ) : (
                <ThumbsDown
                  className="mt-0.5 size-4 shrink-0"
                  aria-label={t.feedbackRatingDown()}
                />
              )}
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block truncate font-medium">{row.question}</span>
                {row.comment ? (
                  <span className="text-muted-foreground block truncate">{row.comment}</span>
                ) : null}
                <span className="text-muted-foreground block text-xs">
                  <UserRef id={row.user_id} plain />
                  {row.llm_model ? ` · ${row.llm_model}` : ""}
                  {row.prompt_version ? ` · ${row.prompt_version}` : ""}
                </span>
              </span>
              {row.reason ? <Badge variant="secondary">{reasonLabel(row.reason)}</Badge> : null}
              <span className="text-muted-foreground shrink-0 text-xs">
                {new Date(row.created_at).toLocaleString(uiLocale)}
              </span>
            </button>
            <Button
              size="sm"
              variant="ghost"
              className="mt-1 mr-2 shrink-0"
              data-slot="feedback-to-eval"
              disabled={draft.isPending && draft.variables === row.message_id}
              onClick={() =>
                draft.mutate(row.message_id, {
                  onSuccess: () => toast.success(t.evalDrafted()),
                  onError: (e) => toast.error(e.message),
                })
              }
            >
              {t.toEvalCase()}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
