"use client";







import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { EmbeddedReportView } from "@/components/explorers/report-library";
import { usePageOpeningNavigation } from "@/components/page-opening-provider";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import type { PageTabIcon } from "@/lib/page-tabs";
import { SpaceOverride, useSpace } from "@/components/space-provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLocale } from "@/i18n/provider";
import { itemHref, stepSibling, usePortalItem } from "@/lib/portal";
import { pt } from "@/lib/portal-text";
import { cn } from "@/lib/utils";

import { CenterShell, KindTile, StarButton } from "./parts";

const RAIL_KEY = "shuzi.portal.rail";

export function ReportCenterView() {
  useLocale();
  const params = useSearchParams();
  const id = params.get("item");
  const view = usePortalItem(id);
  const { spaces } = useSpace();
  const router = useRouter();
  const { openPage } = usePageOpeningNavigation();
  const [railOpen, setRailOpen] = useState(true);
  const [switcher, setSwitcher] = useState(false);
  useEffect(() => {
    try {
      setRailOpen(localStorage.getItem(RAIL_KEY) !== "0");
    } catch {

    }
  }, []);
  const data = view.data;
  const node = data?.hit.node;
  usePageTabTitle(node?.title, node?.report?.kind as PageTabIcon | undefined);
  const siblings = useMemo(() => data?.siblings ?? [], [data?.siblings]);
  const go = (next: string | null) => next && next !== id && openPage(itemHref(next));


  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || !id) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true], .cm-editor")) return;
      if (event.key === "[" || event.key === "]") {
        event.preventDefault();
        go(stepSibling(siblings, id, event.key === "]" ? 1 : -1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!id || view.isError)
    return (
      <CenterShell label={pt.title()}>
        <div className="p-6">
          <Alert variant="destructive">
            <AlertDescription className="flex flex-wrap items-center gap-3">
              {pt.itemGone()}
              <Button size="sm" variant="outline" onClick={() => router.push("/reports")}>
                {pt.backToCenter()}
              </Button>
            </AlertDescription>
          </Alert>
        </div>
      </CenterShell>
    );
  if (!data || !node)
    return (
      <CenterShell label={pt.title()}>
        <p className="p-6 text-sm" role="status">
          {pt.loading()}
        </p>
      </CenterShell>
    );
  const space = spaces.find((s) => s.id === node.space_id);
  const canLibrary = !!space?.permissions.includes("reports.edit");
  const section = data.hit.path.at(-1) ?? "";
  return (
    <CenterShell label={pt.title()}>
      <div
        className="flex h-11 shrink-0 items-center gap-1 border-b px-3 text-sm"
        data-slot="portal-view-bar"
      >
        <nav
          aria-label={pt.breadcrumb()}
          className="text-muted-foreground flex min-w-0 items-center gap-1"
        >
          <button
            type="button"
            className="hover:text-foreground truncate"
            onClick={() => router.push("/reports")}
          >
            {data.hit.space_name}
          </button>
          {data.hit.path.map((name, index) => (
            <span key={index} className="flex min-w-0 items-center gap-1">
              <ChevronRight className="size-3.5 shrink-0" />
              <span className="truncate">{name}</span>
            </span>
          ))}
          <ChevronRight className="size-3.5 shrink-0" />
        </nav>
        <Popover open={switcher} onOpenChange={setSwitcher}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1 font-medium"
              data-slot="portal-switcher"
            >
              <span className="max-w-64 truncate">{node.title}</span>
              <ChevronDown className="size-3.5" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-0" align="start">
            <Command>
              <CommandInput placeholder={pt.findIn(section)} />
              <CommandList>
                <CommandEmpty>{pt.noResults()}</CommandEmpty>
                {siblings.map((sibling) => (
                  <CommandItem
                    key={sibling.id}
                    value={`${sibling.title} ${sibling.id}`}
                    onSelect={() => {
                      setSwitcher(false);
                      go(sibling.id);
                    }}
                  >
                    <KindTile node={sibling} className="size-5 rounded [&_svg]:size-3" />
                    <span className="min-w-0 flex-1 truncate">{sibling.title}</span>
                    {sibling.id === id ? <Check className="size-4" /> : null}
                  </CommandItem>
                ))}
              </CommandList>
              <button
                type="button"
                className="text-muted-foreground hover:bg-accent flex w-full items-center gap-2 border-t px-3 py-2 text-left text-xs"
                onClick={() => {
                  setSwitcher(false);
                  window.dispatchEvent(new Event("shuzi:command-palette"));
                }}
              >
                <FolderOpen className="size-3.5" />
                {pt.otherSection()}
              </button>
            </Command>
          </PopoverContent>
        </Popover>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <div className="flex rounded-md border">
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              disabled={siblings.length < 2}
              aria-label={pt.previous()}
              title={`${pt.previous()} [`}
              onClick={() => go(stepSibling(siblings, id, -1))}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              disabled={siblings.length < 2}
              aria-label={pt.next()}
              title={`${pt.next()} ]`}
              onClick={() => go(stepSibling(siblings, id, 1))}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
          <StarButton node={node} />
          <StarButton node={node} pin />
          {canLibrary && node.report ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-8"
              onClick={() =>
                openPage(
                  `/reports/library?file=${encodeURIComponent(node.report!.file_id)}&space=${node.space_id}`,
                )
              }
            >
              {pt.openInLibrary()}
            </Button>
          ) : null}
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        {railOpen ? (
          <aside
            className="flex w-56 shrink-0 flex-col border-r max-md:hidden"
            data-slot="portal-rail"
          >
            <div className="flex h-9 items-center gap-2 border-b px-3 text-xs font-medium">
              <span className="min-w-0 flex-1 truncate">{section}</span>
              <span className="text-muted-foreground">{siblings.length}</span>
              <Button
                size="icon"
                variant="ghost"
                className="size-6"
                aria-label={pt.collapse()}
                onClick={() => {
                  setRailOpen(false);
                  try {
                    localStorage.setItem(RAIL_KEY, "0");
                  } catch {

                  }
                }}
              >
                <PanelLeftClose className="size-3.5" />
              </Button>
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto p-1.5 text-sm">
              {siblings.map((sibling) => (
                <li key={sibling.id}>
                  <button
                    type="button"
                    data-portal-sibling={sibling.id}
                    aria-current={sibling.id === id ? "page" : undefined}
                    onClick={() => go(sibling.id)}
                    className={cn(
                      "hover:bg-accent flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left",
                      sibling.id === id && "bg-accent font-medium",
                    )}
                  >
                    <KindTile node={sibling} className="size-5 rounded [&_svg]:size-3" />
                    <span className="min-w-0 flex-1 truncate">{sibling.title}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="text-muted-foreground border-t px-3 py-2 text-xs">
              {pt.previous()} <kbd className="rounded border px-1">[</kbd> · {pt.next()}{" "}
              <kbd className="rounded border px-1">]</kbd>
            </div>
          </aside>
        ) : (
          <Button
            size="icon"
            variant="ghost"
            className="m-1 size-7 max-md:hidden"
            aria-label={pt.expand()}
            onClick={() => {
              setRailOpen(true);
              try {
                localStorage.setItem(RAIL_KEY, "1");
              } catch {

              }
            }}
          >
            <PanelLeftOpen className="size-4" />
          </Button>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {node.report ? (
            space ? (
              <SpaceOverride spaceId={space.id}>
                <EmbeddedReportView
                  space={space}
                  embed={{ fileId: node.report.file_id, onBack: () => router.push("/reports") }}
                />
              </SpaceOverride>
            ) : (
              <p className="p-6 text-sm">{pt.itemGone()}</p>
            )
          ) : null}
        </div>
      </div>
    </CenterShell>
  );
}
