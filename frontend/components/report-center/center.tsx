"use client";







import {
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  LayoutGrid,
  List,
  Search,
  Settings2,
  Sparkles,
  Star,
  UserRound,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { usePageOpeningNavigation } from "@/components/page-opening-provider";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import { useSpace } from "@/components/space-provider";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import {
  buildTree,
  countItems,
  itemHref,
  usePortalHome,
  usePortalSearch,
  useForest,
  type PortalHit,
  type PortalTree,
  type TreeNode,
} from "@/lib/portal";
import { pt } from "@/lib/portal-text";
import { cn } from "@/lib/utils";

import { CenterShell, ItemCard, ItemRow, KindTile } from "./parts";
import { Maintain } from "./maintain";

type View =
  | { kind: "home" }
  | { kind: "favorites" }
  | { kind: "recent" }
  | { kind: "mine" }
  | { kind: "section"; spaceId: string; id: string };

const EXPANDED_KEY = "shuzi.portal.expanded";
const LAYOUT_KEY = "shuzi.portal.layout";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {

  }
}

export function ReportCenter() {
  useLocale();
  usePageTabTitle(pt.title());
  const [maintaining, setMaintaining] = useState(false);
  const { spaces } = useSpace();
  const canMaintainSomewhere = spaces.some(
    (space) => !space.archived && space.permissions.includes("portal.edit"),
  );
  return (
    <CenterShell label={pt.title()}>
      {maintaining ? (
        <Maintain onDone={() => setMaintaining(false)} />
      ) : (
        <Browse canMaintain={canMaintainSomewhere} onMaintain={() => setMaintaining(true)} />
      )}
    </CenterShell>
  );
}

function Browse({ canMaintain, onMaintain }: { canMaintain: boolean; onMaintain: () => void }) {
  const { openPage } = usePageOpeningNavigation();
  const forest = useForest();
  const [view, setView] = useState<View>({ kind: "home" });
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  useEffect(() => setExpanded(readJson(EXPANDED_KEY, {})), []);
  const toggle = (id: string, fallback: boolean) =>
    setExpanded((previous) => {
      const next = { ...previous, [id]: !(previous[id] ?? fallback) };
      writeJson(EXPANDED_KEY, next);
      return next;
    });
  const open = (id: string) => openPage(itemHref(id));
  const trees = forest.data?.spaces ?? [];

  const sectionParam = useSearchParams().get("section");
  useEffect(() => {
    const tree = forest.data?.spaces.find((t) => t.nodes.some((n) => n.id === sectionParam));
    if (!sectionParam || !tree) return;
    setQuery("");
    setView({ kind: "section", spaceId: tree.space_id, id: sectionParam });
  }, [sectionParam, forest.data]);
  return (
    <div className="flex min-h-0 flex-1">
      <aside
        aria-label={pt.treeLabel()}
        className="bg-sidebar/40 flex w-64 shrink-0 flex-col border-r max-md:hidden"
      >
        <div className="p-2">
          <div className="relative">
            <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4" />
            <Input
              data-slot="portal-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={pt.searchPlaceholder()}
              className="h-9 pl-8"
            />
          </div>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 text-sm">
          <SideEntry
            icon={Sparkles}
            label={pt.forYou()}
            active={view.kind === "home" && !query}
            onClick={() => {
              setQuery("");
              setView({ kind: "home" });
            }}
          />
          <SideEntry
            icon={Star}
            label={pt.favorites()}
            active={view.kind === "favorites" && !query}
            onClick={() => {
              setQuery("");
              setView({ kind: "favorites" });
            }}
          />
          <SideEntry
            icon={Clock}
            label={pt.recent()}
            active={view.kind === "recent" && !query}
            onClick={() => {
              setQuery("");
              setView({ kind: "recent" });
            }}
          />
          <SideEntry
            icon={UserRound}
            label={pt.mine()}
            active={view.kind === "mine" && !query}
            onClick={() => {
              setQuery("");
              setView({ kind: "mine" });
            }}
          />
          {forest.isPending ? (
            <div className="mt-3 flex flex-col gap-2 px-2">
              <Skeleton className="h-5" />
              <Skeleton className="h-5" />
            </div>
          ) : (
            trees.map((tree) => (
              <SpaceBranch
                key={tree.space_id}
                tree={tree}
                expanded={expanded}
                toggle={toggle}
                view={view}
                onSection={(id) => {
                  setQuery("");
                  setView({ kind: "section", spaceId: tree.space_id, id });
                }}
                onOpen={open}
              />
            ))
          )}
        </nav>
      </aside>
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 p-4 md:p-6">

          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={pt.searchPlaceholder()}
            className="md:hidden"
          />
          {query.trim() ? (
            <SearchResults query={query.trim()} onOpen={open} />
          ) : view.kind === "section" ? (
            <SectionView
              tree={trees.find((t) => t.space_id === view.spaceId)}
              id={view.id}
              onOpen={open}
              onSection={(id) => setView({ ...view, id })}
            />
          ) : (
            <Home
              view={view.kind}
              empty={!forest.isPending && trees.length === 0}
              canMaintain={canMaintain}
              onMaintain={onMaintain}
              onOpen={open}
            />
          )}
        </div>
      </main>
    </div>
  );
}

function SideEntry({
  icon: Icon,
  label,
  active,
  onClick,
  count,
}: {
  icon: typeof Star;
  label: string;
  active: boolean;
  onClick: () => void;
  count?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "hover:bg-accent flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left",
        active && "bg-accent text-accent-foreground font-medium",
      )}
    >
      <Icon className="text-muted-foreground size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count != null ? <span className="text-muted-foreground text-xs">{count}</span> : null}
    </button>
  );
}

function SpaceBranch({
  tree,
  expanded,
  toggle,
  view,
  onSection,
  onOpen,
}: {
  tree: PortalTree;
  expanded: Record<string, boolean>;
  toggle: (id: string, fallback: boolean) => void;
  view: View;
  onSection: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const roots = useMemo(() => buildTree(tree.nodes), [tree.nodes]);
  const key = `space:${tree.space_id}`;
  const open = expanded[key] ?? true;
  return (
    <div className="mt-3" data-portal-space={tree.space_id}>
      <button
        type="button"
        onClick={() => toggle(key, true)}
        aria-expanded={open}
        className="text-muted-foreground hover:text-foreground flex w-full items-center gap-1 px-2 py-1 text-xs font-medium"
      >
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        <span className="truncate">{tree.space_name}</span>
      </button>
      {open ? (
        <TreeLevel
          nodes={roots}
          expanded={expanded}
          toggle={toggle}
          view={view}
          onSection={onSection}
          onOpen={onOpen}
        />
      ) : null}
    </div>
  );
}

function TreeLevel({
  nodes,
  expanded,
  toggle,
  view,
  onSection,
  onOpen,
}: {
  nodes: TreeNode[];
  expanded: Record<string, boolean>;
  toggle: (id: string, fallback: boolean) => void;
  view: View;
  onSection: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  return (
    <ul role="group" className="flex flex-col">
      {nodes.map((node) => {
        const pad = { paddingLeft: `${(node.depth - 1) * 12 + 8}px` };
        if (node.kind === "item")
          return (
            <li key={node.id}>
              <button
                type="button"
                data-portal-tree-item={node.id}
                onClick={() => onOpen(node.id)}
                style={pad}
                className="hover:bg-accent flex w-full items-center gap-2 rounded-md py-1 pr-2 text-left"
              >
                <KindTile node={node} className="size-5 rounded [&_svg]:size-3" />
                <span className="min-w-0 flex-1 truncate">{node.title}</span>
              </button>
            </li>
          );
        const open = expanded[node.id] ?? node.depth === 1;
        const active = view.kind === "section" && view.id === node.id;
        return (
          <li key={node.id}>
            <div
              style={pad}
              className={cn(
                "hover:bg-accent flex items-center rounded-md pr-2",
                active && "bg-accent font-medium",
              )}
            >
              <button
                type="button"
                aria-label={open ? pt.collapse() : pt.expand()}
                aria-expanded={open}
                onClick={() => toggle(node.id, node.depth === 1)}
                className="text-muted-foreground p-1"
              >
                {open ? (
                  <ChevronDown className="size-3.5" />
                ) : (
                  <ChevronRight className="size-3.5" />
                )}
              </button>
              <button
                type="button"
                data-portal-tree-section={node.id}
                onClick={() => onSection(node.id)}
                className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
              >
                <span className="min-w-0 flex-1 truncate">{node.title}</span>
                <span className="text-muted-foreground text-xs">{countItems(node)}</span>
              </button>
            </div>
            {open ? (
              <TreeLevel
                nodes={node.children}
                expanded={expanded}
                toggle={toggle}
                view={view}
                onSection={onSection}
                onOpen={onOpen}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function LayoutSwitch({
  layout,
  onChange,
}: {
  layout: string;
  onChange: (v: "grid" | "list") => void;
}) {
  return (
    <div className="flex rounded-md border p-0.5" role="group">
      {(["grid", "list"] as const).map((value) => {
        const Icon = value === "grid" ? LayoutGrid : List;
        return (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={layout === value ? "secondary" : "ghost"}
            aria-pressed={layout === value}
            className="h-7 gap-1 px-2"
            onClick={() => onChange(value)}
          >
            <Icon className="size-3.5" />
            {value === "grid" ? pt.cards() : pt.list()}
          </Button>
        );
      })}
    </div>
  );
}

function useLayout(): ["grid" | "list", (v: "grid" | "list") => void] {
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  useEffect(() => setLayout(readJson(LAYOUT_KEY, "grid")), []);
  return [
    layout,
    (value) => {
      setLayout(value);
      writeJson(LAYOUT_KEY, value);
    },
  ];
}

function Hits({
  hits,
  layout,
  onOpen,
}: {
  hits: PortalHit[];
  layout: "grid" | "list";
  onOpen: (id: string) => void;
}) {
  return layout === "grid" ? (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
      {hits.map((hit) => (
        <ItemCard key={hit.node.id} hit={hit} onOpen={onOpen} />
      ))}
    </div>
  ) : (
    <div className="bg-card rounded-lg border">
      {hits.map((hit) => (
        <ItemRow key={hit.node.id} hit={hit} onOpen={onOpen} />
      ))}
    </div>
  );
}

function Home({
  view,
  empty,
  canMaintain,
  onMaintain,
  onOpen,
}: {
  view: "home" | "favorites" | "recent" | "mine";
  empty: boolean;
  canMaintain: boolean;
  onMaintain: () => void;
  onOpen: (id: string) => void;
}) {
  const home = usePortalHome();
  const [layout, setLayout] = useLayout();
  const data = home.data;
  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">
          {view === "favorites"
            ? pt.favorites()
            : view === "recent"
              ? pt.recent()
              : view === "mine"
                ? pt.mine()
                : pt.title()}
        </h1>
        {data && view === "home" ? (
          <p className="text-muted-foreground mt-1 text-sm">
            {pt.summary(data.space_count, data.report_count)}
          </p>
        ) : null}
      </div>
      {canMaintain ? (
        <Button variant="outline" size="sm" onClick={onMaintain} data-slot="portal-maintain">
          <Settings2 className="size-4" />
          {pt.maintain()}
        </Button>
      ) : null}
    </div>
  );
  if (home.isPending)
    return (
      <>
        {header}
        <Skeleton className="h-24" />
      </>
    );
  if (!data) return header;
  if (view === "favorites")
    return (
      <>
        {header}
        {data.favorites.length ? (
          <Hits hits={data.favorites} layout={layout} onOpen={onOpen} />
        ) : (
          <p className="text-muted-foreground text-sm">{pt.noFavorites()}</p>
        )}
      </>
    );
  if (view === "mine")
    return (
      <>
        {header}
        {data.mine?.length ? (
          <Hits hits={data.mine} layout={layout} onOpen={onOpen} />
        ) : (
          <p className="text-muted-foreground text-sm">{pt.noMine()}</p>
        )}
      </>
    );
  if (view === "recent")
    return (
      <>
        {header}
        {data.recent.length ? (
          <Hits hits={data.recent} layout="list" onOpen={onOpen} />
        ) : (
          <p className="text-muted-foreground text-sm">{pt.noRecent()}</p>
        )}
      </>
    );
  return (
    <>
      {header}
      {empty ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{pt.emptyTitle()}</EmptyTitle>
            <EmptyDescription>
              {canMaintain ? pt.emptyMaintainer() : pt.emptyViewer()}
            </EmptyDescription>
          </EmptyHeader>
          {canMaintain ? (
            <Button size="sm" onClick={onMaintain}>
              {pt.maintain()}
            </Button>
          ) : null}
        </Empty>
      ) : null}
      {data.recent.length ? (
        <section className="flex flex-col gap-2" data-slot="portal-recent">
          <h2 className="text-sm font-medium">
            {pt.continue()}{" "}
            <span className="text-muted-foreground font-normal">{pt.continueHint()}</span>
          </h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
            {data.recent.slice(0, 4).map((hit) => (
              <button
                key={hit.node.id}
                type="button"
                onClick={() => onOpen(hit.node.id)}
                className="bg-card hover:border-primary/40 flex min-w-0 items-center gap-3 rounded-lg border p-3 text-left"
              >
                <KindTile node={hit.node} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{hit.node.title}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {hit.path.join(" / ")}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
      <section className="flex flex-col gap-2" data-slot="portal-favorites">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">{pt.favorites()}</h2>
          <LayoutSwitch layout={layout} onChange={setLayout} />
        </div>
        {data.favorites.length ? (
          <Hits hits={data.favorites} layout={layout} onOpen={onOpen} />
        ) : (
          <p className="text-muted-foreground text-sm">{pt.noFavorites()}</p>
        )}
      </section>
      {data.new.length ? (
        <section className="flex flex-col gap-2" data-slot="portal-new">
          <h2 className="text-sm font-medium">
            {pt.fresh()} <span className="text-muted-foreground font-normal">{pt.freshHint()}</span>
          </h2>
          <Hits hits={data.new} layout={layout} onOpen={onOpen} />
        </section>
      ) : null}
    </>
  );
}

function SectionView({
  tree,
  id,
  onOpen,
  onSection,
}: {
  tree: PortalTree | undefined;
  id: string;
  onOpen: (id: string) => void;
  onSection: (id: string) => void;
}) {
  const [layout, setLayout] = useLayout();
  const roots = useMemo(() => buildTree(tree?.nodes ?? []), [tree?.nodes]);
  const find = (list: TreeNode[], path: string[]): [TreeNode, string[]] | null => {
    for (const node of list) {
      if (node.id === id) return [node, path];
      const inner = find(node.children, [...path, node.title]);
      if (inner) return inner;
    }
    return null;
  };
  const found = find(roots, []);
  if (!tree || !found) return <p className="text-muted-foreground text-sm">{pt.sectionGone()}</p>;
  const [section, path] = found;
  const items = section.children.filter((n) => n.kind === "item");
  const subsections = section.children.filter((n) => n.kind === "section");
  const hits = items.map((node) => ({
    node,
    space_name: tree.space_name,
    path: [...path, section.title],
  }));
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-xs">{[tree.space_name, ...path].join(" / ")}</p>
          <h1 className="text-xl font-semibold">{section.title}</h1>
          {section.note ? (
            <p className="text-muted-foreground mt-1 text-sm">{section.note}</p>
          ) : null}
        </div>
        <LayoutSwitch layout={layout} onChange={setLayout} />
      </div>
      {subsections.length ? (
        <div className="flex flex-wrap gap-2">
          {subsections.map((node) => (
            <Button key={node.id} variant="outline" size="sm" onClick={() => onSection(node.id)}>
              <Folder className="size-4" />
              {node.title}
              <span className="text-muted-foreground text-xs">{countItems(node)}</span>
            </Button>
          ))}
        </div>
      ) : null}
      {hits.length ? (
        <Hits hits={hits} layout={layout} onOpen={onOpen} />
      ) : (
        <p className="text-muted-foreground text-sm">{pt.sectionEmpty()}</p>
      )}
    </>
  );
}

function SearchResults({ query, onOpen }: { query: string; onOpen: (id: string) => void }) {
  const search = usePortalSearch(query);
  const items = search.data?.items ?? [];
  return (
    <>
      <h1 className="text-xl font-semibold">{pt.searchTitle(query)}</h1>
      {search.isPending ? (
        <Skeleton className="h-24" />
      ) : items.length ? (
        <Hits hits={items} layout="list" onOpen={onOpen} />
      ) : (
        <p className="text-muted-foreground text-sm">{pt.noResults()}</p>
      )}
    </>
  );
}
