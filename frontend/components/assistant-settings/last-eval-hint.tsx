"use client";

import { useLocale } from "@/i18n/provider";
import { useEvalRuns } from "@/lib/assistant/admin-hooks";
import { lastFinishedRun } from "@/lib/assistant/evals";
import { t } from "@/lib/assistant/text";
import { useFeature } from "@/lib/license";





export function LastEvalHint() {
  return useFeature("assistant_admin") ? <LastEval /> : null;
}

function LastEval() {
  const { locale: uiLocale } = useLocale();
  const last = lastFinishedRun(useEvalRuns().data);
  if (!last) return null;
  return (
    <p className="text-muted-foreground text-sm" data-slot="last-eval-hint">
      {t.lastEval(
        last.prompt_version ?? "—",
        last.passed,
        last.total,
        new Date(last.finished_at ?? last.started_at).toLocaleString(uiLocale),
      )}
    </p>
  );
}
