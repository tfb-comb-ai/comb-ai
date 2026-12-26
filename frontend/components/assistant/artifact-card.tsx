"use client";

import { FileText } from "lucide-react";

import { useAssistantActions } from "@/components/assistant/assistant-context";
import { CARD, CARD_QUIET } from "@/components/assistant/card-shell";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { artifactFromPart, type ArtifactKind } from "@/lib/assistant/artifacts";
import { ot } from "@/lib/office/text";
import { t } from "@/lib/assistant/text";
import type { UiPart } from "@/lib/assistant/tool-groups";
import { cn } from "@/lib/utils";

export const kindLabel = (kind: ArtifactKind): string =>
  ({
    report: t.kindReport,
    html: t.kindHtml,
    svg: t.kindSvg,
    mermaid: t.kindMermaid,
    office: ot.kindOffice,
  })[kind]();


export function ArtifactCard({ part }: { part: UiPart }) {
  const { locale: uiLocale } = useLocale();
  const { openArtifact } = useAssistantActions();
  const artifact = artifactFromPart(part);
  if (!artifact) {
    if (part.state === "output-error") return null;
    return (
      <div className={cn(CARD, CARD_QUIET, "p-3")} role="status" aria-label={t.writing()}>
        <Skeleton className="h-5 w-1/3" />
      </div>
    );
  }
  return (
    <button
      type="button"
      data-slot="artifact-card"
      className={cn(
        CARD,
        CARD_QUIET,
        "hover:bg-muted/50 flex min-w-0 items-center gap-3 p-3 text-left transition-colors",
      )}
      onClick={() => openArtifact?.(artifact.id)}
    >
      <FileText className="text-muted-foreground size-5 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {artifact.title || kindLabel(artifact.kind)}
        </span>
        <span className="text-muted-foreground block text-xs">

          {kindLabel(artifact.kind)}
        </span>
      </span>
      <Badge variant="secondary">{kindLabel(artifact.kind)}</Badge>
    </button>
  );
}
