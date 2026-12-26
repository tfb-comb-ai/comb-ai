"use client";





import {
  ChevronDown,
  ClipboardCheck,
  Gauge,
  Plus,
  Search,
  ShieldCheck,
  Star,
  Unlink,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { usePageOpeningNavigation } from "@/components/page-opening-provider";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { UserRef } from "@/components/user-ref";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { MetricSummary, UnregisteredMeasure } from "@/lib/contracts.gen";
import {
  COMPARE_TYPES,
  compareLabel,
  domainPath,
  domainTree,
  englishTitle,
  metricNames,
  KINDS,
  kindLabel,
  metricHref,
  STATUS_ORDER,
  statusLabel,
  domainsOf,
  useDomains,
  useMetricList,
  useMetricSpace,
  useMetricWrites,
  useUnregistered,
  VALUE_TYPES,
  valueTypeLabel,
  type CompareType,
  type MetricKind,
  type MetricDomainOut,
  type MetricStatus,
  type ValueType,
} from "@/lib/metrics";
import { mt } from "@/lib/metric-text";
import { useLocale } from "@/i18n/provider";
import { cn } from "@/lib/utils";

import { KindBadge, StatusBadge } from "./parts";

type Rail =
  "all" | "featured" | "certified" | "review" | "lost" | "unregistered" | { domain: string };

export function MetricCatalog() {
  usePageTabTitle(mt.title());
  const [rail, setRail] = useState<Rail>("all");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<MetricKind | undefined>();
  const [status, setStatus] = useState<MetricStatus | undefined>();
  const [compare, setCompare] = useState<CompareType | undefined>();
  const [valueType, setValueType] = useState<ValueType | undefined>();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setCollapsed((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const domains = useDomains();
  const space = useMetricSpace();

  useEffect(() => setRail("all"), [space]);
  const all = useMetricList({});
  const counts = useMemo(() => {
    const rows = all.data ?? [];
    return {
      all: rows.length,
      featured: rows.filter((m) => m.featured).length,
      certified: rows.filter((m) => m.status === "certified").length,
      review: rows.filter((m) => m.status === "review").length,
      lost: rows.filter((m) => m.lost).length,
    };
  }, [all.data]);
  const filter = {
    q: q.trim() || undefined,
    kind,
    status: rail === "certified" ? "certified" : rail === "review" ? "review" : status,
    domain: typeof rail === "object" ? rail.domain : undefined,
    compare_type: compare,
    value_type: valueType,
    featured: rail === "featured" || undefined,
    lost: rail === "lost" || undefined,
  } as const;
  const list = useMetricList(filter);

  const railButton = (key: Rail, label: string, icon: React.ReactNode, count?: number) => {
    const active = JSON.stringify(key) === JSON.stringify(rail);
    return (
      <button
        type="button"
        data-metric-rail={typeof key === "string" ? key : key.domain}
        onClick={() => setRail(key)}
        className={cn(
          "hover:bg-accent flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
          active && "bg-accent font-medium",
        )}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count !== undefined ? (
          <span className="text-muted-foreground text-xs tabular-nums">{count}</span>
        ) : null}
      </button>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 gap-6" data-metric-catalog>
      <nav className="w-52 shrink-0 space-y-1" aria-label={mt.title()}>
        {railButton("all", mt.allMetrics(), <Gauge className="size-4" />, counts.all)}
        {railButton("featured", mt.featuredMetrics(), <Star className="size-4" />, counts.featured)}
        {railButton(
          "certified",
          mt.standardMetrics(),
          <ShieldCheck className="size-4" />,
          counts.certified,
        )}
        {railButton("review", mt.review(), <ClipboardCheck className="size-4" />, counts.review)}

        {counts.lost > 0 || rail === "lost"
          ? railButton("lost", mt.lost(), <Unlink className="size-4" />, counts.lost)
          : null}
        {railButton("unregistered", mt.unregistered(), <Plus className="size-4" />)}

        {(
          [
            [mt.domains(), domainsOf(domains.data ?? [], space ?? null)],
            [mt.platformDomains(), space ? domainsOf(domains.data ?? [], null) : []],
          ] as const
        ).map(([heading, group], i) =>
          group.length || !i ? (
            <div key={heading} data-metric-domain-group={i ? "platform" : "space"}>
              <div className="text-muted-foreground px-2 pt-4 pb-1 text-xs">{heading}</div>
              {domainTree(group).map(({ root, children }) => (
                <div key={root.id!}>

                  <div className="flex items-center">
                    {children.length ? (
                      <button
                        type="button"
                        aria-label={root.name}
                        aria-expanded={!collapsed.has(root.id!)}
                        data-metric-domain-toggle={root.id!}
                        onClick={() => toggle(root.id!)}
                        className="hover:bg-accent text-muted-foreground shrink-0 rounded p-1"
                      >
                        <ChevronDown
                          className={cn(
                            "size-3.5 transition-transform",
                            collapsed.has(root.id!) && "-rotate-90",
                          )}
                        />
                      </button>
                    ) : (
                      <span className="w-5.5 shrink-0" />
                    )}
                    {railButton(
                      { domain: root.id! },
                      root.name,
                      null,
                      root.count + children.reduce((n, c) => n + c.count, 0),
                    )}
                  </div>
                  {collapsed.has(root.id!) ? null : (
                    <div className="pl-5">
                      {children.map((c) => (
                        <div key={c.id!}>
                          {railButton({ domain: c.id! }, c.name, null, c.count)}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : null,
        )}
        {railButton({ domain: "none" }, mt.noDomain(), null)}
      </nav>

      <div className="min-w-0 flex-1 space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">{mt.title()}</h1>
            <p className="text-muted-foreground text-sm">{mt.subtitle()}</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" asChild>
              <Link href="/metrics/governance">
                <ClipboardCheck /> {mt.governance()}
              </Link>
            </Button>
            <Button onClick={() => setRail("unregistered")}>
              <Plus /> {mt.register()}
            </Button>
          </div>
        </header>

        {rail === "unregistered" ? (
          <Unregistered />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-64">
                <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
                <Input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={mt.searchPlaceholder()}
                  className="pl-8"
                  data-metric-search
                />
              </div>
              <Segmented
                value={kind}
                onChange={setKind}
                options={KINDS.map((k) => [k, kindLabel(k)])}
              />
              {rail === "all" || typeof rail === "object" ? (
                <Segmented
                  value={status}
                  onChange={setStatus}
                  options={STATUS_ORDER.map((s) => [s, statusLabel(s)])}
                  allLabel={mt.allStatus()}
                />
              ) : null}
              <Segmented
                value={compare}
                onChange={setCompare}
                options={COMPARE_TYPES.map((c) => [c, compareLabel(c)])}
                allLabel={mt.allCompare()}
                name="compare"
              />
              <Segmented
                value={valueType}
                onChange={setValueType}
                options={VALUE_TYPES.map((v) => [v, valueTypeLabel(v)])}
                allLabel={mt.allValueTypes()}
                name="value-type"
              />
            </div>
            <MetricTable rows={list.data} loading={list.isLoading} domains={domains.data ?? []} />
          </>
        )}
      </div>
    </div>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
  allLabel = mt.all(),
  name,
}: {
  value: T | undefined;
  onChange: (value: T | undefined) => void;
  options: [T, string][];
  allLabel?: string;
  name?: string;
}) {
  const items: [T | undefined, string][] = [[undefined, allLabel], ...options];
  return (
    <div
      className="bg-muted inline-flex rounded-md p-0.5 text-sm"
      role="radiogroup"
      data-metric-filter={name}
    >
      {items.map(([key, label]) => (
        <button
          key={key ?? "all"}
          type="button"
          role="radio"
          aria-checked={value === key}
          onClick={() => onChange(key)}
          className={cn(
            "rounded px-2.5 py-1",
            value === key ? "bg-background shadow-sm" : "text-muted-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function MetricTable({
  rows,
  loading,
  domains,
}: {
  rows: MetricSummary[] | undefined;
  loading: boolean;
  domains: MetricDomainOut[];
}) {
  const { openPage } = usePageOpeningNavigation();
  const { locale } = useLocale();
  if (loading) return <Skeleton className="h-40 w-full" />;
  if (!rows?.length)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{mt.emptyTitle()}</EmptyTitle>
          <EmptyDescription>{mt.emptyHint()}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{mt.colMetric()}</TableHead>
            <TableHead>{mt.colKind()}</TableHead>
            <TableHead>{mt.colStatus()}</TableHead>
            <TableHead>{mt.colValueType()}</TableHead>
            <TableHead>{mt.colDomain()}</TableHead>
            <TableHead>{mt.colUnit()}</TableHead>
            <TableHead>{mt.colOwner()}</TableHead>
            <TableHead>{mt.colChildren()}</TableHead>
            <TableHead>{mt.colModel()}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((m) => {
            const names = metricNames(m, locale);
            return (
              <TableRow
                key={m.id}
                data-metric-row={m.id}
                className="cursor-pointer"
                onClick={() => openPage(metricHref(m.id))}
              >
                <TableCell>
                  <div className="flex items-center gap-1.5">
                    {m.featured ? (
                      <Star
                        className="size-3.5 shrink-0 fill-amber-400 text-amber-500"
                        aria-label={mt.featured()}
                        data-metric-featured
                      />
                    ) : null}
                    <span
                      className={cn("font-medium", m.status === "deprecated" && "line-through")}
                    >
                      {names.primary}
                    </span>
                    {m.compare_type && m.compare_type !== "normal" ? (
                      <Badge variant="secondary" className="font-normal" data-metric-compare>
                        {compareLabel(m.compare_type)}
                      </Badge>
                    ) : null}
                    {m.alias.length ? (
                      <span className="text-muted-foreground text-xs">{m.alias.join("、")}</span>
                    ) : null}
                  </div>
                  {names.secondary ? (
                    <div className="text-muted-foreground text-xs" data-metric-name-en>
                      {names.secondary}
                    </div>
                  ) : null}
                </TableCell>
                <TableCell>
                  <KindBadge kind={m.kind} />
                </TableCell>
                <TableCell>
                  <StatusBadge status={m.status} />
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {valueTypeLabel(m.value_type ?? "number")}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {domainPath(domains, m.domain_id) || "—"}
                </TableCell>
                <TableCell>{m.unit || "—"}</TableCell>
                <TableCell>
                  <UserRef id={m.owner_id} name={m.owner_name} plain />
                </TableCell>
                <TableCell className="tabular-nums">{m.children || "—"}</TableCell>
                <TableCell className="text-muted-foreground">{m.model_name}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}


function Unregistered() {
  const measures = useUnregistered(true);
  const { register } = useMetricWrites();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const keyOf = (m: UnregisteredMeasure) => `${m.model_id}\u0000${m.member_lineage}`;
  const groups = useMemo(() => {
    const out = new Map<string, UnregisteredMeasure[]>();
    for (const m of measures.data ?? [])
      out.set(m.model_name, [...(out.get(m.model_name) ?? []), m]);
    return [...out.entries()];
  }, [measures.data]);
  if (measures.isLoading) return <Skeleton className="h-40 w-full" />;
  if (!groups.length)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{mt.nothingToRegister()}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  const submit = () => {
    const items = (measures.data ?? [])
      .filter((m) => picked.has(keyOf(m)))
      .map((m) => ({
        model_id: m.model_id,
        member_lineage: m.member_lineage,
        name: m.title,
        name_en: englishTitle(m.title),
        description: m.description,
        unit: m.unit,
      }));
    register.mutate(
      { items, reason: "" },
      {
        onSuccess: (saved) => {
          toast.success(mt.registered(saved.length));
          setPicked(new Set());
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };
  return (
    <div className="space-y-4" data-metric-unregistered>
      <div className="flex items-center justify-between">
        <p className="text-muted-foreground text-sm">{mt.unregisteredHint()}</p>
        <Button disabled={!picked.size || register.isPending} onClick={submit}>
          {mt.registerPicked(picked.size)}
        </Button>
      </div>
      {groups.map(([model, rows]) => (
        <section key={model} className="rounded-lg border">
          <h2 className="border-b px-3 py-2 text-sm font-medium">{model}</h2>
          <ul>
            {rows.map((m) => (
              <li
                key={keyOf(m)}
                className="flex items-center gap-3 border-b px-3 py-2 last:border-0"
              >
                <Checkbox
                  checked={picked.has(keyOf(m))}
                  onCheckedChange={(on) =>
                    setPicked((old) => {
                      const next = new Set(old);
                      if (on) next.add(keyOf(m));
                      else next.delete(keyOf(m));
                      return next;
                    })
                  }
                  aria-label={m.title}
                  data-unregistered={m.member}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm">{m.title}</span>
                  <span className="text-muted-foreground block truncate font-mono text-xs">
                    {m.view}.{m.field}
                  </span>
                </span>
                <KindBadge kind={m.kind} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
