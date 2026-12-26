"use client";



import { Pin, PinOff, Sparkles, Star } from "lucide-react";
import type { ReactNode } from "react";

import { AssistantDockButton } from "@/components/assistant/assistant-dock";
import { CommandPalette } from "@/components/command-palette";
import { ReportKindIcon, reportKindTone } from "@/components/explorers/report-kind";
import { DownloadCenterButton } from "@/components/download-center-button";
import { InboxButton } from "@/components/inbox-button";
import { JobQueueButton } from "@/components/job-queue-button";
import { PageTabs } from "@/components/page-tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { UserRef } from "@/components/user-ref";
import type { LibraryItem } from "@/lib/contracts.gen";
import { formatRelative } from "@/lib/format";
import { crumb, useMark, type PortalHit, type PortalNode } from "@/lib/portal";
import { pt } from "@/lib/portal-text";
import { cn } from "@/lib/utils";

export function CenterShell({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section
      aria-label={label}
      className="bg-background flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <header
        data-slot="workspace-toolbar"
        className="flex h-10 shrink-0 items-center gap-2 border-b px-2"
      >
        <SidebarTrigger className="size-8" />
        <PageTabs />
        <div className="flex shrink-0 items-center gap-1">

          <CommandPalette />
          <AssistantDockButton />
          <JobQueueButton />
          <DownloadCenterButton />
          <InboxButton />
        </div>
      </header>
      {children}
    </section>
  );
}

const kindOf = (node: PortalNode) => (node.report?.kind || "dataapp") as LibraryItem["kind"];

export function KindTile({ node, className }: { node: PortalNode; className?: string }) {
  return (
    <span
      className={cn(
        "bg-muted inline-flex size-8 shrink-0 items-center justify-center rounded-md",
        reportKindTone(kindOf(node)),
        className,
      )}
    >
      <ReportKindIcon item={{ kind: kindOf(node) } as LibraryItem} className="size-4" />
    </span>
  );
}

export function StarButton({ node, pin = false }: { node: PortalNode; pin?: boolean }) {
  const mark = useMark();
  const on = pin ? node.pinned : node.favorite;
  const Icon = pin ? (on ? PinOff : Pin) : Star;
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="size-7"
      aria-pressed={on}
      aria-label={pin ? (on ? pt.unpin() : pt.pin()) : on ? pt.unfavorite() : pt.favorite()}
      title={pin ? (on ? pt.unpin() : pt.pin()) : on ? pt.unfavorite() : pt.favorite()}
      disabled={mark.isPending}
      onClick={(event) => {
        event.stopPropagation();
        mark.mutate({ id: node.id, ...(pin ? { pinned: !on } : { favorite: !on }) });
      }}
    >
      <Icon className={cn("size-4", on && !pin && "fill-amber-500 text-amber-500")} />
    </Button>
  );
}


function seeded(id: string, count: number): number[] {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return Array.from({ length: count }, () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    return (h % 1000) / 1000;
  });
}



export function KindPreview({ node }: { node: PortalNode }) {
  const kind = kindOf(node);
  const r = seeded(node.id, 12);
  const line = r
    .slice(0, 8)
    .map((v, i) => `${i === 0 ? "M" : "L"}${14 + i * 30},${78 - v * 40 - i * 3}`)
    .join(" ");
  return (
    <svg
      viewBox="0 0 240 96"
      preserveAspectRatio="none"
      aria-hidden
      data-slot="portal-preview"
      className={cn("bg-muted/60 block h-24 w-full", reportKindTone(kindOf(node)))}
    >
      {kind === "chart" ? (
        r
          .slice(0, 7)
          .map((v, i) => (
            <rect
              key={i}
              x={18 + i * 30}
              y={84 - (20 + v * 54)}
              width={18}
              height={20 + v * 54}
              rx={2}
              fill="currentColor"
              opacity={0.25 + (i / 7) * 0.45}
            />
          ))
      ) : kind === "dashboard" ? (
        <>
          {[0, 1, 2].map((i) => (
            <rect
              key={i}
              x={14 + i * 74}
              y={12}
              width={64}
              height={22}
              rx={3}
              fill="currentColor"
              opacity={0.18}
            />
          ))}
          <path d={line} fill="none" stroke="currentColor" strokeWidth={2.5} opacity={0.7} />
        </>
      ) : kind === "perspective" ? (
        [0, 1, 2, 3, 4].map((row) => (
          <g key={row} opacity={row === 0 ? 0.45 : 0.2}>
            {[0, 1, 2, 3].map((col) => (
              <rect
                key={col}
                x={14 + col * 54}
                y={10 + row * 16}
                width={col === 0 ? 50 : 20 + r[row + col] * 28}
                height={8}
                rx={2}
                fill="currentColor"
              />
            ))}
          </g>
        ))
      ) : kind === "graphic" ? (
        r.map((v, i) => (
          <circle
            key={i}
            cx={20 + i * 18}
            cy={80 - v * 60}
            r={3 + v * 4}
            fill="currentColor"
            opacity={0.35}
          />
        ))
      ) : (

        <>
          <rect x={14} y={12} width={110} height={8} rx={3} fill="currentColor" opacity={0.3} />
          <rect x={14} y={26} width={70} height={6} rx={3} fill="currentColor" opacity={0.18} />
          <path
            d={line.split(" ").slice(0, 5).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth={2.5}
            opacity={0.6}
          />
          <circle
            cx={196}
            cy={56}
            r={22}
            fill="none"
            stroke="currentColor"
            strokeWidth={9}
            opacity={0.18}
          />
          <circle
            cx={196}
            cy={56}
            r={22}
            fill="none"
            stroke="currentColor"
            strokeWidth={9}
            opacity={0.6}
            strokeDasharray={`${40 + r[9] * 80} 200`}
            transform="rotate(-90 196 56)"
          />
        </>
      )}
    </svg>
  );
}


export function OwnerAvatar({ name }: { name: string }) {
  const hue = Math.round(seeded(name || "?", 1)[0] * 360);
  return (
    <span
      aria-hidden
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-medium text-white"
      style={{ background: `oklch(0.6 0.09 ${hue})` }}
    >
      {(name || "?").slice(0, 1).toUpperCase()}
    </span>
  );
}


export function OriginBadge({ node }: { node: PortalNode }) {
  return node.ref?.origin === "assistant" ? (
    <Badge
      variant="secondary"
      className="shrink-0 gap-1 px-1.5 py-0 text-[10px] font-normal"
      data-slot="portal-from-ai"
    >
      <Sparkles className="size-3" />
      {pt.fromAi()}
    </Badge>
  ) : null;
}


export function ItemCard({
  hit,
  onOpen,
}: {
  hit: Pick<PortalHit, "node" | "space_name" | "path">;
  onOpen: (id: string) => void;
}) {
  const { node } = hit;
  const owner = node.report?.owner_name ?? "";
  return (
    <div
      role="link"
      tabIndex={0}
      data-portal-item={node.id}
      onClick={() => onOpen(node.id)}
      onKeyDown={(event) => event.key === "Enter" && onOpen(node.id)}
      className="bg-card hover:border-primary/40 focus-visible:ring-ring group flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-lg border text-left transition-colors outline-none hover:shadow-sm focus-visible:ring-2"
    >
      <div className="relative border-b">
        <KindPreview node={node} />
        <div className="bg-background/80 absolute top-1.5 right-1.5 rounded-md backdrop-blur-sm">
          <StarButton node={node} />
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <KindTile node={node} className="size-5 rounded [&_svg]:size-3" />
          <span className="min-w-0 truncate text-sm font-medium">{node.title}</span>
          <OriginBadge node={node} />
        </div>
        <p className="text-muted-foreground line-clamp-2 min-h-8 text-xs">
          {node.note || crumb(hit.space_name, hit.path)}
        </p>
        <div className="text-muted-foreground mt-auto flex items-center gap-1.5 text-xs">
          <OwnerAvatar name={owner} />
          <span className="min-w-0 flex-1 truncate">
            <UserRef id={node.report?.owner_id} name={owner} plain />
          </span>
          <span className="shrink-0">
            {node.report?.updated_at ? pt.updated(formatRelative(node.report.updated_at)) : ""}
          </span>
        </div>
      </div>
    </div>
  );
}

export function ItemRow({
  hit,
  onOpen,
  extra,
}: {
  hit: Pick<PortalHit, "node" | "space_name" | "path">;
  onOpen: (id: string) => void;
  extra?: ReactNode;
}) {
  const { node } = hit;
  return (
    <div
      role="link"
      tabIndex={0}
      data-portal-item={node.id}
      onClick={() => onOpen(node.id)}
      onKeyDown={(event) => event.key === "Enter" && onOpen(node.id)}
      className="hover:bg-accent/50 focus-visible:ring-ring flex min-w-0 cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm outline-none last:border-b-0 focus-visible:ring-2"
    >
      <KindTile node={node} className="size-7" />
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="min-w-0 truncate font-medium">{node.title}</span>
        <OriginBadge node={node} />
      </span>
      <span className="text-muted-foreground hidden min-w-0 flex-1 truncate text-xs sm:block">
        {crumb(hit.space_name, hit.path)}
      </span>
      <span className="text-muted-foreground hidden w-28 items-center gap-1.5 text-xs md:flex">
        <OwnerAvatar name={node.report?.owner_name ?? ""} />
        <span className="truncate">
          <UserRef id={node.report?.owner_id} name={node.report?.owner_name} plain />
        </span>
      </span>
      {extra}
      <StarButton node={node} />
    </div>
  );
}
