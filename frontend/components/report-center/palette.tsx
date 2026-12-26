"use client";



import { Folder } from "lucide-react";
import { useDeferredValue } from "react";

import { CommandGroup, CommandItem } from "@/components/ui/command";
import { registerPaletteGroup, type PaletteGroupProps } from "@/lib/palette-groups";
import { crumb, itemHref, usePortalSearch } from "@/lib/portal";
import { pt } from "@/lib/portal-text";

import { KindTile } from "./parts";

function ReportGroups({ query, onGo }: PaletteGroupProps) {
  const deferred = useDeferredValue(query.trim());
  const search = usePortalSearch(deferred);
  const items = search.data?.items ?? [];
  const sections = search.data?.sections ?? [];
  return (
    <>
      {items.length ? (
        <CommandGroup heading={pt.paletteReports()}>
          {items.map((hit) => (
            <CommandItem
              key={`portal:${hit.node.id}`}
              value={`portal ${hit.node.id} ${hit.node.title}`}

              keywords={[query]}
              data-portal-palette={hit.node.id}
              onSelect={() => onGo(itemHref(hit.node.id))}
            >
              <KindTile node={hit.node} className="size-6 [&_svg]:size-3.5" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{hit.node.title}</span>
                <span className="text-muted-foreground block truncate text-xs">
                  {crumb(hit.space_name, hit.path)}
                </span>
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
      {sections.length ? (
        <CommandGroup heading={pt.paletteSections()}>
          {sections.map((hit) => (
            <CommandItem
              key={`portal-section:${hit.node.id}`}
              value={`portal-section ${hit.node.id} ${hit.node.title}`}

              keywords={[query]}
              onSelect={() => onGo(`/reports?section=${encodeURIComponent(hit.node.id)}`)}
            >
              <Folder />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{hit.node.title}</span>
                <span className="text-muted-foreground block truncate text-xs">
                  {crumb(hit.space_name, hit.path)}
                </span>
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
    </>
  );
}

registerPaletteGroup({ key: "report-center", order: 10, Group: ReportGroups });
