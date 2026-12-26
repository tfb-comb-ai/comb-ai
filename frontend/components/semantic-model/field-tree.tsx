"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Table2 } from "lucide-react";

import { Reveal } from "@/components/motion";
import { KIND_LABEL, KindIcon } from "@/components/semantic-model/view-kinds";
import { membersOf, MemberPreview, type Member } from "@/components/semantic-model/view-editor";
import { Button } from "@/components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import type { SemanticModelDraft } from "@/lib/contracts.gen";
import { t } from "@/lib/model-editor-text";
import { cubes } from "@/lib/semantic-model";
import { synonymHit } from "@/lib/member-synonyms";
import { cubeLabel, displayName, groupByKind } from "@/lib/view-columns";
import { cn } from "@/lib/utils";







export function FieldTree({
  draft,
  active,
  onPick,
  onOpen,
}: {
  draft: SemanticModelDraft;

  active: string | null;
  onPick: (cube: string, section: "dimensions" | "measures", member: string) => void;
  onOpen: (cube: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const all = cubes(draft);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    root.current
      ?.querySelector(`[data-field-table="${CSS.escape(active)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const q = query.trim().toLowerCase();
  const matches = (m: Member) =>
    !q ||
    [m.name, m.title, m.description, m.sql].some((v) => v.toLowerCase().includes(q)) ||
    (!!m.source && synonymHit(m.source, q));

  const isOpen = (name: string) => !!q || (expanded[name] ?? (name === active || all.length === 1));
  const anyCollapsed = all.some((c) => !isOpen(String(c.name)));

  return (
    <div ref={root} className="flex flex-col gap-2" data-slot="field-tree">
      <div className="flex items-center gap-1">
        <Input
          size="sm"
          className="h-7 text-xs"
          aria-label={t.searchFields()}
          placeholder={t.searchFields()}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button
          variant="ghost"
          size="xs"
          className="shrink-0 text-xs"
          disabled={!!q || !all.length}
          onClick={() =>
            setExpanded(Object.fromEntries(all.map((c) => [String(c.name), anyCollapsed])))
          }
        >
          {anyCollapsed ? t.expandAll() : t.collapseAll()}
        </Button>
      </div>
      {!all.length && <p className="text-muted-foreground text-xs">{t.fieldTreeEmpty()}</p>}
      <div role="tree" aria-label={t.fieldTree()} className="flex flex-col">
        {all.map((cube) => {
          const name = String(cube.name);
          const list = membersOf(cube).filter(matches);
          if (q && !list.length) return null;
          const open = isOpen(name);
          const label = cubeLabel({
            name,
            title: typeof cube.title === "string" ? cube.title : undefined,
          });
          return (
            <div key={name} role="treeitem" aria-expanded={open} data-field-table={name}>
              <div
                className={cn(
                  "group/table hover:bg-muted/60 flex h-7 min-w-0 items-center gap-1 rounded-sm pr-1 text-xs",
                  name === active && "bg-muted",
                )}
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-1 text-left disabled:cursor-default"
                  aria-label={open ? t.collapseTable(name) : t.expandTable(name)}
                  title={label !== name ? `${label}（${name}）` : name}
                  disabled={!!q}
                  onClick={() => setExpanded({ ...expanded, [name]: !open })}
                  onDoubleClick={() => onOpen(name)}
                >
                  <ChevronRight
                    className={cn(
                      "text-muted-foreground size-3.5 shrink-0 transition-transform",
                      open && "rotate-90",
                    )}
                  />
                  <Table2 className="text-muted-foreground size-3.5 shrink-0" />
                  <span className="truncate font-medium">{label}</span>
                </button>
                <span className="text-muted-foreground figure shrink-0 text-[10px]">
                  {list.length}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  className="h-5 shrink-0 px-1.5 text-[11px] opacity-0 group-hover/table:opacity-100 focus-visible:opacity-100"
                  onClick={() => onOpen(name)}
                >
                  {t.openTable()}
                </Button>
              </div>
              <Reveal open={open} className="flex flex-col">
                {groupByKind(list).map((g) => (
                  <div key={g.kind} className="flex flex-col" data-kind-group={g.kind}>
                    <p className="text-muted-foreground pt-0.5 pl-5 text-[10px] leading-5">
                      {KIND_LABEL[g.kind]} · {g.items.length}
                    </p>
                    {g.items.map((m) => (
                      <HoverCard key={m.name} openDelay={300} closeDelay={80}>
                        <HoverCardTrigger asChild>
                          <button
                            type="button"
                            data-field={`${name}.${m.name}`}
                            data-kind={m.kind}
                            disabled={m.kind === "segment"}
                            onClick={() =>
                              m.kind !== "segment" &&
                              onPick(name, m.kind === "measure" ? "measures" : "dimensions", m.name)
                            }
                            className={cn(
                              "hover:bg-muted flex h-6 w-full min-w-0 items-center gap-1.5 rounded-sm pr-2 pl-[22px] text-left text-xs transition-colors",
                              m.source?.public === false && "text-muted-foreground",
                            )}
                          >
                            <KindIcon
                              kind={m.kind}
                              type={typeof m.source?.type === "string" ? m.source.type : undefined}
                              className="size-3"
                            />
                            <span className="truncate">{displayName(m)}</span>
                            {m.title && (
                              <span className="text-muted-foreground figure truncate text-[11px]">
                                {m.name}
                              </span>
                            )}
                          </button>
                        </HoverCardTrigger>
                        <HoverCardContent
                          side="left"
                          align="start"
                          className="pointer-events-none w-80"
                        >
                          <MemberPreview member={m} />
                        </HoverCardContent>
                      </HoverCard>
                    ))}
                  </div>
                ))}
                {!list.length && (
                  <p className="text-muted-foreground py-0.5 pl-[22px] text-[11px]">
                    {t.noFields()}
                  </p>
                )}
              </Reveal>
            </div>
          );
        })}
      </div>
    </div>
  );
}
