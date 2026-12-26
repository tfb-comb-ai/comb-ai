"use client";





import { AlertTriangle, ChevronRight, FileCode2, Pencil, ShieldCheck, Star } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { usePageTabTitle } from "@/components/page-tabs-provider";
import { CodeValue } from "@/components/code-value";
import { useSpaceCard } from "@/components/space-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UserPicker } from "@/components/user-picker";
import { UserRef } from "@/components/user-ref";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import { confirmDialog } from "@/lib/confirm";
import type { MetricRef } from "@/lib/contracts.gen";
import { formatAmount, formatDate, formatPercent } from "@/lib/format";
import {
  COMPARE_TYPES,
  compareLabel,
  domainPath,
  kindLabel,
  metricNames,
  metricCodeHref,
  metricHref,
  statusLabel,
  useDomains,
  useMetric,
  useMetricList,
  useMetricRevisions,
  useMetricTrend,
  useMetricUsage,
  useMetricWrites,
  VALUE_TYPES,
  valueTypeLabel,
  domainsOf,
  peopleKey,
  peopleSearch,
  type CompareType,
  type MetricView,
  type MetricStatus,
  type TrendPoint,
  type ValueType,
} from "@/lib/metrics";
import { actingLabel, mt } from "@/lib/metric-text";
import { cn } from "@/lib/utils";

import { DomainSelect, KindBadge, StatusBadge } from "./parts";

export function MetricDetail() {
  const id = useSearchParams().get("id");
  const metric = useMetric(id);
  const domains = useDomains(metric.data ? metric.data.space_id : undefined);
  const { locale } = useLocale();
  const card = useSpaceCard(metric.data?.space_id);
  usePageTabTitle(metric.data ? metricNames(metric.data, locale).primary : undefined);
  if (metric.isLoading) return <Skeleton className="h-64 w-full" />;
  if (metric.error || !metric.data)
    return <p className="text-muted-foreground text-sm">{mt.notFound()}</p>;
  const m = metric.data;
  const path = domainPath(domains.data ?? [], m.domain_id);
  const names = metricNames(m, locale);
  const valueType = m.value_type ?? m.value_type_inferred ?? "number";

  const [certBefore, certAfter] = mt
    .certifiedOn(formatDate(m.certified_at), "\u0001")
    .split("\u0001");
  return (
    <div className="space-y-4" data-metric-detail={m.id}>
      <nav className="text-muted-foreground flex items-center gap-1 text-sm">
        <Link href="/metrics" className="hover:text-foreground">
          {mt.title()}
        </Link>
        {path ? (
          <>
            <ChevronRight className="size-3.5" /> {path}
          </>
        ) : null}
      </nav>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold">{names.primary}</h1>
            {m.featured ? (
              <Badge
                variant="outline"
                className="gap-1 border-amber-500/40 font-normal text-amber-700 dark:text-amber-400"
                data-metric-featured
              >
                <Star className="size-3 fill-amber-400 text-amber-500" /> {mt.featured()}
              </Badge>
            ) : null}
            <StatusBadge status={m.status} />
            {m.code_managed ? (
              <Badge variant="outline" className="gap-1 font-normal" data-metric-code-managed>
                <FileCode2 className="size-3" /> {mt.codeManaged()}
              </Badge>
            ) : null}
            <KindBadge kind={m.kind} />
            {(m.additivity ?? m.additivity_inferred) ? (
              <Badge variant="outline" className="font-normal">
                {additivityLabel(m.additivity ?? m.additivity_inferred)}
              </Badge>
            ) : null}
          </div>
          {names.secondary ? (
            <p className="text-muted-foreground text-base" data-metric-name-en>
              {names.secondary}
            </p>
          ) : null}
          <p className="text-muted-foreground text-sm">
            {m.alias.length ? `${mt.alias()}：${m.alias.join("、")} · ` : ""}
            {mt.code()} <CodeValue code={m.code || m.id} />
            {m.certified_at ? (
              <>
                {" · "}
                {certBefore}
                <UserRef id={m.certified_by} name={m.certified_by_name} {...card} />
                {certAfter}
              </>
            ) : null}
          </p>
        </div>
        <Actions metric={m} />
      </header>

      {m.lost ? (
        <Warning>{m.lost_reason === "model" ? mt.lostModelHint() : mt.lostHint()}</Warning>
      ) : null}
      {!m.lost && m.fingerprint_changed ? <Warning>{mt.changedHint()}</Warning> : null}
      {m.status === "deprecated" && m.replaced_by ? (
        <Warning>
          {mt.replacedBy()}{" "}
          <Link className="underline" href={metricHref(m.replaced_by)}>
            {m.replaced_by}
          </Link>
        </Warning>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <Card title={mt.definitionCard()}>
            <Field label={mt.businessDefinition()} text={m.description} />
            <Field label={mt.statDefinition()} text={m.definition} />
            <div className="space-y-1">
              <div className="text-muted-foreground text-xs">{mt.formulaLabel()}</div>
              <div className="bg-muted rounded-md px-3 py-2 font-mono text-sm" data-metric-formula>
                {m.formula || "—"}
              </div>
              {m.kind === "custom" ? (
                <p className="text-muted-foreground text-xs">{mt.customHint()}</p>
              ) : null}
            </div>
            <Field label={mt.usageNotes()} text={m.usage_notes} />
            <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
              <div className="space-y-0.5" data-metric-compare-meta>
                <div className="text-muted-foreground text-xs">{mt.compareType()}</div>
                <div>
                  {compareLabel(m.compare_type ?? "normal")}
                  {m.compare_type !== "normal" && m.base_metric_id ? (
                    <>
                      {" · "}
                      <Link className="underline" href={metricHref(m.base_metric_id)}>
                        {m.base_metric_name || m.base_metric_id}
                      </Link>
                    </>
                  ) : null}
                </div>
              </div>
              <Meta label={mt.valueType()} value={valueTypeLabel(valueType)} />
              <Meta label={mt.unit()} value={m.unit || "—"} />
              <Meta
                label={mt.owner()}
                value={<UserRef id={m.owner_id} name={m.owner_name} {...card} />}
              />
              <Meta
                label={mt.techOwner()}
                value={<UserRef id={m.tech_owner_id} name={m.tech_owner_name} {...card} />}
              />
              <Meta label={mt.sensitivity()} value={sensitivityLabel(m.sensitivity)} />
            </div>
            <OwnerLine metric={m} />
          </Card>
          <Lineage metric={m} />
          <Dimensions metric={m} />
          <Usage id={m.id} />
          <Revisions id={m.id} />
        </div>
        <div className="space-y-4">
          <Trend metric={m} />
          <Tree metric={m} />
        </div>
      </div>
    </div>
  );
}

function Card({
  title,
  extra,
  children,
}: {
  title: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

function Field({ label, text }: { label: string; text: string }) {
  return (
    <div className="space-y-1">
      <div className="text-muted-foreground text-xs">{label}</div>
      <p className="text-sm whitespace-pre-wrap">{text || "—"}</p>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className="text-muted-foreground text-xs">{label}</div>
      <div>{value}</div>
    </div>
  );
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
      <AlertTriangle className="size-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

const additivityLabel = (a: string | null | undefined) =>
  a === "additive" ? mt.additive() : a === "semi" ? mt.semiAdditive() : mt.nonAdditive();

const sensitivityLabel = (s: string) =>
  s === "public"
    ? mt.sensPublic()
    : s === "confidential"
      ? mt.sensConfidential()
      : mt.sensInternal();



function Actions({ metric }: { metric: MetricView }) {
  const { status, feature } = useMetricWrites();
  const [editing, setEditing] = useState(false);
  const toggleFeatured = () =>
    feature.mutate(
      { id: metric.id, body: { featured: !metric.featured, note: "" } },
      {
        onSuccess: (saved) => toast.success(saved.featured ? mt.featuredOn() : mt.featuredOff()),
        onError: (error) => toast.error(error.message),
      },
    );
  const [deprecating, setDeprecating] = useState(false);
  const change = async (to: MetricStatus, title: string) => {
    const description = mt.statusConfirm(statusLabel(to));
    if (!(await confirmDialog({ title, description, confirmLabel: title }))) return;
    status.mutate(
      { id: metric.id, body: { to, note: "" } },
      {
        onSuccess: () => toast.success(mt.statusChanged(statusLabel(to))),
        onError: (error) => toast.error(error.message),
      },
    );
  };
  const buttons: ReactNode[] = [];
  if (metric.can_certify) {
    if (metric.status === "draft")
      buttons.push(
        <Button
          key="c"
          onClick={() => change("certified", mt.certify())}
          data-metric-action="certify"
        >
          <ShieldCheck /> {mt.certify()}
        </Button>,
      );
    if (metric.status === "review")
      buttons.push(
        <Button
          key="r"
          onClick={() => change("certified", mt.confirmReview())}
          data-metric-action="confirm"
        >
          <ShieldCheck /> {mt.confirmReview()}
        </Button>,
      );
    if (metric.status === "certified" || metric.status === "review")
      buttons.push(
        <Button key="d" variant="outline" onClick={() => change("draft", mt.downgrade())}>
          {mt.downgrade()}
        </Button>,
      );
    if (metric.featured || metric.status === "certified" || metric.status === "review")
      buttons.push(
        <Button
          key="f"
          variant="outline"
          onClick={toggleFeatured}
          disabled={feature.isPending}
          title={mt.featuredHint()}
          data-metric-action="featured"
        >
          <Star className={cn(metric.featured && "fill-amber-400 text-amber-500")} />
          {metric.featured ? mt.unmarkFeatured() : mt.markFeatured()}
        </Button>,
      );
    if (metric.status === "deprecated")
      buttons.push(
        <Button key="u" variant="outline" onClick={() => change("draft", mt.restore())}>
          {mt.restore()}
        </Button>,
      );
    else
      buttons.push(
        <Button key="x" variant="outline" onClick={() => setDeprecating(true)}>
          {mt.deprecate()}
        </Button>,
      );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {metric.can_edit && !metric.code_managed ? (
        <Button variant="outline" onClick={() => setEditing(true)} data-metric-action="edit">
          <Pencil /> {mt.editDefinition()}
        </Button>
      ) : null}
      {metric.binding?.space_id ? (

        <Button variant="outline" asChild data-metric-action="code">
          <Link href={metricCodeHref(metric.model_id)}>
            <FileCode2 /> {mt.codeEdit()}
          </Link>
        </Button>
      ) : null}
      {buttons}
      {editing ? <EditDialog metric={metric} onClose={() => setEditing(false)} /> : null}
      {deprecating ? (
        <DeprecateDialog metric={metric} onClose={() => setDeprecating(false)} />
      ) : null}
    </div>
  );
}

function DeprecateDialog({ metric, onClose }: { metric: MetricView; onClose: () => void }) {
  const { status } = useMetricWrites();
  const others = useMetricList({ status: "certified" });
  const [replacement, setReplacement] = useState("");
  const [note, setNote] = useState("");
  const submit = () =>
    status.mutate(
      {
        id: metric.id,
        body: { to: "deprecated", note, replaced_by: replacement || null },
      },
      {
        onSuccess: () => {
          toast.success(mt.statusChanged(mt.deprecated()));
          onClose();
        },
        onError: (error) => toast.error(error.message),
      },
    );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{mt.deprecate()}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Label htmlFor="metric-replacement">{mt.replacement()}</Label>
          <select
            id="metric-replacement"
            className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
          >
            <option value="">{mt.noReplacement()}</option>
            {(others.data ?? [])
              .filter((o) => o.id !== metric.id)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
          </select>
          <Label htmlFor="metric-note">{mt.note()}</Label>
          <Input id="metric-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {mt.cancel()}
          </Button>
          <Button variant="destructive" onClick={submit} disabled={status.isPending}>
            {mt.deprecate()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


function OwnerLine({ metric }: { metric: MetricView }) {
  const [open, setOpen] = useState(false);
  const card = useSpaceCard(metric.space_id);
  if (!metric.owner_left && !metric.can_handover) return null;
  const ids = metric.effective_owner_ids ?? [];

  const [actingBefore, actingAfter] = mt.actingBy("\u0001", actingLabel(metric)).split("\u0001");
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-metric-owner-line>
      {metric.owner_left ? (
        <span className="text-amber-700 dark:text-amber-400" data-metric-owner-left>
          <AlertTriangle className="mr-1 inline size-4 align-text-bottom" />
          {mt.ownerLeft()}
          {ids.length > 0 && metric.acting_level ? (
            <>
              {" · "}
              {actingBefore}
              {ids.map((id, index) => (
                <Fragment key={id}>
                  {index > 0 && "、"}
                  <UserRef id={id} name={metric.effective_owner_names?.[id]} {...card} />
                </Fragment>
              ))}
              {actingAfter}
            </>
          ) : null}
        </span>
      ) : null}
      {metric.can_handover ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setOpen(true)}
          data-metric-action="handover"
        >
          {mt.handover()}
        </Button>
      ) : null}
      {open ? <HandoverDialog metric={metric} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

function HandoverDialog({ metric, onClose }: { metric: MetricView; onClose: () => void }) {
  const { handover } = useMetricWrites();
  const [owner, setOwner] = useState<{ id: string | null; name: string }>({ id: null, name: "" });
  const [note, setNote] = useState("");
  const submit = () => {
    if (!owner.id) return;
    handover.mutate(
      { id: metric.id, body: { owner_id: owner.id, note } },
      {
        onSuccess: () => {
          toast.success(mt.handedOver());
          onClose();
        },
        onError: (error) => toast.error(error.message),
      },
    );
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{mt.handover()}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Label htmlFor="metric-new-owner">{mt.newOwner()}</Label>
          <PersonPicker
            id="metric-new-owner"
            value={owner.id}
            name={owner.name}
            space={metric.space_id ?? null}
            onChange={(id, name) => setOwner({ id, name })}
          />
          {metric.space_id ? (
            <p className="text-muted-foreground text-xs">{mt.spaceMembersOnly()}</p>
          ) : null}
          <Label htmlFor="metric-handover-note">{mt.note()}</Label>
          <Input id="metric-handover-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {mt.cancel()}
          </Button>
          <Button onClick={submit} disabled={!owner.id || handover.isPending}>
            {mt.handover()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PersonPicker({
  value,
  name,
  onChange,
  id,
  space,
}: {
  value: string | null;
  name: string;
  onChange: (id: string | null, name: string) => void;
  id: string;

  space: string | null;
}) {
  return (
    <UserPicker
      id={id}
      value={value ?? ""}
      known={value ? [{ user_id: value, display_name: name || value }] : []}
      search={peopleSearch(space)}
      searchKey={peopleKey(space)}
      placeholder={mt.searchPeople()}
      onChange={(next, person) => onChange(next, person?.display_name || next)}
    />
  );
}

function EditDialog({ metric, onClose }: { metric: MetricView; onClose: () => void }) {
  const { patch } = useMetricWrites();
  const domains = useDomains(metric.space_id);
  const sameScope = (space: string | null) => space === null || space === metric.space_id;
  const allBases = useMetricList({ compare_type: "normal" });

  const bases = { ...allBases, data: allBases.data?.filter((b) => sameScope(b.space_id ?? null)) };
  const [form, setForm] = useState({
    name: metric.name,
    name_en: metric.name_en ?? "",
    compare_type: (metric.compare_type ?? "normal") as CompareType,
    base_metric_id: metric.base_metric_id ?? null,
    value_type: (metric.value_type ?? null) as ValueType | null,
    alias: metric.alias.join("、"),
    description: metric.description,
    definition: metric.definition,
    usage_notes: metric.usage_notes,
    unit: metric.unit,
    sensitivity: metric.sensitivity,
    domain_id: metric.domain_id ?? null,
    owner_id: metric.owner_id,
    owner_name: metric.owner_name,
    tech_owner_id: metric.tech_owner_id ?? null,
    tech_owner_name: metric.tech_owner_name,
    reason: "",
  });
  const set = (patch: Partial<typeof form>) => setForm((old) => ({ ...old, ...patch }));
  const submit = () =>
    patch.mutate(
      {
        id: metric.id,
        body: {
          name: form.name,
          name_en: form.name_en.trim(),
          compare_type: form.compare_type,
          base_metric_id: form.compare_type === "normal" ? null : form.base_metric_id,
          value_type: form.value_type,
          alias: form.alias
            .split(/[、,，]/)
            .map((a) => a.trim())
            .filter(Boolean),
          description: form.description,
          definition: form.definition,
          usage_notes: form.usage_notes,
          unit: form.unit,
          sensitivity: form.sensitivity,
          domain_id: form.domain_id,
          owner_id: form.owner_id,
          tech_owner_id: form.tech_owner_id,
          reason: form.reason,
        },
      },
      {
        onSuccess: () => {
          toast.success(mt.saved());
          onClose();
        },
        onError: (error) => toast.error(error.message),
      },
    );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{mt.editDefinition()}</DialogTitle>
        </DialogHeader>
        <div className="grid max-h-[65vh] gap-3 overflow-auto pr-1 sm:grid-cols-2" data-metric-form>
          <Row label={mt.name()} id="mf-name">
            <Input id="mf-name" value={form.name} onChange={(e) => set({ name: e.target.value })} />
          </Row>
          <Row label={mt.nameEn()} id="mf-name-en">
            <Input
              id="mf-name-en"
              value={form.name_en}
              placeholder={mt.nameEnHint()}
              onChange={(e) => set({ name_en: e.target.value })}
            />
          </Row>
          <Row label={mt.alias()} id="mf-alias">
            <Input
              id="mf-alias"
              value={form.alias}
              onChange={(e) => set({ alias: e.target.value })}
            />
          </Row>
          <Row label={mt.businessDefinition()} id="mf-desc" wide>
            <Textarea
              id="mf-desc"
              value={form.description}
              onChange={(e) => set({ description: e.target.value })}
            />
          </Row>
          <Row label={mt.statDefinition()} id="mf-def" wide>
            <Textarea
              id="mf-def"
              value={form.definition}
              onChange={(e) => set({ definition: e.target.value })}
            />
          </Row>
          <Row label={mt.usageNotes()} id="mf-usage" wide>
            <Textarea
              id="mf-usage"
              value={form.usage_notes}
              onChange={(e) => set({ usage_notes: e.target.value })}
            />
          </Row>
          <Row label={mt.compareType()} id="mf-compare">
            <select
              id="mf-compare"
              className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
              value={form.compare_type}
              onChange={(e) => set({ compare_type: e.target.value as CompareType })}
            >
              {COMPARE_TYPES.map((c) => (
                <option key={c} value={c}>
                  {compareLabel(c)}
                </option>
              ))}
            </select>
          </Row>
          <Row label={mt.baseMetric()} id="mf-base">
            <select
              id="mf-base"
              className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm disabled:opacity-50"
              value={form.base_metric_id ?? ""}
              disabled={form.compare_type === "normal"}
              onChange={(e) => set({ base_metric_id: e.target.value || null })}
            >
              <option value="">{mt.pickBaseMetric()}</option>
              {(bases.data ?? [])
                .filter((b) => b.id !== metric.id)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name_en ? mt.compareOf(b.name, b.name_en) : b.name}
                  </option>
                ))}
            </select>
          </Row>
          <Row label={mt.valueType()} id="mf-value-type">
            <select
              id="mf-value-type"
              className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
              value={form.value_type ?? ""}
              onChange={(e) => set({ value_type: (e.target.value || null) as ValueType | null })}
            >
              <option value="">
                {mt.valueAuto(valueTypeLabel(metric.value_type_inferred ?? "number"))}
              </option>
              {VALUE_TYPES.map((v) => (
                <option key={v} value={v}>
                  {valueTypeLabel(v)}
                </option>
              ))}
            </select>
          </Row>
          <Row label={mt.unit()} id="mf-unit">
            <Input id="mf-unit" value={form.unit} onChange={(e) => set({ unit: e.target.value })} />
          </Row>
          <Row label={mt.sensitivity()} id="mf-sens">
            <select
              id="mf-sens"
              className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
              value={form.sensitivity}
              onChange={(e) => set({ sensitivity: e.target.value as typeof form.sensitivity })}
            >
              <option value="public">{mt.sensPublic()}</option>
              <option value="internal">{mt.sensInternal()}</option>
              <option value="confidential">{mt.sensConfidential()}</option>
            </select>
          </Row>
          <Row label={mt.domain()} id="mf-domain">
            <DomainSelect
              id="mf-domain"
              domains={domainsOf(domains.data ?? [], metric.space_id)}
              value={form.domain_id}
              onChange={(domain_id) => set({ domain_id })}
            />
          </Row>
          <Row label={mt.owner()} id="mf-owner">
            <PersonPicker
              id="mf-owner"
              value={form.owner_id}
              name={form.owner_name}
              space={metric.space_id}
              onChange={(id, name) => set({ owner_id: id ?? "", owner_name: name })}
            />
          </Row>
          <Row label={mt.techOwner()} id="mf-tech">
            <PersonPicker
              id="mf-tech"
              value={form.tech_owner_id}
              name={form.tech_owner_name}
              space={metric.space_id}
              onChange={(id, name) => set({ tech_owner_id: id, tech_owner_name: name })}
            />
          </Row>
          <Row label={mt.reason()} id="mf-reason" wide>
            <Input
              id="mf-reason"
              value={form.reason}
              onChange={(e) => set({ reason: e.target.value })}
            />
          </Row>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {mt.cancel()}
          </Button>
          <Button
            onClick={submit}
            disabled={
              patch.isPending ||
              !form.name.trim() ||
              (form.compare_type !== "normal" && !form.base_metric_id)
            }
          >
            {mt.save()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({
  label,
  id,
  wide,
  children,
}: {
  label: string;
  id: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("space-y-1", wide && "sm:col-span-2")}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}



function Lineage({ metric }: { metric: MetricView }) {
  const b = metric.binding;
  if (!b) return null;
  const steps: [string, string, string][] = [
    [mt.stepSource(), b.source_label || "—", String(b.source.table_id ?? b.source.table ?? "")],
    [mt.stepModel(), b.model_name, b.cube],
    [mt.stepView(), b.view ?? "—", b.view && b.field ? `${b.view}.${b.field}` : ""],
    [mt.stepMetric(), metric.name, ""],
  ];
  return (
    <Card title={mt.lineage()}>
      <div className="flex flex-wrap items-center gap-2" data-metric-lineage>
        {steps.map(([kind, name, sub], i) => (
          <div key={kind} className="flex items-center gap-2">
            {i ? <ChevronRight className="text-muted-foreground size-4" /> : null}
            <div
              className={cn("rounded-md border px-3 py-2", i === steps.length - 1 && "bg-accent")}
            >
              <div className="text-muted-foreground text-xs">{kind}</div>
              <div className="text-sm">{name}</div>
              {sub ? <div className="text-muted-foreground font-mono text-xs">{sub}</div> : null}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}


function Dimensions({ metric }: { metric: MetricView }) {
  const dims = metric.dimensions ?? [];
  if (!dims.length) return null;
  const groups = (available: boolean) => {
    const out = new Map<string, typeof dims>();
    for (const d of dims.filter((x) => x.available === available)) {
      out.set(d.group, [...(out.get(d.group) ?? []), d]);
    }
    return [...out];
  };
  const section = (label: string, available: boolean) => {
    const list = groups(available);
    if (!list.length) return null;
    return (
      <div className="space-y-2" data-metric-dimensions={available ? "yes" : "no"}>
        <div className="text-muted-foreground text-xs">{label}</div>
        {list.map(([group, items]) => (
          <div key={group} className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="text-muted-foreground mr-1 text-xs">{group}</span>
            {items.map((d) => (
              <Badge
                key={d.field}
                variant={available ? "secondary" : "outline"}
                className={cn(!available && "text-muted-foreground line-through")}
                title={d.field}
              >
                {d.title}
              </Badge>
            ))}
          </div>
        ))}
      </div>
    );
  };
  return (
    <Card title={mt.dimensions()}>
      {section(mt.canDrill(), true)}
      {section(mt.cannotDrill(), false)}
    </Card>
  );
}

function Usage({ id }: { id: string }) {
  const usage = useMetricUsage(id);
  const reports = usage.data?.reports ?? [];
  return (
    <Card
      title={mt.usedBy()}
      extra={<Badge variant="secondary">{mt.reportCount(reports.length)}</Badge>}
    >
      {reports.length ? (
        <ul className="divide-y text-sm" data-metric-usage>
          {reports.map((r) => (
            <li key={r.id} className="flex justify-between py-2">
              <Link
                href={`/reports/library?file=${encodeURIComponent(r.id)}&space=${r.space_id}`}
                className="hover:underline"
              >
                {r.name}
              </Link>
              <span className="text-muted-foreground">{mt.chartCount(r.charts)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">{mt.noUsage()}</p>
      )}
      {usage.data?.hidden ? (
        <p className="text-muted-foreground text-xs">{mt.hiddenReports(usage.data.hidden)}</p>
      ) : null}
    </Card>
  );
}

function Revisions({ id }: { id: string }) {
  const revisions = useMetricRevisions(id);
  if (!revisions.data?.length) return null;
  return (
    <Card title={mt.history()}>
      <ul className="space-y-1 text-sm">
        {revisions.data.slice(0, 8).map((r) => (
          <li key={r.id} className="flex gap-3">
            <span className="text-muted-foreground w-24 shrink-0">{formatDate(r.occurred_at)}</span>
            <span>
              {r.action === "status"
                ? mt.historyStatus(statusLabel(String(r.snapshot.status) as MetricStatus))
                : r.action === "create"
                  ? mt.historyCreate()
                  : mt.historyUpdate()}
              {r.reason ? <span className="text-muted-foreground">（{r.reason}）</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}



function Trend({ metric }: { metric: MetricView }) {
  const trend = useMetricTrend(metric);
  const percent = metric.binding?.format === "percent";
  const fmt = (v: string | null) => (percent ? formatPercent(v) : formatAmount(v));
  const points = (trend.data ?? []).filter((p) => p.value !== null);
  const last = points.at(-1);
  return (
    <Card
      title={mt.trend()}
      extra={<span className="text-muted-foreground text-xs">{mt.yourScope()}</span>}
    >
      {trend.isLoading ? (
        <Skeleton className="h-28 w-full" />
      ) : trend.error ? (
        <p className="text-muted-foreground text-sm">{mt.noAccess()}</p>
      ) : !points.length ? (
        <p className="text-muted-foreground text-sm">{mt.noTrend()}</p>
      ) : (
        <>
          <div className="text-2xl font-semibold tabular-nums" data-metric-trend-last>
            {fmt(last!.value)}
            {metric.unit && !percent ? (
              <span className="ml-1 text-sm font-normal">{metric.unit}</span>
            ) : null}
            <span className="text-muted-foreground ml-2 text-xs font-normal">{last!.month}</span>
          </div>
          <Sparkline points={points} />
        </>
      )}
    </Card>
  );
}


function Sparkline({ points }: { points: TrendPoint[] }) {
  const values = points.map((p) => Number(p.value));
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const w = 320;
  const h = 80;
  const xy = values.map((v, i) => [
    points.length === 1 ? w / 2 : (i / (points.length - 1)) * w,
    h - 4 - ((v - min) / span) * (h - 8),
  ]);
  const line = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-24 w-full text-[var(--chart-1)]"
      role="img"
      aria-label={mt.trend()}
    >
      <polygon points={`0,${h} ${line} ${w},${h}`} className="fill-current opacity-15" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth={2} />
    </svg>
  );
}

function Tree({ metric }: { metric: MetricView }) {
  const node = (ref: MetricRef | null, label: string, current = false) => (
    <div
      key={ref?.member ?? "self"}
      className={cn(
        "flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-sm",
        current && "border-primary",
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            ref?.status === "certified" || (current && metric.status === "certified")
              ? "bg-emerald-600"
              : ref?.status === "review"
                ? "bg-amber-500"
                : "bg-muted-foreground/50",
          )}
        />
        {ref?.metric_id ? (
          <Link href={metricHref(ref.metric_id)} className="truncate hover:underline">
            {label}
          </Link>
        ) : (
          <span className="truncate">{label}</span>
        )}
      </span>
      <Badge variant="outline" className="font-normal">
        {kindLabel(current ? metric.kind : ref?.kind)}
      </Badge>
    </div>
  );
  return (
    <Card title={mt.metricTree()}>
      <p className="text-muted-foreground text-xs">{mt.treeHint()}</p>
      {metric.parents.length ? (
        <div className="space-y-1.5">
          <div className="text-muted-foreground text-xs">{mt.parents()}</div>
          {metric.parents.map((p) => node(p, p.name ?? p.title))}
        </div>
      ) : null}
      {node(null, metric.name, true)}
      {metric.children.length ? (
        <div className="space-y-1.5 pl-4">
          <div className="text-muted-foreground text-xs">{mt.children()}</div>
          {metric.children.map((c) => node(c, c.name ?? c.title))}
        </div>
      ) : null}
    </Card>
  );
}
