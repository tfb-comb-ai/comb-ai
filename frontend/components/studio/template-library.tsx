"use client";

import { Check, Pin, Search, Star } from "lucide-react";
import { Trash2 } from "@/components/icons/animated";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { HelpTip } from "@/components/help-tip";
import { PreviewDialog, kindLabel, sourceLabel } from "@/components/studio/library-preview";
import { PageThumb } from "@/components/studio/page-preview";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocale } from "@/i18n/provider";
import { writePageStyle } from "@/lib/assistant/page-style";
import { confirmDialog } from "@/lib/confirm";
import { useDeleteTemplate } from "@/lib/page-gallery/hooks";
import {
  COMPONENT_CATEGORIES,
  filterItems,
  NO_FILTER,
  rank,
  STYLE_TAGS,
  toggleFavorite,
  togglePin,
  type Filter,
  type LibraryKind,
} from "@/lib/page-gallery/library";
import { useGalleryPrefs, writePrefs } from "@/lib/page-gallery/prefs";
import { gt } from "@/lib/page-gallery/text";
import { useLibrary, type Entry } from "@/lib/page-gallery/use-library";
import { st } from "@/lib/studio/text";
import { cn } from "@/lib/utils";


export type LibraryTag = { kind: "style" | "analysis" | "component"; id: string; name: string };

type Tab = LibraryKind | "prompts";


function Chips<T extends string>({
  value,
  options,
  onChange,
  slot,
}: {
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
  slot: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1" data-slot={slot} role="group">
      {options.map(([key, label]) => (
        <Button
          key={key}
          type="button"
          size="sm"
          variant={value === key ? "secondary" : "ghost"}
          className={cn("h-7 rounded-full px-3", value === key && "text-foreground")}
          aria-pressed={value === key}
          data-value={key}
          onClick={() => onChange(key)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}







export function TemplateLibrary({
  onUseTag,
  prompts,
}: {
  onUseTag: (tag: LibraryTag) => void;

  prompts: ReactNode;
}) {
  useLocale();
  const lib = useLibrary();
  const prefs = useGalleryPrefs();
  const remove = useDeleteTemplate();
  const [picked, setTab] = useState<Tab>("analysis");

  const noAnalysis = lib.ready && lib.analyses.length === 0;
  const tab = noAnalysis && picked === "analysis" ? "style" : picked;
  const [filters, setFilters] = useState<Record<LibraryKind, Filter>>({
    analysis: NO_FILTER,
    style: NO_FILTER,
    component: NO_FILTER,
  });
  const [preview, setPreview] = useState<{ kind: LibraryKind; index: number } | null>(null);

  const all: Record<LibraryKind, Entry[]> = {
    analysis: lib.analyses,
    style: rank(
      lib.styles.map((e) => ({ ...e, id: e.item.id })),
      prefs,
    ),
    component: lib.components,
  };
  const shown = (kind: LibraryKind) => {
    const visible = new Set(
      filterItems(
        all[kind].map((e) => e.item),
        filters[kind],
      ).map((i) => i.id),
    );
    return all[kind].filter((e) => visible.has(e.item.id));
  };
  const list = tab === "prompts" ? [] : shown(tab);
  const setFilter = (patch: Partial<Filter>) =>
    tab !== "prompts" && setFilters((prev) => ({ ...prev, [tab]: { ...prev[tab], ...patch } }));
  const filter = tab === "prompts" ? NO_FILTER : filters[tab];

  const use = (entry: Entry) => {
    const { item } = entry;

    onUseTag({
      kind: item.kind,
      id: item.kind === "component" ? (entry.key ?? item.id) : item.id,
      name: item.name,
    });
    setPreview(null);
  };
  const del = async (entry: Entry) => {
    const ok = await confirmDialog({
      title: gt.deleteTemplate(),
      description: gt.deleteTemplateConfirm(entry.item.name),
      confirmLabel: gt.deleteTemplate(),
      destructive: true,
    });
    if (!ok) return;
    remove.mutate(entry.item.id.replace(/^mine:/, ""), {
      onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
    });
  };

  const sources: [Filter["source"], string][] = [
    ["all", st.all()],
    ["official", gt.official()],
    ["mine", gt.mine()],
    ["team", gt.team()],
  ];
  const empty =
    filter.source === "mine"
      ? tab === "analysis"
        ? gt.emptyMineTemplates()
        : gt.emptyMineOther()
      : filter.source === "team"
        ? gt.emptyTeam()
        : st.noMatch();

  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-8 lg:px-10" data-slot="studio-templates">
      <div className="flex items-center gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">{st.templates()}</h1>
        <HelpTip>{st.templatesHelp()}</HelpTip>
      </div>
      {noAnalysis ? null : (
        <p className="text-muted-foreground mt-1.5 text-sm">{gt.libraryLine()}</p>
      )}
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="mt-6 gap-0">
        <TabsList
          variant="line"
          className="h-9 w-full justify-start border-b p-0"
          data-slot="library-tabs"
        >
          {(
            [
              ["analysis", gt.kindAnalysis(), lib.analyses.length],
              ["style", gt.kindStyle(), lib.styles.length],
              ["component", gt.kindComponent(), lib.components.length],
              ["prompts", gt.prompts(), null],
            ] as [Tab, string, number | null][]
          )
            .filter(([key]) => key !== "analysis" || !noAnalysis)
            .map(([key, label, count]) => (
              <TabsTrigger
                key={key}
                value={key}
                data-tab={key}
                className="data-active:after:bg-foreground relative h-9 flex-none rounded-none px-3 after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full"
              >
                {label}
                {count ? (
                  <span className="text-muted-foreground text-xs tabular-nums">{count}</span>
                ) : null}
              </TabsTrigger>
            ))}
        </TabsList>
        {tab !== "prompts" ? (
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
            data-slot="library-filters"
          >
            <Chips
              slot="filter-source"
              value={filter.source}
              options={sources}
              onChange={(source) => setFilter({ source })}
            />
            {tab === "style" ? (
              <>
                <span className="bg-border hidden h-4 w-px sm:block" aria-hidden />
                <Chips
                  slot="filter-tag"
                  value={filter.tag ?? ""}
                  options={[
                    ["", gt.anyStyle()],
                    ...STYLE_TAGS.filter((tag) =>
                      lib.styles.some((e) => e.item.tags.includes(tag)),
                    ).map((tag): [string, string] => [tag, gt.tag(tag)]),
                  ]}
                  onChange={(tag) => setFilter({ tag: tag || null })}
                />
                <span className="bg-border hidden h-4 w-px sm:block" aria-hidden />
                <Chips
                  slot="filter-tone"
                  value={filter.tone}
                  options={[
                    ["all", gt.anyTone()],
                    ["light", gt.light()],
                    ["dark", gt.dark()],
                  ]}
                  onChange={(tone) => setFilter({ tone })}
                />
              </>
            ) : tab === "component" ? (
              <>
                <span className="bg-border hidden h-4 w-px sm:block" aria-hidden />
                <Chips
                  slot="filter-tag"
                  value={filter.tag ?? ""}
                  options={[
                    ["", st.all()],
                    ...COMPONENT_CATEGORIES.map((c): [string, string] => [c, gt.tag(c)]),
                  ]}
                  onChange={(tag) => setFilter({ tag: tag || null })}
                />
              </>
            ) : null}
            <div className="relative ml-auto w-56">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
              <Input
                className="h-8 pl-7"
                value={filter.query}
                placeholder={gt.search()}
                aria-label={gt.search()}
                onChange={(event) => setFilter({ query: event.target.value })}
              />
            </div>
          </div>
        ) : null}
        {(["analysis", "style", "component"] as LibraryKind[]).map((kind) => (
          <TabsContent key={kind} value={kind} className="mt-0">
            <p className="text-muted-foreground text-xs" data-slot="library-count">
              {gt.count(list.length)}
            </p>
            <div className="mt-3 grid gap-4 @xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4">
              {list.map((entry, index) => (
                <LibraryCard
                  key={entry.item.id}
                  entry={entry}
                  isDefault={kind === "style" && entry.item.id === lib.defaultStyle}
                  selected={kind === "style" && entry.item.id === lib.picked}
                  favorite={prefs.favorites.includes(entry.item.id)}
                  pinned={prefs.pinned.includes(entry.item.id)}
                  onPreview={() => setPreview({ kind, index })}
                  onUse={() => use(entry)}
                  onFavorite={() => writePrefs(toggleFavorite(prefs, entry.item.id))}
                  onPin={() => writePrefs(togglePin(prefs, entry.item.id))}
                  onDefault={() =>
                    writePageStyle(entry.item.id === lib.picked ? null : entry.item.id)
                  }
                  onDelete={entry.item.source === "mine" ? () => void del(entry) : undefined}
                />
              ))}
            </div>
            {lib.ready && list.length === 0 ? (
              <p
                className="text-muted-foreground py-14 text-center text-sm"
                data-slot="library-empty"
              >
                {empty}
              </p>
            ) : null}
          </TabsContent>
        ))}
        <TabsContent value="prompts" className="mt-0">
          {prompts}
        </TabsContent>
      </Tabs>
      {preview ? (
        <PreviewDialog
          open
          onOpenChange={(open) => !open && setPreview(null)}
          entries={shown(preview.kind)}
          index={preview.index}
          onIndex={(index) => setPreview({ ...preview, index })}
          mode="library"
          onUse={(entry) => use(entry as Entry)}
          extra={(entry) => {
            const method = lib.methods.get(entry.item.id);
            return method ? (
              <div className="text-muted-foreground shrink-0 border-b px-5 py-2 text-xs leading-relaxed">
                <span className="text-foreground font-medium">{gt.method()}</span> {method.method}
              </div>
            ) : null;
          }}
        />
      ) : null}
    </div>
  );
}

function LibraryCard({
  entry,
  isDefault,
  selected,
  favorite,
  pinned,
  onPreview,
  onUse,
  onFavorite,
  onPin,
  onDefault,
  onDelete,
}: {
  entry: Entry;
  isDefault: boolean;
  selected: boolean;
  favorite: boolean;
  pinned: boolean;
  onPreview: () => void;
  onUse: () => void;
  onFavorite: () => void;
  onPin: () => void;
  onDefault: () => void;
  onDelete?: () => void;
}) {
  const { item } = entry;
  const style = item.kind === "style";
  const iconButton = (
    on: boolean,
    label: string,
    icon: ReactNode,
    onClick: () => void,
    slot: string,
  ) => (
    <Button
      type="button"
      size="icon-sm"
      variant="secondary"
      aria-pressed={on}
      aria-label={label}
      title={label}
      data-slot={slot}
      className={cn(
        "bg-background/90 size-7 shadow-sm backdrop-blur transition-opacity",
        on
          ? "text-primary opacity-100"
          : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
      )}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      {icon}
    </Button>
  );
  return (
    <article
      className={cn(
        "group bg-card relative flex flex-col overflow-hidden rounded-xl border transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md motion-reduce:transform-none",
        selected ? "border-primary ring-primary/25 ring-2" : "hover:border-primary/40",
      )}
      data-library-card={item.id}
      data-kind={item.kind}
      data-selected={selected || undefined}
      data-favorite={favorite || undefined}
      data-pinned={pinned || undefined}
    >
      <button
        type="button"
        className="focus-visible:ring-ring/50 block w-full text-left outline-none focus-visible:ring-[3px]"
        aria-label={gt.previewOf(item.name)}
        onClick={onPreview}
      >
        {entry.html ? (
          <PageThumb
            html={entry.html}
            className="border-b"
            viewport={item.kind === "component" ? [720, 450] : undefined}
          />
        ) : (
          <div className="bg-muted aspect-[16/10] border-b" />
        )}
      </button>
      <div className="pointer-events-none absolute inset-x-0 top-0 flex aspect-[16/10] items-end justify-center bg-gradient-to-t from-black/25 via-transparent to-transparent p-3 opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100">
        <Button
          type="button"
          size="sm"
          className="pointer-events-auto shadow-md"
          data-slot="card-use"
          onClick={onUse}
        >
          {item.kind === "component" ? gt.use() : gt.useTemplate()}
        </Button>
      </div>
      <div className="absolute top-2 left-2 flex gap-1">
        {isDefault ? (
          <Badge className="shadow-sm" data-slot="default-badge">
            {gt.defaultTheme()}
          </Badge>
        ) : null}
        {pinned ? (
          <Badge variant="secondary" className="bg-background/90 shadow-sm">
            <Pin className="size-3" /> {gt.pinned()}
          </Badge>
        ) : null}
      </div>
      <div className="absolute top-2 right-2 flex gap-1">
        {style
          ? [
              iconButton(
                favorite,
                favorite ? gt.unfavorite() : gt.favorite(),
                <Star className={cn(favorite && "fill-current")} />,
                onFavorite,
                "card-favorite",
              ),
              iconButton(
                pinned,
                pinned ? gt.unpin() : gt.pin(),
                <Pin className={cn(pinned && "fill-current")} />,
                onPin,
                "card-pin",
              ),
            ].map((node, i) => <span key={i}>{node}</span>)
          : null}
        {onDelete
          ? iconButton(false, gt.deleteTemplate(), <Trash2 />, onDelete, "card-delete")
          : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-medium">{item.name}</span>
          {selected ? <Check className="text-primary size-4 shrink-0" aria-hidden /> : null}
          <span className="text-muted-foreground ml-auto shrink-0 text-xs">
            {sourceLabel(item.source)}
          </span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          <Badge variant="outline" className="h-5 shrink-0 px-1.5 text-[11px] font-normal">
            {kindLabel(item.kind)}
          </Badge>
          {item.tags.length ? (
            <span className="text-muted-foreground truncate text-xs">
              {style ? `${gt.styleLabel()} ` : ""}
              {item.tags.map(gt.tag).join(" · ")}
            </span>
          ) : null}
          {style ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className={cn("ml-auto h-6 shrink-0 px-2 text-xs", selected && "text-primary")}
              aria-pressed={selected}
              data-slot="card-default"
              onClick={onDefault}
            >
              {selected ? gt.isMyDefault() : gt.setDefault()}
            </Button>
          ) : null}
        </div>
        {!style ? (
          <p className="text-muted-foreground line-clamp-2 text-xs leading-relaxed">
            {item.description}
          </p>
        ) : null}
      </div>
    </article>
  );
}
