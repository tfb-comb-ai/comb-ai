"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  FileChartColumn,
  Image as ImageIcon,
  PanelsTopLeft,
  Workflow,
} from "lucide-react";
import { useState } from "react";

import { HelpTip } from "@/components/help-tip";
import { kindLabel } from "@/components/assistant/artifact-card";
import { Badge } from "@/components/ui/badge";
import { useLocale } from "@/i18n/provider";
import type { MyArtifact } from "@/lib/assistant.gen";
import { listMyArtifacts, matchArtifact, savedIsBehind } from "@/lib/assistant/save-page";
import { sp } from "@/lib/assistant/save-page-text";
import { cn } from "@/lib/utils";

const ICONS = {
  html: PanelsTopLeft,
  report: FileChartColumn,
  svg: ImageIcon,
  mermaid: Workflow,
} as const;


export function useMyArtifacts(spaceId: string | null | undefined) {
  return useQuery({
    queryKey: ["assistant", "my-artifacts", spaceId ?? null],
    queryFn: ({ signal }) => listMyArtifacts(spaceId, signal),
  });
}






export function MyArtifactsSection({
  spaceId,
  query,
  activeKey,
  onOpen,
}: {
  spaceId: string | null | undefined;
  query: string;
  activeKey?: string;
  onOpen: (item: MyArtifact) => void;
}) {
  const { locale } = useLocale();
  const list = useMyArtifacts(spaceId);
  const [open, setOpen] = useState(true);
  const items = (list.data ?? []).filter((item) => matchArtifact(item, query));
  if (list.isPending) return null;

  if (query.trim() && items.length === 0) return null;
  return (
    <section className="mb-2" data-group="my-artifacts">
      <div className="flex items-center gap-1 pr-2">
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground flex min-w-0 flex-1 items-center gap-1 px-2 py-1.5 text-xs font-medium"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? (
            <ChevronDown className="size-3.5 shrink-0" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{sp.myArtifacts()}</span>
          {items.length ? (
            <span className="text-foreground/60 shrink-0 tabular-nums">· {items.length}</span>
          ) : null}
        </button>
        <HelpTip side="right">{sp.myArtifactsHelp()}</HelpTip>
      </div>
      {open ? (
        items.length === 0 ? (
          <p className="text-muted-foreground px-2 py-1 pl-6 text-xs">{sp.myArtifactsEmpty()}</p>
        ) : (
          <ul>
            {items.map((item) => {
              const Icon = ICONS[item.kind] ?? PanelsTopLeft;
              const key = `artifact:${item.id}`;
              const updated = new Date(item.updated_at).toLocaleString(locale, {
                dateStyle: "short",
                timeStyle: "short",
              });
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className={cn(
                      "hover:bg-muted flex w-full items-start gap-1.5 rounded-md px-2 py-1.5 text-left text-sm",
                      activeKey === key && "bg-accent text-accent-foreground",
                    )}
                    style={{ paddingLeft: 28 }}
                    title={`${item.title}\n${kindLabel(item.kind)} · ${updated}`}
                    data-asset={key}
                    data-session={item.session_id}
                    onClick={() => onOpen(item)}
                  >
                    <Icon className="mt-0.5 size-4 shrink-0 text-violet-600 dark:text-violet-400" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate">{item.title || kindLabel(item.kind)}</span>
                        {item.saved_to ? (
                          <Badge
                            variant="outline"
                            className={cn(
                              "h-4 shrink-0 px-1 text-[10px] font-normal",
                              savedIsBehind(item) && "border-amber-500/60",
                            )}
                            title={
                              savedIsBehind(item)
                                ? sp.savedBehind(item.saved_to.version)
                                : sp.savedAs(item.saved_to.name)
                            }
                            data-slot="artifact-saved"
                          >
                            {sp.savedBadge()}
                          </Badge>
                        ) : null}
                      </span>
                      <span className="text-muted-foreground block truncate text-[11px]">
                        {sp.artifactMeta(
                          item.session_title || sp.untitledChat(),
                          item.latest_version,
                        )}
                        {" · "}
                        {updated}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : null}
    </section>
  );
}
