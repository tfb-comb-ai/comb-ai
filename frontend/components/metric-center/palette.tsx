"use client";

import { Gauge, ShieldCheck } from "lucide-react";
import { useDeferredValue } from "react";

import { CommandGroup, CommandItem } from "@/components/ui/command";
import { registerPaletteGroup, type PaletteGroupProps } from "@/lib/palette-groups";
import { metricHref, statusLabel, useMetricList } from "@/lib/metrics";
import { mt } from "@/lib/metric-text";

function MetricGroup({ query, onGo }: PaletteGroupProps) {
  const q = useDeferredValue(query.trim());
  const list = useMetricList({ q });
  const rows = q ? (list.data ?? []).slice(0, 8) : [];
  if (!rows.length) return null;
  return (
    <CommandGroup heading={mt.title()} forceMount>
      {rows.map((m) => (
        <CommandItem
          key={`metric:${m.id}`}
          value={`metric ${m.code} ${m.id} ${m.name}`}
          forceMount
          data-metric-palette={m.id}
          onSelect={() => onGo(metricHref(m.id))}
        >
          {m.status === "certified" ? <ShieldCheck className="text-emerald-600" /> : <Gauge />}
          <span className="min-w-0 flex-1">
            <span className="block truncate">{m.name}</span>
            <span className="text-muted-foreground block truncate text-xs">
              {statusLabel(m.status)} · {m.model_name}
            </span>
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

registerPaletteGroup({ key: "metric-center", order: 20, Group: MetricGroup });
