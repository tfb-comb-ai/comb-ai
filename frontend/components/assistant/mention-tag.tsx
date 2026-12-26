"use client";

import {
  AlertCircle,
  AppWindow,
  ChartColumn,
  Component,
  Database,
  Eye,
  File,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType,
  LayoutDashboard,
  LayoutTemplate,
  Loader2,
  MousePointerClick,
  Network,
  Palette,
  Presentation,
  Shapes,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";

import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import type { Mention, MentionKind } from "@/lib/assistant/mentions";
import { t } from "@/lib/assistant/text";
import { formatBytes } from "@/lib/download-center";
import { ait } from "@/lib/office/ai/text";
import { gt } from "@/lib/page-gallery/text";
import { st } from "@/lib/studio/text";
import { fv } from "@/lib/file-view-text";
import { cn } from "@/lib/utils";


export type MentionInfo = {

  description?: string;

  swatches?: string[];

  size?: number;
  busy?: string;
  error?: string;

  unreadable?: boolean;
};

export type MentionEnv = {
  info?: (mention: Mention) => MentionInfo | undefined;

  open?: (mention: Mention) => void;
};

export const MentionEnvContext = createContext<MentionEnv>({});


const FILE_TYPES: [RegExp, LucideIcon, string][] = [
  [/\.(xlsx|xlsm|xls|csv|tsv)$/i, FileSpreadsheet, "emerald"],
  [/\.(pptx?|key)$/i, Presentation, "orange"],
  [/\.(md|markdown|json|ya?ml|html?|sql|py|js|ts)$/i, FileCode, "slate"],
  [/\.pdf$/i, FileType, "red"],
  [/\.(png|jpe?g|gif|webp|bmp|svg)$/i, FileImage, "sky"],
  [/\.(docx?|txt|rtf)$/i, FileText, "slate"],
];
const fileType = (label: string) => FILE_TYPES.find(([re]) => re.test(label));

const ICONS: Record<MentionKind, LucideIcon> = {
  semantic_model: Network,
  view: Eye,
  dataset: Database,
  chart: ChartColumn,
  dashboard: LayoutDashboard,
  dataapp: AppWindow,
  artifact: Shapes,
  element: MousePointerClick,
  office: FileSpreadsheet,
  snippet: FileCode,
  component: Component,
  style: Palette,
  analysis: LayoutTemplate,
  template: LayoutTemplate,
  skill: Sparkles,
  file: File,
};

export const mentionIcon = (m: Pick<Mention, "kind" | "label">): LucideIcon =>
  m.kind === "file" ? (fileType(m.label)?.[1] ?? File) : ICONS[m.kind];


const TONE: Record<MentionKind, string> = {
  semantic_model: "sky",
  view: "sky",
  dataset: "sky",
  chart: "violet",
  dashboard: "violet",
  dataapp: "violet",
  artifact: "violet",
  element: "orange",
  office: "emerald",
  snippet: "slate",
  component: "amber",
  style: "pink",
  analysis: "amber",
  template: "amber",
  skill: "emerald",
  file: "slate",
};
const TONES: Record<string, string> = {
  sky: "border-sky-500/25 bg-sky-500/10 text-sky-800 dark:text-sky-200",
  violet: "border-violet-500/25 bg-violet-500/10 text-violet-800 dark:text-violet-200",
  orange: "border-orange-500/25 bg-orange-500/10 text-orange-800 dark:text-orange-200",
  amber: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200",
  pink: "border-pink-500/25 bg-pink-500/10 text-pink-800 dark:text-pink-200",
  emerald: "border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
  red: "border-red-500/25 bg-red-500/10 text-red-800 dark:text-red-200",
  slate: "border-border bg-muted text-foreground",
};

export function mentionKindLabel(kind: MentionKind): string {
  switch (kind) {
    case "semantic_model":
      return st.semanticModels();
    case "view":
      return t.contextView();
    case "dataset":
      return st.datasets();
    case "chart":
      return t.chart();
    case "dashboard":
      return t.contextDashboard();
    case "dataapp":
      return t.contextDataApp();
    case "artifact":
      return t.artifacts();
    case "element":
      return t.mentionElement();
    case "office":
      return ait.officeSelection();
    case "snippet":
      return fv.codeSnippet();
    case "component":
      return gt.kindComponent();
    case "style":
      return t.pageStyle();
    case "analysis":
      return t.analysisTemplate();
    case "template":
      return gt.myTemplate();
    case "skill":
      return t.kindSkill();
    case "file":
      return st.files();
  }
}





export function MentionTag({
  mention,
  onRemove,
  className,
}: {
  mention: Mention;
  onRemove?: () => void;
  className?: string;
}) {


  const env = useContext(MentionEnvContext);
  const info = env.info?.(mention);
  const Icon = info?.error ? AlertCircle : mentionIcon(mention);
  const open = env.open;
  const chip = (
    <span
      className={cn(
        "group/mention relative mx-px inline-flex h-[1.45em] max-w-56 items-center gap-1 rounded-md border px-1.5 align-[-0.3em] text-[0.92em] leading-none font-medium whitespace-nowrap select-none",
        TONES[
          (mention.kind === "file" ? fileType(mention.label)?.[2] : undefined) ?? TONE[mention.kind]
        ],
        info?.error && "border-destructive/50 bg-destructive/10 text-destructive",
        open && "cursor-pointer",
        className,
      )}
      data-slot="mention-tag"
      data-mention-kind={mention.kind}
      data-mention-id={mention.id}
      data-status={info?.error ? "failed" : info?.busy ? "busy" : "ready"}
      contentEditable={false}
      onClick={open ? () => open(mention) : undefined}
    >
      {info?.busy ? (
        <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden />
      ) : (
        <Icon className="size-3 shrink-0 opacity-80" aria-hidden />
      )}
      {mention.kind === "style" && info?.swatches?.length ? (
        <span className="flex shrink-0 -space-x-0.5" aria-hidden>
          {info.swatches.slice(0, 3).map((color, index) => (
            <span
              key={index}
              className="ring-background size-2 rounded-full ring-1"
              style={{ background: color }}
            />
          ))}
        </span>
      ) : null}
      <span className="min-w-0 truncate">{mention.label}</span>
      {info?.unreadable ? (
        <AlertCircle
          className="size-3 shrink-0 text-amber-600 dark:text-amber-400"
          data-slot="attachment-unreadable"
          aria-label={t.attachmentUnreadable()}
        />
      ) : null}
      {onRemove ? (
        <button
          type="button"
          tabIndex={-1}
          className="hover:bg-foreground/10 -mr-1 hidden shrink-0 rounded-sm p-px group-hover/mention:inline-flex"
          aria-label={t.removeMention(mention.label)}
          title={t.removeMention(mention.label)}
          data-slot="mention-remove"

          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onRemove();
          }}
        >
          <X className="size-3" />
        </button>
      ) : null}
    </span>
  );
  return (
    <HoverCard openDelay={350} closeDelay={80}>
      <HoverCardTrigger asChild>{chip}</HoverCardTrigger>
      <HoverCardContent
        className="w-72 space-y-1.5 text-xs"
        side="top"
        align="start"
        data-slot="mention-card"
      >
        <MentionCard mention={mention} info={info} />
      </HoverCardContent>
    </HoverCard>
  );
}

function MentionCard({ mention, info }: { mention: Mention; info?: MentionInfo }): ReactNode {
  const Icon = mentionIcon(mention);
  return (
    <>
      <div className="text-muted-foreground flex items-center gap-1.5">
        <Icon className="size-3.5" aria-hidden />
        <span>{mentionKindLabel(mention.kind)}</span>
        {mention.kind === "component" ? (
          <span className="ml-auto font-mono">{mention.id}</span>
        ) : null}
      </div>
      <div className="text-foreground text-sm font-medium break-all">{mention.label}</div>
      {info?.swatches?.length ? (
        <div className="flex gap-1">
          {info.swatches.map((color, index) => (
            <span
              key={index}
              className="h-3 flex-1 rounded-sm border"
              style={{ background: color }}
            />
          ))}
        </div>
      ) : null}
      {info?.unreadable ? (
        <p className="text-amber-700 dark:text-amber-400" data-slot="mention-unreadable">
          {t.attachmentUnreadable()}：{t.attachmentUnreadableHint()}
        </p>
      ) : null}
      {info?.description ? (
        <p className="text-muted-foreground line-clamp-4">{info.description}</p>
      ) : null}
      {mention.kind === "file" && (info?.size !== undefined || info?.busy || info?.error) ? (
        <p className={cn("text-muted-foreground", info?.error && "text-destructive")}>
          {[
            info?.size !== undefined ? formatBytes(info.size) : null,
            info?.busy ?? null,
            info?.error ? t.mentionUploadFailed(info.error) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
    </>
  );
}
