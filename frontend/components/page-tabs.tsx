"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { ExternalLink, X, Link2, Database, Layers, List, Network } from "lucide-react";
import { RefreshCw } from "@/components/icons/animated";
import { motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { MarqueeText } from "@/components/marquee-text";
import { usePageTabs } from "@/components/page-tabs-provider";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { findNav } from "@/lib/nav";
import { reportKindIcon, reportKindTone } from "@/components/explorers/report-kind";
import { HOME_PATH, tabIdentity, displayTabLabel, type PageTab } from "@/lib/page-tabs";
import { cn } from "@/lib/utils";
import { usePageOpening } from "@/components/page-opening-provider";
import { useSpace } from "@/components/space-provider";
import { withPageSpace } from "@/lib/page-opening";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";


const fileIcons = {
  folder: reportKindIcon("folder"),
  graphic: reportKindIcon("graphic"),
  perspective: reportKindIcon("perspective"),
  chart: reportKindIcon("chart"),
  dashboard: reportKindIcon("dashboard"),
  dataapp: reportKindIcon("dataapp"),
  reference: Link2,
};

const iconTone = (tab: PageTab) =>
  tab.icon && tab.icon !== "folder" && tab.icon !== "reference" ? reportKindTone(tab.icon) : "";
const detailIcons: Record<string, typeof Database> = {
  "/admin/datasets/edit": Database,
  "/admin/collections/edit": Layers,
  "/models/edit": Network,
};
export const iconForTab = (tab: PageTab) =>
  (tab.icon && fileIcons[tab.icon]) ||
  detailIcons[tab.path.split("?")[0]] ||
  findNav(tab.path.split("?")[0])?.item.icon;






export function PageTabs({ className }: { className?: string }) {
  const { locale: uiLocale } = useLocale();
  const { mode } = usePageOpening();
  const { current } = useSpace();

  const {
    tabs,
    activePath,
    close,
    closeAll,
    closeOthers,
    closeToTheLeft,
    closeToTheRight,
    reorder,
    refresh,
  } = usePageTabs();
  const listRef = useRef<HTMLDivElement>(null);
  const reduceMotion = usePrefersReducedMotion();
  const [dragging, setDragging] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const filteredTabs = tabs.filter((tab) =>
    `${displayTabLabel(tab)} ${tab.path}`
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );










  useEffect(() => {
    const list = listRef.current;
    const activeTab = list?.querySelector('[data-active="true"]');
    activeTab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activePath, tabs]);

  if (mode === "browser_tabs") return <PageBreadcrumbs className={className} />;

  return (
    <div className={cn("flex h-full min-w-0 flex-1 items-end gap-1", className)}>
      <Popover
        open={pickerOpen}
        onOpenChange={(open) => {
          setPickerOpen(open);
          if (!open) setSearch("");
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={translate("host:m_86fee7f304c8")}
            title={translate("host:m_86fee7f304c8")}
            className="mb-1 shrink-0"
          >
            <List className="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={6}
          className="w-[min(24rem,calc(100vw-1rem))] gap-2 p-2"
        >
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-muted-foreground text-xs">
              {tabs.length} {translate("host:m_f6a952fab8b4")}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={tabs.length <= 1}
              onClick={() => {
                closeAll();
                setPickerOpen(false);
              }}
            >
              {" "}
              {translate("host:m_434e65486906")}{" "}
            </Button>
          </div>
          <Input
            aria-label={translate("host:m_6622b4fe1d0a")}
            placeholder={translate("host:m_a17e6b8e7083")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <div className="max-h-72 overflow-y-auto">
            {filteredTabs.length === 0 ? (
              <p className="text-muted-foreground px-2 py-4 text-center text-sm">
                {translate("host:m_68569a7aea38")}
              </p>
            ) : (
              filteredTabs.map((tab) => {
                const Icon = iconForTab(tab);
                return (
                  <div
                    key={tabIdentity(tab.path)}
                    className={cn(
                      "hover:bg-accent flex items-center rounded-md",
                      tabIdentity(tab.path) === tabIdentity(activePath) && "bg-accent",
                    )}
                  >
                    <Link
                      href={tab.path}
                      onClick={() => setPickerOpen(false)}
                      className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-sm"
                      title={displayTabLabel(tab)}
                    >
                      {Icon ? <Icon className={cn("size-4 shrink-0", iconTone(tab))} /> : null}
                      <span className="truncate">{displayTabLabel(tab)}</span>
                    </Link>
                    {tab.path !== HOME_PATH && (
                      <button
                        type="button"
                        aria-label={translate("host:m_29f8e7607b18", { v0: displayTabLabel(tab) })}
                        onClick={() => close(tab.path)}
                        className="hover:bg-background/60 mr-1 rounded-sm p-1 focus-visible:outline-2"
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
      <div
        ref={listRef}
        role="tablist"
        aria-label={translate("host:m_df99a109936e")}



        onWheel={(event) => {
          const list = listRef.current;
          if (!list || event.deltaY === 0) return;
          list.scrollLeft += event.deltaY;
        }}
        className={cn(



          "no-scrollbar flex h-full min-w-0 flex-1 flex-nowrap items-end gap-px overflow-x-auto",
        )}
      >
        {tabs.map((tab, index) => {
          const active = tabIdentity(tab.path) === tabIdentity(activePath);
          const closable = tab.path !== HOME_PATH;
          const hasOthers = tabs.length > (closable ? 2 : 1);
          const hasLeft = index > 1;
          const hasRight = index < tabs.length - 1;


          const Icon = iconForTab(tab);
          return (
            <ContextMenu key={tabIdentity(tab.path)}>
              <ContextMenuTrigger asChild>
                <div
                  role="tab"
                  aria-selected={active}
                  data-active={active}
                  draggable={closable}
                  onDragStart={(event) => {
                    setDragging(tab.path);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setDragOver(null);
                  }}
                  onDragOver={(event) => {
                    if (!closable || !dragging || dragging === tab.path) return;
                    event.preventDefault();
                    setDragOver(tab.path);
                  }}
                  onDragLeave={() =>
                    setDragOver((current) => (current === tab.path ? null : current))
                  }
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragging && dragging !== tab.path) reorder(dragging, tab.path);
                    setDragging(null);
                    setDragOver(null);
                  }}
                  className={cn(
                    "group animate-in fade-in-0 relative -mb-px flex h-9 min-w-0 shrink-0 items-center rounded-t-lg text-sm whitespace-nowrap transition-colors duration-200",
                    active
                      ? "page-tab-active border-border bg-background text-foreground z-10 border border-b-0 font-medium shadow-[0_-2px_8px_oklch(0.2_0.05_268/6%)]"
                      : "text-muted-foreground hover:bg-background/50 hover:text-foreground",
                    !active &&
                      index > 0 &&
                      tabIdentity(tabs[index - 1].path) !== tabIdentity(activePath) &&
                      "before:bg-border before:absolute before:top-1/2 before:left-0 before:h-5 before:w-px before:-translate-y-1/2",
                    dragOver === tab.path && "ring-primary ring-2 ring-inset",
                    dragging === tab.path && "opacity-50",
                  )}
                >
                  {active && (


                    <motion.span
                      layoutId="page-tab-line"
                      aria-hidden
                      className="bg-primary pointer-events-none absolute inset-x-2.5 -top-px h-0.5 rounded-full"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { type: "spring", duration: 0.32, bounce: 0.12 }
                      }
                    />
                  )}
                  <Link
                    href={tab.path}
                    className={cn(
                      "flex h-full max-w-44 min-w-0 items-center gap-1.5 pl-2.5",
                      closable ? "pr-1" : "pr-2.5",
                    )}
                  >
                    {Icon ? (
                      <Icon className={cn("size-3.5 shrink-0 opacity-80", iconTone(tab))} />
                    ) : null}
                    <MarqueeText text={displayTabLabel(tab)} />
                  </Link>
                  {active && (
                    <button
                      type="button"
                      aria-label={translate("host:m_28b3d29393c0")}
                      title={translate("host:m_aee887434131")}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        refresh(tab.path);
                      }}
                      className="hover:bg-background/60 mr-0.5 shrink-0 rounded-sm p-0.5"
                    >
                      <RefreshCw className="size-3" />
                    </button>
                  )}
                  {closable && (
                    <button
                      type="button"
                      aria-label={translate("host:m_29f8e7607b18", { v0: tab.label })}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        close(tab.path);
                      }}
                      className="hover:bg-background/60 mr-1 shrink-0 rounded-sm p-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-44">
                <ContextMenuItem onSelect={() => refresh(tab.path)}>
                  <RefreshCw /> {translate("host:m_aee887434131")}{" "}
                </ContextMenuItem>
                <ContextMenuItem
                  onSelect={() =>

                    window.open(
                      withPageSpace(tab.path, current?.id ?? null),
                      "_blank",
                      "noopener,noreferrer",
                    )
                  }
                >
                  <ExternalLink /> {translate("host:m_79c5e0bab4eb")}{" "}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem disabled={!closable} onSelect={() => close(tab.path)}>
                  {" "}
                  {translate("host:m_3fd47edce45b")}{" "}
                </ContextMenuItem>
                <ContextMenuItem disabled={!hasOthers} onSelect={() => closeOthers(tab.path)}>
                  {" "}
                  {translate("host:m_701003bf7912")}{" "}
                </ContextMenuItem>
                <ContextMenuItem disabled={!hasLeft} onSelect={() => closeToTheLeft(tab.path)}>
                  {" "}
                  {translate("host:m_6bce5c59b7bb")}{" "}
                </ContextMenuItem>
                <ContextMenuItem disabled={!hasRight} onSelect={() => closeToTheRight(tab.path)}>
                  {" "}
                  {translate("host:m_5fcad9600a50")}{" "}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem disabled={tabs.length <= 1} onSelect={closeAll}>
                  {" "}
                  {translate("host:m_434e65486906")}{" "}
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
      </div>
    </div>
  );
}
