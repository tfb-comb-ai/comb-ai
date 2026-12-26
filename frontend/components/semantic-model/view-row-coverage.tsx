"use client";
import { translate } from "@/i18n/runtime";

import { Loader2, ShieldAlert, ShieldCheck, ShieldOff } from "lucide-react";
import { useEffect, type ReactNode } from "react";

import { RefreshCw } from "@/components/icons/animated";
import { memberLabel } from "@/components/semantic-model/model-row-policy";
import type { RowCoverageHandle } from "@/components/semantic-model/use-row-coverage";
import { Button } from "@/components/ui/button";
import type { SemanticModelDraft } from "@/lib/contracts.gen";
import { useLocale } from "@/i18n/provider";
import { t } from "@/lib/model-editor-text";
import { ambiguityLines, coverageLine, type CoverageLine } from "@/lib/row-coverage";
import { cn } from "@/lib/utils";







export function ViewRowCoverage({
  view,
  draft,
  canPreview,
  coverage,
  onOpenSettings,
}: {
  view: string;
  draft: SemanticModelDraft;
  canPreview: boolean;
  coverage: RowCoverageHandle;

  onOpenSettings: () => void;
}) {
  const { locale } = useLocale();
  const { run, busy, error, stale, ready, check } = coverage.of(view);


  useEffect(() => {
    if (canPreview && ready && !run && !error && !busy) void check();

  }, [view, canPreview, ready]);
  if (!canPreview) return null;

  const line = coverageLine(run?.result, view, draft, (member) =>
    member ? memberLabel(draft, member, locale) : member,
  );


  if (run && !line && !error && !busy && !stale) return null;
  const ambiguous = ambiguityLines(run?.result, view, draft);

  return (
    <div
      data-slot="view-row-coverage"
      data-coverage={error ? "error" : (line?.kind ?? "pending")}
      className="flex min-h-9 shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs"
    >
      <Status line={line} error={error} onOpenSettings={onOpenSettings} />
      {ambiguous.length > 0 && !error && (
        <span role="status" className="text-warning flex min-w-0 items-center gap-1.5">
          <ShieldAlert className="size-3.5 shrink-0" />
          <span className="truncate" title={ambiguous.join("\n")}>
            {translate("host:m_66e43da14827", { v0: ambiguous.join("；") })}
          </span>
        </span>
      )}
      {stale && !busy ? (
        <span role="status" className="text-muted-foreground shrink-0">
          {t.coverageStale()}
        </span>
      ) : null}
      <Button
        size="xs"
        variant="ghost"
        className="ml-auto shrink-0"
        disabled={busy || !ready}
        onClick={() => void check()}
      >
        {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
        {busy ? t.coverageChecking() : run || error ? t.coverageRecheck() : t.coverageCheck()}
      </Button>
    </div>
  );
}

function Status({
  line,
  error,
  onOpenSettings,
}: {
  line: CoverageLine | null;
  error: string;
  onOpenSettings: () => void;
}) {
  if (error) return <Row tone="warn" icon={<ShieldAlert />} text={t.coverageError(error)} />;

  if (!line) return <span />;
  switch (line.kind) {
    case "ok":
      return (
        <Row
          tone="good"
          icon={<ShieldCheck />}
          text={t.coverageOk(line.policy ?? "", line.member)}
        />
      );
    case "unreachable":
      return (
        <Row
          tone="warn"
          icon={<ShieldAlert />}
          title={line.detail}
          text={
            line.tables.length
              ? t.coverageUnreachable(line.member, line.tables.join("、"))
              : t.coverageUnreachableNoTable(line.member)
          }
        />
      );
    case "unrestricted":
      return <Row tone="muted" icon={<ShieldOff />} text={t.coverageUnrestricted()} />;
    case "unset":
      return (
        <Row
          tone="warn"
          icon={<ShieldAlert />}
          text={t.coverageUnset()}
          action={
            <Button size="xs" variant="link" className="h-auto p-0" onClick={onOpenSettings}>
              {t.coverageGoSettings()}
            </Button>
          }
        />
      );
    case "nothing":
      return <Row tone="muted" icon={<ShieldOff />} text={t.coverageNothing()} />;
    case "error":
      return <Row tone="warn" icon={<ShieldAlert />} text={t.coverageError(line.message)} />;
  }
}

function Row({
  tone,
  icon,
  text,
  title,
  action,
}: {
  tone: "good" | "warn" | "muted";
  icon?: ReactNode;
  text: string;
  title?: string;
  action?: ReactNode;
}) {
  return (
    <span
      role="status"
      title={title || undefined}
      className={cn(
        "flex min-w-0 items-center gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0",
        tone === "good" && "text-emerald-600 dark:text-emerald-500",
        tone === "warn" && "text-warning",
        tone === "muted" && "text-muted-foreground",
      )}
    >
      {icon}
      <span className="min-w-0 break-words">{text}</span>
      {action}
    </span>
  );
}
