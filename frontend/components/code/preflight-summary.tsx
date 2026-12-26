"use client";

import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { translate } from "@/i18n/runtime";
import type { CodeChangedResource, CodePreflight, CodePublishBlocker } from "@/lib/contracts.gen";
import { t } from "@/lib/draft-text";
import { blockerKinds, impactSummary, visibleChanges } from "@/lib/publish";

const BLOCKER_HEADINGS = {
  empty: () => t.blockerEmpty(),
  conflict: () => t.blockerConflict(),
  error: () => t.blockerError(),
  needs_admin: () => t.blockerNeedsAdmin(),
  row_policy: () => t.blockerRowPolicy(),
} satisfies Record<CodePublishBlocker["kind"], () => string>;


export const kindLabel = (kind: string) =>
  kind === "file" ? t.kindFile() : translate(`common:codeRepo.resourceKind.${kind}`);

const STATUS_LABELS = {
  added: () => t.statusAdded(),
  modified: () => t.statusModified(),
  deleted: () => t.statusDeleted(),
} satisfies Record<CodeChangedResource["status"], () => string>;


export function BlockerList({ blockers }: { blockers: CodePublishBlocker[] | undefined }) {
  return (
    <div className="grid gap-3 text-sm" data-testid="publish-blocked">
      {blockerKinds(blockers).map((kind) => (
        <div key={kind} data-kind={kind}>
          <p className="font-medium">{BLOCKER_HEADINGS[kind]()}</p>
          <ul className="text-muted-foreground mt-1 list-disc space-y-0.5 pl-5 break-all">
            {(blockers ?? [])
              .filter((blocker) => blocker.kind === kind)
              .flatMap((blocker) =>
                kind === "error" || kind === "row_policy"
                  ? [blocker.message]
                  : (blocker.paths ?? []),
              )
              .map((line) => (
                <li key={line}>{line}</li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  );
}






export function PreflightSummary({
  preflight,
  loading,
  failed,
  askAdmin = false,
  onSync,
}: {
  preflight: CodePreflight | undefined;
  loading: boolean;
  failed: boolean;
  askAdmin?: boolean;

  onSync?: () => void;
}) {
  const { shown, hidden } = visibleChanges(preflight?.changes);
  const impact = impactSummary(preflight?.affected);
  const warnings = (preflight?.warnings ?? []).slice(0, 3);
  return (
    <>
      {loading && (
        <p className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t.preflightLoading()}
        </p>
      )}

      {failed && (
        <p className="text-muted-foreground text-sm" role="status">
          {t.preflightFailed()}
        </p>
      )}

      {shown.length > 0 && (
        <ul className="grid gap-1 text-sm" data-testid="preflight-changes">
          {shown.map((item) => (
            <li key={`${item.kind}:${item.code}`} className="flex items-baseline gap-2">
              <span className="text-muted-foreground w-10 shrink-0 text-xs">
                {STATUS_LABELS[item.status]()}
              </span>
              <span className="text-muted-foreground shrink-0 text-xs">{kindLabel(item.kind)}</span>
              <span className="min-w-0 truncate" title={item.name || item.code}>
                {item.name || item.code}
              </span>
            </li>
          ))}
          {hidden > 0 && <li className="text-muted-foreground text-xs">{t.changesMore(hidden)}</li>}
        </ul>
      )}

      {impact && (
        <details className="text-sm" data-testid="preflight-impact">
          <summary className="cursor-pointer">{t.impactLine(impact.total)}</summary>
          <p className="text-muted-foreground mt-1">
            {impact.byKind.map(([kind, count]) => `${kindLabel(kind)} ${count}`).join(" · ")}
          </p>
        </details>
      )}

      {warnings.length > 0 && (
        <div className="text-sm" data-testid="preflight-warnings">
          <p className="font-medium">{t.warningsTitle()}</p>
          <ul className="text-muted-foreground mt-1 list-disc space-y-0.5 pl-5 break-all">
            {warnings.map((issue) => (
              <li key={`${issue.path}:${issue.message}`}>{issue.message}</li>
            ))}
          </ul>
        </div>
      )}

      {(preflight?.blockers?.length ?? 0) > 0 && (
        <>
          <BlockerList blockers={preflight?.blockers} />
          {onSync && blockerKinds(preflight?.blockers).includes("conflict") && (
            <div>
              <Button size="sm" variant="outline" onClick={onSync}>
                {t.syncLatest()}
              </Button>
            </div>
          )}
          {askAdmin && <p className="text-muted-foreground text-sm">{t.askAdminHint()}</p>}
        </>
      )}
    </>
  );
}
