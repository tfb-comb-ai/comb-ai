"use client";

/* SHUZI-PATCH






 */
import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router";

import { FixDialog } from "@/components/problems/fix-dialog";
import { useSpace } from "@/components/space-provider";
import { Button } from "@/components/ui/button";
import { reportId, useCodeRepo, type CodeResourceKind } from "@/lib/code-change";
import type { CodeProblem } from "@/lib/contracts.gen";
import { canFix } from "@/lib/problem-fix";
import { fixText } from "@/lib/problem-fix-text";
import { useProblems } from "@/lib/problems";


export function missingFieldOf(error: unknown): string | null {
  const inner = (error as { error?: { name?: unknown; data?: { fieldId?: unknown } } } | null)
    ?.error;
  if (inner?.name !== "FieldNotFoundError") return null;
  return typeof inner.data?.fieldId === "string" ? inner.data.fieldId : null;
}


function useTileProblem(
  spaceId: string,
  fieldId: string | null,
  savedChartUuid: string | null | undefined,
  dashboardUuid: string | null | undefined,
) {
  const problems = useProblems(spaceId, !!fieldId);
  const list = problems.data?.problems ?? [];
  const [found, setFound] = useState<CodeProblem | null>(null);
  useEffect(() => {
    let alive = true;
    const inline = !!savedChartUuid?.startsWith("~");
    const wanted = inline ? dashboardUuid : savedChartUuid;
    const candidates = list.filter(
      (p) => p.field === fieldId && canFix(p) && p.kind === (inline ? "dashboard" : "chart"),
    );
    void (async () => {
      for (const p of candidates) {
        if ((await reportId(spaceId, p.kind as CodeResourceKind, p.code)) === wanted) {
          if (alive) setFound(p);
          return;
        }
      }
      if (alive) setFound(null);
    })();
    return () => {
      alive = false;
    };
  }, [list, spaceId, fieldId, savedChartUuid, dashboardUuid]);
  return { found, all: list };
}

export function MissingFieldNotice({
  error,
  savedChartUuid,
  dashboardUuid,
  fallback,
}: {
  error: unknown;
  savedChartUuid?: string | null;
  dashboardUuid?: string | null;
  fallback: ReactNode;
}) {
  const fieldId = missingFieldOf(error);
  const spaceId = useSpace().current?.id ?? "";
  const { canEdit } = useCodeRepo();
  const { found, all } = useTileProblem(spaceId, fieldId, savedChartUuid, dashboardUuid);
  const [open, setOpen] = useState(false);
  if (!fieldId) return <>{fallback}</>;
  return (
    <span className="inline-flex flex-col items-center gap-1" data-testid="tile-missing-field">
      <span>{fixText.missing(fieldId)}</span>
      {found?.suggestion && (
        <span className="text-xs opacity-80">
          {fixText.maybe(found.suggestion_label || found.suggestion)}
        </span>
      )}
      {found && canEdit && (
        <Button size="xs" variant="outline" onClick={() => setOpen(true)} data-testid="tile-fix">
          {fixText.fix()}
        </Button>
      )}
      {open && found && (
        <FixDialog
          spaceId={spaceId}
          problem={found}
          problems={all}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  );
}

/* SHUZI-PATCH


 */
export function MissingFieldFix({ fieldId }: { fieldId: string }) {
  const { savedQueryUuid } = useParams<{ savedQueryUuid?: string }>();
  const spaceId = useSpace().current?.id ?? "";
  const { canEdit } = useCodeRepo();
  const { found, all } = useTileProblem(
    spaceId,
    savedQueryUuid ? fieldId : null,
    savedQueryUuid,
    null,
  );
  const [open, setOpen] = useState(false);
  if (!found || !canEdit) return null;
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        title={
          found.suggestion ? fixText.maybe(found.suggestion_label || found.suggestion) : undefined
        }
        onClick={() => setOpen(true)}
        data-testid="tree-fix"
      >
        {fixText.fix()}
      </Button>
      {open && (
        <FixDialog
          spaceId={spaceId}
          problem={found}
          problems={all}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
