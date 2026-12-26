"use client";

import { BookOpen, ChartNoAxesCombined, FileText, Palette, SquareTerminal } from "lucide-react";
import { useEffect, useRef } from "react";

import { useLocale } from "@/i18n/provider";
import type { MenuEntry } from "@/lib/assistant/presets";
import { t } from "@/lib/assistant/text";
import { cn } from "@/lib/utils";





export function SlashMenu({
  items,
  empty = null,
  active,
  onPick,
}: {
  items: MenuEntry[];

  empty?: "none" | "no-match" | null;
  active: number;
  onPick: (item: MenuEntry) => void;
}) {
  const { locale: uiLocale } = useLocale();
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [active, items.length]);
  if (items.length === 0)
    return (
      <p
        className="bg-popover text-muted-foreground mt-2 rounded-md border px-3 py-2 text-xs shadow-sm"
        data-slot="slash-menu-empty"
      >
        {empty === "no-match"
          ? t.slashNoMatch()
          : t.slashNothing(t.personalSettings(), t.personalSkills())}
      </p>
    );
  return (
    <div
      ref={list}
      role="listbox"
      aria-label={t.slashMenu()}
      className="bg-popover mt-2 max-h-56 overflow-y-auto rounded-md border p-1 shadow-sm"
      data-slot="slash-menu"
    >
      {items.map((item, index) => (
        <div
          key={`${item.kind}:${item.name}`}
          role="option"
          aria-selected={index === active}
          className={cn(
            "flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 text-sm",
            index === active ? "bg-accent text-accent-foreground" : "hover:bg-muted",
          )}
          data-slash-item={item.name}
          data-slash-kind={item.kind}

          onMouseDown={(event) => {
            event.preventDefault();
            onPick(item);
          }}
        >
          {item.kind === "command" ? (
            <SquareTerminal className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
          ) : item.kind === "template" ? (
            <FileText className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
          ) : item.kind === "style" ? (
            <Palette className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
          ) : item.kind === "analysis" ? (
            <ChartNoAxesCombined className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
          ) : (
            <BookOpen className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
          )}
          <span className="min-w-0 flex-1">
            <span className="font-medium">/{item.name}</span>
            {item.args ? (
              <span className="text-muted-foreground font-mono text-xs"> {item.args}</span>
            ) : null}{" "}
            <span className="text-muted-foreground text-xs">
              {item.kind === "command"
                ? t.kindCommand()
                : item.kind === "template"
                  ? t.kindTemplate()
                  : item.kind === "style"
                    ? t.pageStyle()
                    : item.kind === "analysis"
                      ? t.analysisTemplate()
                      : t.kindSkill()}
              {item.scope === "builtin" &&
              item.kind !== "command" &&
              item.kind !== "style" &&
              item.kind !== "analysis"
                ? ` · ${t.scopeBuiltin()}`
                : ""}
            </span>
            <span className="text-muted-foreground line-clamp-1 block text-xs">
              {item.description}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}
