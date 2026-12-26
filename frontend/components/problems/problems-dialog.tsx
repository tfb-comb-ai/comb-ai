"use client";

import { Loader2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { FixDialog } from "@/components/problems/fix-dialog";
import { useSpace } from "@/components/space-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLocale } from "@/i18n/provider";
import { reportId, type CodeResourceKind } from "@/lib/code-change";
import { t as draftText } from "@/lib/draft-text";
import type { CodeAccessProblem, CodeProblem } from "@/lib/contracts.gen";
import { problemLabel } from "@/lib/data-access";
import { formatRelative } from "@/lib/format";
import { canFix } from "@/lib/problem-fix";
import { fixText } from "@/lib/problem-fix-text";
import {
  REPORT_KINDS,
  groupProblems,
  kindLabel,
  problemHref,
  text,
  useProblems,
  type ProblemFilter,
  type ProblemGroup,
} from "@/lib/problems";
import { settingsHref } from "@/lib/settings-route";
import { cn } from "@/lib/utils";


function OpenLink({ spaceId, group }: { spaceId: string; group: ProblemGroup }) {
  const [fileId, setFileId] = useState<string | undefined>();
  useEffect(() => {
    if (!REPORT_KINDS.has(group.kind)) return;
    let alive = true;
    void reportId(spaceId, group.kind as CodeResourceKind, group.code).then((id) => {
      if (alive) setFileId(id);
    });
    return () => {
      alive = false;
    };
  }, [spaceId, group.kind, group.code]);
  return (
    <Link
      className="text-primary shrink-0 text-xs hover:underline"
      href={problemHref(group.kind, group.code, fileId)}
    >
      {text.open()}
    </Link>
  );
}


function AccessProblems({ spaceId, items }: { spaceId: string; items: CodeAccessProblem[] }) {
  const href = (item: CodeAccessProblem) =>
    item.kind === "row_policy"
      ? "/code"
      : settingsHref(
          { scope: "spaces", section: "row-policy", targetSpace: spaceId },
          new URLSearchParams(
            item.kind === "group" ? { tab: "groups" } : { tab: "people", user: item.id },
          ),
        );
  const kind = {
    group: text.accessGroup,
    override: text.accessOverride,
    row_policy: text.accessRowPolicy,
  };
  return (
    <section className="grid gap-1.5" data-testid="problems-access">
      <h3 className="text-sm font-medium">{text.accessTitle()}</h3>
      <p className="text-muted-foreground text-xs">{text.accessIntro()}</p>
      <ul className="grid gap-1">
        {items.map((item) => (
          <li
            key={`${item.kind}:${item.id}:${item.model}:${item.view}`}
            className="flex items-start gap-1.5 rounded-md border p-2 text-xs"
          >
            <Badge variant="outline" className="shrink-0">
              {kind[item.kind]()}
            </Badge>
            <span className="min-w-0 flex-1 break-words">
              <span className="font-medium">{item.kind === "row_policy" ? "" : item.name}</span>{" "}
              <code className="text-muted-foreground">
                {item.model_name || item.model}
                {item.view && ` · ${item.view_title || item.view}`}
              </code>
              <span className="text-destructive block">{problemLabel(item)}</span>
            </span>
            <Link className="text-primary shrink-0 hover:underline" href={href(item)}>
              {text.accessFix()}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}






export function ProblemsDialog({
  onClose,
  canEdit = true,
}: {
  onClose: () => void;
  canEdit?: boolean;
}) {
  useLocale();
  const { current } = useSpace();
  const spaceId = current?.id ?? "";
  const problems = useProblems(spaceId, true);
  const [fixing, setFixing] = useState<CodeProblem | null>(null);
  const [filter, setFilter] = useState<ProblemFilter>("all");
  const groups = groupProblems(problems.data?.problems ?? [], filter);
  const commit = problems.data?.checked_commit;
  const access = filter === "reports" ? [] : (problems.data?.access ?? []);
  const filters: [ProblemFilter, string][] = [
    ["all", text.all()],
    ["reports", text.reports()],
    ["models", text.models()],
  ];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="problems-dialog" className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{text.dialogTitle()}</DialogTitle>
          <DialogDescription>{text.intro()}</DialogDescription>

          {commit && problems.data && (
            <p className="text-muted-foreground text-xs" data-testid="problems-checked">
              {text.checked(commit.slice(0, 7), formatRelative(problems.data.checked_at))}
            </p>
          )}
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5" role="group">
          {filters.map(([value, label]) => (
            <Button
              key={value}
              size="xs"
              variant={filter === value ? "secondary" : "ghost"}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </Button>
          ))}
        </div>
        {problems.isPending ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {text.loading()}
          </p>
        ) : problems.isError ? (
          <p className="text-destructive text-sm" role="alert">
            {text.failed(problems.error instanceof Error ? problems.error.message : "")}
          </p>
        ) : groups.length === 0 && access.length === 0 ? (
          <p className="text-muted-foreground text-sm" role="status" data-testid="problems-empty">
            {problems.data && !commit ? text.neverPublished() : text.empty()}
          </p>
        ) : (
          <div className="grid max-h-[60vh] gap-3 overflow-y-auto">
            {access.length > 0 && <AccessProblems spaceId={spaceId} items={access} />}
            <ul className="grid gap-2" data-testid="problems-list">
              {groups.map((group) => (
                <li key={`${group.kind}:${group.code}`} className="rounded-md border p-2.5 text-sm">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="shrink-0">
                      {kindLabel(group.kind)}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate font-medium" title={group.code}>
                      {group.name}
                    </span>
                    <span className="text-muted-foreground text-xs">{group.problems.length}</span>
                    <OpenLink spaceId={spaceId} group={group} />
                  </div>
                  <ul className="mt-1.5 grid gap-1">
                    {group.problems.map((problem, index) => (
                      <li
                        key={problem.problem_id || `${problem.location}:${index}`}
                        data-pointer={problem.pointer || undefined}
                        className="flex items-start gap-1.5 text-xs"
                      >
                        <TriangleAlert
                          aria-hidden
                          className={cn(
                            "mt-0.5 size-3.5 shrink-0",
                            problem.severity === "warning"
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-destructive",
                          )}
                        />
                        <span className="text-muted-foreground shrink-0">{problem.location}</span>
                        <span className="min-w-0 flex-1 break-words">
                          {problem.message}
                          {problem.suggestion && (
                            <span
                              className="text-muted-foreground block"
                              data-testid="problem-suggestion"
                            >
                              {fixText.maybe(problem.suggestion_label || problem.suggestion)}
                            </span>
                          )}
                        </span>
                        {canEdit && canFix(problem) && (
                          <Button
                            size="xs"
                            variant="outline"
                            className="shrink-0"
                            data-testid="problem-fix"
                            onClick={() => setFixing(problem)}
                          >
                            {fixText.fix()}
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        )}
        <DialogFooter>
          <Button onClick={onClose}>{draftText.closeDialog()}</Button>
        </DialogFooter>
        {fixing && (
          <FixDialog
            spaceId={spaceId}
            problem={fixing}
            problems={problems.data?.problems ?? []}
            onClose={() => setFixing(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
