"use client";






import { UserRef } from "@/components/user-ref";
import { AlertTriangle, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { CodeDiff } from "@/components/code/code-editor";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import { useSpace } from "@/components/space-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UserPicker } from "@/components/user-picker";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSpaceIdentity } from "@/lib/space-hooks";
import { definitionYaml } from "@/lib/code-diff";
import type { MetricDomainNode, MetricSummary } from "@/lib/contracts.gen";
import {
  domainPath,
  domainsOf,
  metricHref,
  useDomains,
  useMetricDefinition,
  useMetricList,
  useMetricWrites,
  peopleKey,
  peopleSearch,
} from "@/lib/metrics";
import { mt } from "@/lib/metric-text";
import { formatDate } from "@/lib/format";

export function MetricGovernance() {
  usePageTabTitle(mt.governance());
  const domains = useDomains();
  const pending = useMetricList({ status: "review" });
  const mine = new Set((domains.data ?? []).filter((d) => d.mine).map((d) => d.id));
  const { me } = useSpaceIdentity();
  const admin = me.data?.role === "admin";
  const rows = (pending.data ?? []).filter((m) => admin || (m.domain_id && mine.has(m.domain_id)));
  return (
    <div className="space-y-4" data-metric-governance>
      <header>
        <h1 className="text-xl font-semibold">{mt.governance()}</h1>
        <p className="text-muted-foreground text-sm">{mt.governanceHint()}</p>
      </header>
      <Flow />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
        <section className="space-y-3">
          <h2 className="text-sm font-medium">{mt.pendingReview(rows.length)}</h2>
          {pending.isLoading ? <Skeleton className="h-32 w-full" /> : null}
          {!pending.isLoading && !rows.length ? (
            <p className="text-muted-foreground rounded-lg border p-4 text-sm">{mt.noPending()}</p>
          ) : null}
          {rows.map((m) => (
            <Review key={m.id} metric={m} path={domainPath(domains.data ?? [], m.domain_id)} />
          ))}
        </section>
        <Domains admin={admin} />
      </div>
    </div>
  );
}

function Flow() {
  const steps = [
    [mt.flowUnregistered(), mt.flowUnregisteredHint()],
    [mt.draft(), mt.flowDraftHint()],
    [mt.standard(), mt.flowCertifiedHint()],
    [mt.review(), mt.flowReviewHint()],
    [mt.deprecated(), mt.flowDeprecatedHint()],
  ];
  return (
    <ol className="flex flex-wrap gap-2 rounded-lg border p-3">
      {steps.map(([title, hint], i) => (
        <li key={title} className="flex items-center gap-2">
          {i ? <span className="text-muted-foreground">→</span> : null}
          <span className="rounded-md border px-3 py-1.5">
            <span className="block text-sm font-medium">{title}</span>
            <span className="text-muted-foreground block text-xs">{hint}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Review({ metric, path }: { metric: MetricSummary; path: string }) {
  const diff = useMetricDefinition(metric.id);
  const { status } = useMetricWrites();
  const act = (to: "certified" | "draft") =>
    status.mutate(
      { id: metric.id, body: { to, note: "" } },
      {
        onSuccess: () =>
          toast.success(to === "certified" ? mt.confirmed() : mt.statusChanged(mt.draft())),
        onError: (error) => toast.error(error.message),
      },
    );
  return (
    <article className="space-y-3 rounded-lg border p-4" data-metric-review={metric.id}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="size-4 text-amber-600" />
          <Link href={metricHref(metric.id)} className="font-medium hover:underline">
            {metric.name}
          </Link>
          {path ? (
            <Badge variant="outline" className="font-normal">
              {path}
            </Badge>
          ) : null}
        </div>
        <span className="text-muted-foreground text-xs">{metric.model_name}</span>
      </div>
      <p className="text-muted-foreground text-sm">
        {diff.data?.certified_at
          ? mt.diffIntro(formatDate(diff.data.certified_at))
          : mt.diffIntroNoDate()}
      </p>
      {diff.data ? (
        diff.data.current ? (
          <div className="overflow-hidden rounded-md border">
            <CodeDiff
              path="definition.yaml"
              label={mt.diffLabel()}
              original={definitionYaml(diff.data.certified ?? {})}
              modified={definitionYaml(diff.data.current)}
              maxHeight="320px"
            />
          </div>
        ) : (
          <p className="text-sm">{mt.lostHint()}</p>
        )
      ) : (
        <Skeleton className="h-24 w-full" />
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => act("certified")} disabled={status.isPending || !diff.data?.current}>
          {mt.confirmReview()}
        </Button>
        <Button variant="outline" onClick={() => act("draft")} disabled={status.isPending}>
          {mt.backToDraft()}
        </Button>
        <Button variant="ghost" asChild>
          <Link href={metricHref(metric.id)}>{mt.openDetail()}</Link>
        </Button>
      </div>
    </article>
  );
}

type Draft = Omit<MetricDomainNode, "certifiers"> & {
  key: string;
  certifiers: string[];
  names: Record<string, string>;
};

function Domains({ admin: tenantAdmin }: { admin: boolean }) {
  const { current } = useSpace();
  const [platform, setPlatform] = useState(false);

  const scope = platform || !current ? null : current.id;
  const admin =
    scope === null ? tenantAdmin : Boolean(current?.permissions.includes("members.manage"));
  const domains = useDomains();
  const { domains: save } = useMetricWrites();
  const [draft, setDraft] = useState<Draft[] | null>(null);

  useEffect(() => setDraft(null), [scope]);
  useEffect(() => {
    if (domains.data && draft === null)
      setDraft(
        domainsOf(domains.data, scope).map((d) => ({
          key: d.id!,
          id: d.id,
          parent_id: d.parent_id,
          name: d.name,
          position: d.position,
          certifiers: d.certifiers,
          names: d.certifier_names,
        })),
      );
  }, [domains.data, draft, scope]);
  if (!draft) return <Skeleton className="h-40 w-full" />;

  const ordered = [
    ...draft
      .filter((d) => !d.parent_id)
      .flatMap((root) => [root, ...draft.filter((d) => root.id && d.parent_id === root.id)]),
    ...draft.filter((d) => d.parent_id && !draft.some((r) => r.id === d.parent_id)),
  ];
  const set = (key: string, patch: Partial<Draft>) =>
    setDraft((old) => old!.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const add = () =>
    setDraft((old) => [
      ...old!,
      {
        key: `new-${Date.now()}`,
        id: null,
        parent_id: null,
        name: "",
        position: old!.length,
        certifiers: [],
        names: {},
      },
    ]);
  const roots = draft.filter((d) => !d.parent_id);
  const submit = () => {

    const ids = new Map(draft.map((d) => [d.key, d.id ?? null]));
    const body = draft
      .filter((d) => d.name.trim())
      .map((d, i) => ({
        id: ids.get(d.key) ?? null,
        parent_id: d.parent_id,
        name: d.name.trim(),
        position: i,
        certifiers: d.certifiers,
      }));
    save.mutate(
      { body: { domains: body }, space: scope },
      {
        onSuccess: (saved) => {
          toast.success(mt.saved());
          setDraft(
            domainsOf(saved, scope).map((d) => ({
              key: d.id!,
              id: d.id,
              parent_id: d.parent_id,
              name: d.name,
              position: d.position,
              certifiers: d.certifiers,
              names: d.certifier_names,
            })),
          );
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };
  return (
    <section
      className="space-y-3 rounded-lg border p-4"
      data-metric-domains={scope === null ? "platform" : "space"}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{mt.domainsAndCertifiers()}</h2>
        {tenantAdmin && current ? (
          <Tabs
            value={platform ? "platform" : "space"}
            onValueChange={(v) => setPlatform(v === "platform")}
          >
            <TabsList>
              <TabsTrigger value="space" data-domain-scope="space">
                {mt.thisSpace()}
              </TabsTrigger>
              <TabsTrigger value="platform" data-domain-scope="platform">
                {mt.platform()}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        ) : null}
      </div>
      <div className="flex justify-end">
        {admin ? (
          <Button size="sm" variant="outline" onClick={add}>
            <Plus /> {mt.addDomain()}
          </Button>
        ) : null}
      </div>
      <p className="text-muted-foreground text-xs">{mt.domainHint()}</p>
      <p className="text-muted-foreground text-xs">{mt.spaceDomainHint()}</p>
      <ul className="space-y-3">
        {ordered.map((d) => (
          <li key={d.key} className="space-y-2 rounded-md border p-2" data-domain={d.name}>
            <div className="flex gap-2">
              <Input
                value={d.name}
                disabled={!admin}
                placeholder={mt.domainName()}
                onChange={(e) => set(d.key, { name: e.target.value })}
              />
              <select
                className="border-input bg-background h-9 w-32 rounded-md border px-2 text-sm"
                disabled={!admin || !d.id}
                value={d.parent_id ?? ""}
                onChange={(e) => set(d.key, { parent_id: e.target.value || null })}
                aria-label={mt.parentDomain()}
              >
                <option value="">{mt.topLevel()}</option>
                {roots
                  .filter((r) => r.id && r.key !== d.key)
                  .map((r) => (
                    <option key={r.key} value={r.id!}>
                      {r.name}
                    </option>
                  ))}
              </select>
              {admin ? (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={mt.remove()}
                  onClick={() => setDraft((old) => old!.filter((x) => x.key !== d.key))}
                >
                  <Trash2 />
                </Button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {d.certifiers.map((u) => (
                <Badge key={u} variant="secondary" className="gap-1 font-normal">
                  <UserRef
                    id={u}
                    name={d.names[u]}
                    space={scope ?? undefined}
                    spacePerms={scope ? current?.permissions : undefined}
                  />
                  {admin ? (
                    <button
                      type="button"
                      aria-label={mt.remove()}
                      onClick={() =>
                        set(d.key, { certifiers: d.certifiers.filter((x) => x !== u) })
                      }
                    >
                      <X className="size-3" />
                    </button>
                  ) : null}
                </Badge>
              ))}
              {!d.certifiers.length ? (
                <span className="text-muted-foreground text-xs">{mt.adminOnly()}</span>
              ) : null}
              {admin ? (
                <AddPerson
                  space={scope}
                  onPick={(id, name) =>
                    d.certifiers.includes(id)
                      ? undefined
                      : set(d.key, {
                          certifiers: [...d.certifiers, id],
                          names: { ...d.names, [id]: name },
                        })
                  }
                />
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {admin ? (
        <Button onClick={submit} disabled={save.isPending} data-metric-domains-save>
          {mt.save()}
        </Button>
      ) : null}
    </section>
  );
}

function AddPerson({
  space,
  onPick,
}: {

  space: string | null;
  onPick: (id: string, name: string) => void;
}) {
  return (
    <UserPicker
      value=""
      search={peopleSearch(space)}
      searchKey={peopleKey(space)}
      onChange={(id, person) => onPick(id, person?.display_name || id)}
      trigger={
        <Button size="xs" variant="outline" data-add-certifier>
          {mt.addCertifier()}
        </Button>
      }
    />
  );
}
