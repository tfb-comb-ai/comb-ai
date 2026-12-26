"use client";

import { AlertTriangle, ShieldCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  domainTree,
  kindLabel,
  statusLabel,
  statusTone,
  type MetricKind,
  type MetricDomainOut,
  type MetricStatus,
} from "@/lib/metrics";
import { mt } from "@/lib/metric-text";
import { cn } from "@/lib/utils";

export function StatusBadge({ status }: { status: MetricStatus }) {
  return (
    <Badge
      variant="outline"
      data-metric-status={status}
      className={cn("gap-1 font-normal", statusTone(status))}
    >
      {status === "certified" ? <ShieldCheck className="size-3" /> : null}
      {status === "review" ? <AlertTriangle className="size-3" /> : null}
      {status === "certified" ? mt.standard() : statusLabel(status)}
    </Badge>
  );
}

export function KindBadge({ kind }: { kind: MetricKind | null | undefined }) {
  return (
    <Badge
      variant="outline"
      className={cn("font-normal", !kind && "border-destructive/40 text-destructive")}
    >
      {kindLabel(kind)}
    </Badge>
  );
}

export function DomainSelect({
  domains,
  value,
  onChange,
  id,
}: {
  domains: MetricDomainOut[];
  value: string | null;
  onChange: (value: string | null) => void;
  id?: string;
}) {
  return (
    <select
      id={id}
      className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">{mt.noDomain()}</option>
      {domainTree(domains).map(({ root, children }) => [
        <option key={root.id!} value={root.id!}>
          {root.name}
        </option>,
        ...children.map((c) => (
          <option key={c.id!} value={c.id!}>
            {`${root.name} / ${c.name}`}
          </option>
        )),
      ])}
    </select>
  );
}
