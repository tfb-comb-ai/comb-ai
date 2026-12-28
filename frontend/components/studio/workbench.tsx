"use client";

import {
  AppWindow,
  ArrowRight,
  ChartSpline,
  Handshake,
  MapPinned,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  Truck,
  Undo2,
  Wallet,
  ChartColumn,
  Compass,
  Database,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  LayoutDashboard,
  LayoutTemplate,
  Lightbulb,
  Maximize2,
  Minimize2,
  Plus,
  ScrollText,
  Search,
  Upload,
  X,
  FileCode2,
  Table2,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { KeptActivity } from "@/components/kept-activity";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/i18n/provider";
import { useSkillMenu } from "@/lib/assistant/config-hooks";
import { exampleQuestions, useChatOptions } from "@/lib/assistant/options";
import { withPresets, type MenuEntry } from "@/lib/assistant/presets";
import { t } from "@/lib/assistant/text";
import { useWhoAmI } from "@/lib/hooks";
import { fillTemplate, greetingOf, templateSlots, type TemplateSlot } from "@/lib/studio/prompts";
import { st } from "@/lib/studio/text";
import type { AssetKind, OpenTab, StudioTabs } from "@/lib/studio/tabs";
import type { PublishedSemanticModel } from "@/lib/contracts.gen";
import { EntryArt, type EntryArtKind } from "./entry-art";
import { TemplateLibrary, type LibraryTag } from "./template-library";
import { useQuery } from "@tanstack/react-query";
import { fetchPageStatics } from "@/lib/page-kit";
import { gt } from "@/lib/page-gallery/text";
import { EXPLORE_TASKS, type ExploreTask } from "@/lib/studio/tasks";
import { cn } from "@/lib/utils";

export const TAB_ICONS: Record<AssetKind, typeof Eye> = {
  view: Eye,
  dataset: Database,
  chart: ChartColumn,
  dashboard: LayoutDashboard,
  dataapp: AppWindow,
  file: FileText,
  office: FileSpreadsheet,
  artifact: ScrollText,
  repofile: FileCode2,
  codeblock: FileCode2,
  table: Table2,
};





export function Workbench({
  tabs,
  labelOf,
  onActivate,
  onClose,
  renderAsset,
  explore,
  templates,
  maximized,
  onToggleMax,
  onUpload,
  onPickAsset,
}: {
  tabs: StudioTabs;
  labelOf: (tab: OpenTab) => string;
  onActivate: (key: string) => void;
  onClose: (key: string) => void;
  renderAsset: (tab: OpenTab) => ReactNode;
  explore: ReactNode;
  templates: ReactNode;
  maximized: boolean;

  onToggleMax?: () => void;
  onUpload: () => void;
  onPickAsset: () => void;
}) {
  useLocale();
  const fixed = {
    explore: { label: st.explore(), icon: Compass },
    templates: { label: st.templates(), icon: LayoutTemplate },
  };

  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bar.current
      ?.querySelector(`[data-tab="${CSS.escape(tabs.active)}"]`)
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [tabs.active]);
  const tab = (key: string, label: string, Icon: typeof Eye) => (
    <div
      key={key}
      role="tab"
      aria-selected={tabs.active === key}
      data-tab={key}
      className={cn(
        "group flex h-8 max-w-44 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-sm",
        tabs.active === key
          ? "bg-muted text-foreground"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
      title={label}
      tabIndex={0}
      onClick={() => onActivate(key)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onActivate(key);
        }
      }}
    >
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{label}</span>
      <button
        type="button"
        className="hover:bg-background -mr-1 shrink-0 rounded p-0.5"
        aria-label={st.closeTab(label)}
        title={st.closeTab(label)}
        onClick={(event) => {
          event.stopPropagation();
          onClose(key);
        }}
      >
        <X className="size-3" />
      </button>
    </div>
  );
  return (
    <section className="flex h-full min-h-0 flex-col" data-slot="studio-workbench">
      <div className="flex h-11 shrink-0 items-center gap-1 px-2">
        <div
          ref={bar}
          role="tablist"
          className="flex min-w-0 [scrollbar-width:none] items-center gap-1 overflow-x-auto"
        >
          {tabs.fixed.map((key) => tab(key, fixed[key].label, fixed[key].icon))}
          {tabs.fixed.length && tabs.open.length ? (
            <span className="bg-border mx-1 h-4 w-px shrink-0" />
          ) : null}
          {tabs.open.map((open) => tab(open.key, labelOf(open), TAB_ICONS[open.kind]))}
        </div>

        <div className="mr-auto shrink-0">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="shrink-0"
                aria-label={st.addMenu()}
                title={st.addMenu()}
                data-slot="studio-add-menu"
              >
                <Plus />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              <DropdownMenuLabel>{st.addData()}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={onUpload}>
                <Upload /> {st.uploadFile()}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onPickAsset}>
                <FolderOpen /> {st.fromLibrary()}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{st.create()}</DropdownMenuLabel>
              <DropdownMenuItem asChild>
                <Link href="/reports">
                  <LayoutDashboard /> {st.newDashboard()}
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/explore">
                  <ChartColumn /> {st.newChart()}
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {onToggleMax ? (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={maximized ? st.restore() : st.maximize()}
            title={maximized ? st.restore() : st.maximize()}
            onClick={onToggleMax}
          >
            {maximized ? <Minimize2 /> : <Maximize2 />}
          </Button>
        ) : null}
      </div>
      <div className="relative min-h-0 flex-1 border-t">
        {tabs.active === "explore" ? (
          <div className="@container absolute inset-0 overflow-y-auto">{explore}</div>
        ) : null}
        {tabs.active === "templates" ? (
          <div className="@container absolute inset-0 overflow-y-auto">{templates}</div>
        ) : null}
        {tabs.open.map((open) => (
          <KeptActivity key={open.key} visible={tabs.active === open.key}>
            <div className="absolute inset-0 flex flex-col" data-asset-tab={open.key}>
              {renderAsset(open)}
            </div>
          </KeptActivity>
        ))}
      </div>
    </section>
  );
}

function EntryCard({
  title,
  body,
  art,
  className,
  artClassName,
  onClick,
}: {
  title: string;
  body: string;
  art: EntryArtKind;
  className?: string;
  artClassName?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-card={art}
      className={cn(
        "group bg-muted/50 hover:bg-muted relative flex min-h-40 flex-col overflow-hidden rounded-2xl p-6 text-left transition-colors",
        className,
      )}
    >
      <span className="flex items-center gap-2 text-lg font-semibold">
        {title}
        <ArrowRight className="text-muted-foreground ml-auto size-4 transition-transform group-hover:translate-x-0.5" />
      </span>
      <span className="text-muted-foreground mt-2 max-w-80 text-sm leading-relaxed">{body}</span>
      <EntryArt kind={art} className={cn("mt-auto ml-auto w-44 pt-5 @3xl:w-52", artClassName)} />
    </button>
  );
}


export function ExploreTab({
  published,
  onInsights,
  onKnowledge,
  onTemplates,
  onExtensions,
  onAsk,
  onTask,
}: {
  published: PublishedSemanticModel[];
  onInsights: () => void;
  onKnowledge: () => void;
  onTemplates: () => void;
  onExtensions: () => void;
  onAsk: (text: string) => void;

  onTask?: (text: string, tag?: LibraryTag) => void;
}) {
  const { locale } = useLocale();
  const who = useWhoAmI();
  const options = useChatOptions();
  const greeting = {
    night: st.greetNight,
    morning: st.greetMorning,
    noon: st.greetNoon,
    afternoon: st.greetAfternoon,
    evening: st.greetEvening,
  }[greetingOf(new Date().getHours())]();
  const examples = useMemo(
    () =>
      exampleQuestions(options.data?.examples ?? [], published, {
        trend: t.exampleTrend,
        top: t.exampleTop,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [options.data?.examples, published, locale],
  );
  const name = who.data?.display_name;
  return (
    <div
      className="mx-auto w-full max-w-5xl px-6 py-10 @3xl:px-10 @3xl:py-14"
      data-slot="studio-explore"
    >
      <h1 className="text-2xl font-semibold tracking-tight @3xl:text-3xl">
        {name ? st.greetingWithName(greeting, name) : greeting}
      </h1>
      <p className="text-muted-foreground mt-2 text-sm">{st.exploreLine()}</p>
      <div className="mt-8 grid gap-4 @md:grid-cols-2 @4xl:grid-cols-3 @4xl:grid-rows-2">
        <EntryCard
          title={st.cardInsights()}
          body={st.cardInsightsBody()}
          art="insights"
          className="@4xl:row-span-2"
          artClassName="@4xl:w-64"
          onClick={onInsights}
        />
        <EntryCard
          title={st.cardKnowledge()}
          body={st.cardKnowledgeBody()}
          art="knowledge"
          className="@4xl:col-span-2"
          onClick={onKnowledge}
        />
        <EntryCard
          title={st.cardTemplates()}
          body={st.cardTemplatesBody()}
          art="templates"
          onClick={onTemplates}
        />
        <EntryCard
          title={st.cardExtensions()}
          body={st.cardExtensionsBody()}
          art="extensions"
          onClick={onExtensions}
        />
      </div>
      {onTask ? <ExploreTasks onTask={onTask} /> : null}
      {examples.length ? (
        <div className="mt-10" data-slot="studio-examples">
          <h2 className="text-muted-foreground mb-3 flex items-center gap-1.5 text-sm font-medium">
            <Lightbulb className="size-4" /> {t.examplesHeading()}
          </h2>
          <div className="flex flex-wrap gap-2">
            {examples.map((example) => (
              <Button
                key={example}
                type="button"
                variant="outline"
                size="sm"
                className="h-auto max-w-full rounded-full py-1.5 text-left whitespace-normal"
                onClick={() => onAsk(example)}
              >
                {example}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

const TASK_ICONS: Record<string, typeof Eye> = {
  "sales-monthly": ShoppingCart,
  refund: Undo2,
  "supplier-pareto": Truck,
  "sales-growth": TrendingUp,
  "valuation-pnl": Wallet,
  "issuer-geo": MapPinned,
  "counterparty-fee": Handshake,
  "nav-trend": ChartSpline,
};


function ExploreTasks({ onTask }: { onTask: (text: string, tag?: LibraryTag) => void }) {
  useLocale();
  const statics = useQuery({
    queryKey: ["page-statics"],
    queryFn: fetchPageStatics,
    staleTime: Infinity,
  }).data;
  const nameOf = (tag: ExploreTask["tag"]) =>
    tag
      ? (tag.kind === "style" ? statics?.styles : statics?.analyses)?.find((x) => x.id === tag.id)
          ?.name
      : undefined;
  return (
    <section className="mt-10" data-slot="studio-tasks">
      <h2 className="text-muted-foreground mb-3 flex items-center gap-1.5 text-sm font-medium">
        <Sparkles className="size-4" /> {gt.tasksHeading()}
      </h2>
      <div className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-4">
        {EXPLORE_TASKS.map((task) => {
          const Icon = TASK_ICONS[task.id] ?? Sparkles;
          const tagName = nameOf(task.tag);
          const tag = task.tag && tagName ? { ...task.tag, name: tagName } : undefined;
          return (
            <button
              key={task.id}
              type="button"
              data-task={task.id}
              onClick={() => onTask(task.prompt(), tag)}
              className="group bg-card hover:border-primary/40 focus-visible:ring-ring/50 flex flex-col gap-2 rounded-xl border p-4 text-left transition-[transform,box-shadow,border-color] duration-200 ease-out outline-none hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-[3px] motion-reduce:transform-none"
            >
              <span className="flex items-center gap-2">
                <span className="bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-lg">
                  <Icon className="size-4" />
                </span>
                <span className="truncate text-sm font-medium">{task.title()}</span>
              </span>
              <span className="text-muted-foreground line-clamp-3 text-xs leading-relaxed">
                {task.prompt()}
              </span>
              <span className="mt-auto flex flex-wrap gap-1 pt-1">
                <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal">
                  {task.model.replace(/^演示 · /, "")}
                </Badge>
                {tag ? (
                  <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                    {tag.kind === "style" ? t.pageStyle() : t.analysisTemplate()} · {tag.name}
                  </Badge>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

type Scope = "all" | MenuEntry["scope"];





export function TemplatesTab({
  onUse,
  onUseTag,
}: {
  onUse: (text: string) => void;
  onUseTag: (tag: LibraryTag) => void;
}) {
  return <TemplateLibrary onUseTag={onUseTag} prompts={<PromptTemplates onUse={onUse} />} />;
}


function PromptTemplates({ onUse }: { onUse: (text: string) => void }) {
  useLocale();
  const menu = useSkillMenu();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [asking, setAsking] = useState<{ entry: MenuEntry; slots: TemplateSlot[] } | null>(null);
  const q = query.trim().toLocaleLowerCase();
  const templates = withPresets(menu.data).filter(
    (entry) =>
      entry.kind === "template" &&
      (scope === "all" || entry.scope === scope) &&
      (!q || `${entry.name} ${entry.description}`.toLocaleLowerCase().includes(q)),
  );
  const scopes: [Scope, string][] = [
    ["all", st.all()],
    ["builtin", t.scopeBuiltin()],
    ["tenant", st.scopeTenant()],
    ["user", st.scopeUser()],
  ];
  const use = (entry: MenuEntry) => {
    const slots = templateSlots(entry.body ?? "", entry.args);
    if (slots.length === 0) onUse(fillTemplate(entry.body ?? "", {}));
    else setAsking({ entry, slots });
  };
  return (
    <div data-slot="studio-prompts">
      <p className="text-muted-foreground pt-3 text-sm">{st.templatesLine()}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 pb-3">
        {scopes.map(([value, label]) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={scope === value ? "secondary" : "ghost"}
            className="h-7 rounded-full px-3"
            aria-pressed={scope === value}
            onClick={() => setScope(value)}
          >
            {label}
          </Button>
        ))}
        <div className="relative ml-auto w-56">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
          <Input
            className="h-8 pl-7"
            value={query}
            placeholder={st.searchTemplates()}
            aria-label={st.searchTemplates()}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>
      <p className="text-muted-foreground text-xs">{st.templateCount(templates.length)}</p>
      <div className="mt-3 grid gap-4 @xl:grid-cols-2 @5xl:grid-cols-3">
        {templates.map((entry) => (
          <article
            key={`${entry.scope}:${entry.name}`}
            className="bg-card flex flex-col rounded-xl border p-4"
            data-template={entry.name}
          >
            <div className="flex items-center gap-2">
              <span className="truncate font-medium">{entry.description || entry.name}</span>
              <Badge variant="secondary" className="ml-auto h-5 shrink-0 px-1.5 text-[10px]">
                {entry.scope === "builtin"
                  ? t.scopeBuiltin()
                  : entry.scope === "tenant"
                    ? st.scopeTenant()
                    : st.scopeUser()}
              </Badge>
            </div>
            <p className="text-muted-foreground mt-0.5 font-mono text-xs">
              /{entry.name}
              {entry.args ? ` ${entry.args}` : ""}
            </p>
            <div className="bg-muted/50 text-muted-foreground mt-3 rounded-lg p-3 text-xs leading-relaxed">
              <p className="line-clamp-3">{fillTemplate(entry.body ?? "", {})}</p>
            </div>
            <div className="mt-3 flex justify-end">
              <Button type="button" size="sm" onClick={() => use(entry)}>
                {st.use()}
              </Button>
            </div>
          </article>
        ))}
      </div>
      {templates.length === 0 && !menu.isPending ? (
        <p className="text-muted-foreground py-10 text-center text-sm">{st.noMatch()}</p>
      ) : null}
      <TemplateForm

        key={asking ? `${asking.entry.scope}:${asking.entry.name}` : ""}
        asking={asking}
        onClose={() => setAsking(null)}
        onDone={(text) => {
          setAsking(null);
          onUse(text);
        }}
      />
    </div>
  );
}

function TemplateForm({
  asking,
  onClose,
  onDone,
}: {
  asking: { entry: MenuEntry; slots: TemplateSlot[] } | null;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const [values, setValues] = useState<Record<number, string>>({});
  const body = asking?.entry.body ?? "";
  return (
    <Dialog open={!!asking} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onDone(fillTemplate(body, values));
          }}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>{asking?.entry.description || asking?.entry.name}</DialogTitle>
            <DialogDescription>{st.templateFormHint()}</DialogDescription>
          </DialogHeader>
          {asking?.slots.map((slot) => (
            <div key={slot.index} className="grid gap-1.5">
              <Label htmlFor={`slot-${slot.index}`}>{slot.hint || st.param(slot.index)}</Label>
              <Input
                id={`slot-${slot.index}`}
                value={values[slot.index] ?? ""}
                placeholder={slot.fallback ? st.defaultValue(slot.fallback) : ""}
                autoFocus={slot.index === asking.slots[0]?.index}
                onChange={(event) =>
                  setValues((prev) => ({ ...prev, [slot.index]: event.target.value }))
                }
              />
            </div>
          ))}
          <p className="bg-muted/50 text-muted-foreground rounded-lg p-3 text-xs leading-relaxed">
            {fillTemplate(body, values)}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t.cancel()}
            </Button>
            <Button type="submit">{st.fillInput()}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
