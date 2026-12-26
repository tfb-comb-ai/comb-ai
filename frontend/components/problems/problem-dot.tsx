"use client";

import type { CodeProblem } from "@/lib/contracts.gen";
import { translate } from "@/i18n/runtime";
import { problemHint, text } from "@/lib/problems";


export function ProblemDot({
  problems,
  checkedCommit,
  checkedAt,
}: {
  problems: readonly CodeProblem[];
  checkedCommit: string | null | undefined;
  checkedAt: string;
}) {
  if (problems.length === 0) return null;
  return (
    <span
      role="img"
      data-testid="report-problem-dot"
      aria-label={text.count(problems.length)}
      title={problemHint(problems, checkedCommit, checkedAt)}
      className="bg-destructive inline-block size-2 shrink-0 rounded-full"
    />
  );
}





export function EditingDot({ title }: { title: string }) {
  return (
    <span
      role="img"
      data-testid="report-editing-dot"
      aria-label={translate("host:m_e0b4df0315c7")}
      title={title}
      className="bg-primary inline-block size-2 shrink-0 rounded-full"
    />
  );
}
