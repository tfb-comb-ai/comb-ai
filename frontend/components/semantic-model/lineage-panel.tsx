"use client";

import { useRef, useState } from "react";

import { Switch } from "@/components/animate-ui/components/radix/switch";
import { t } from "@/lib/model-editor-text";
import {
  collapsePassthrough,
  LINEAGE_FLAGS,
  type Lineage,
  type LineageFlag,
} from "@/lib/semantic-lineage";
import { cn } from "@/lib/utils";

import { FLAG_STYLE, flagLabel, LineageGraph, type LineageGraphHandle } from "./lineage-graph";






export function LineagePanel({ lineage: full }: { lineage: Lineage | null }) {
  const [onlyLogic, setOnlyLogic] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const cycle = useRef<{ flag: LineageFlag; index: number } | null>(null);
  const graph = useRef<LineageGraphHandle | null>(null);
  const lineage = full && onlyLogic ? collapsePassthrough(full) : full;
  const detail = lineage?.nodes.find((node) => node.id === picked);


  function jump(flag: LineageFlag) {
    const ids = (lineage?.nodes ?? []).filter((n) => n.flags.includes(flag)).map((n) => n.id);
    const edges = (lineage?.edges ?? []).filter((e) => e.flags.includes(flag));
    const targets = [...ids.map((id) => [id]), ...edges.map((e) => [e.source, e.target])];
    if (!targets.length) return;
    const index = cycle.current?.flag === flag ? (cycle.current.index + 1) % targets.length : 0;
    cycle.current = { flag, index };
    graph.current?.focus(targets[index]);
    if (targets[index].length === 1) setPicked(targets[index][0]);
  }

  return (
    <section
      aria-label={t.lineageTitle()}
      className="flex h-full min-h-[24rem] flex-col rounded-md border"
    >
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
        <strong>{t.lineageTitle()}</strong>
        {lineage ? (
          <>
            <span className="text-muted-foreground">{t.passesThrough()}</span>
            {LINEAGE_FLAGS.map((flag) => (
              <button
                key={flag}
                type="button"
                disabled={!lineage.counts[flag]}
                className={cn("rounded border px-1.5 py-0.5 disabled:opacity-40", FLAG_STYLE[flag])}
                onClick={() => jump(flag)}
              >
                {t.flagCount(lineage.counts[flag], flagLabel(flag))}
              </button>
            ))}
            <label className="ml-auto flex items-center gap-1.5">
              <Switch size="sm" checked={onlyLogic} onCheckedChange={setOnlyLogic} />
              {t.onlyLogic()}
            </label>
          </>
        ) : null}
      </div>
      <p className="text-muted-foreground border-b px-3 py-1 text-[11px]">{t.rowPolicyNote()}</p>
      <div className="relative min-h-0 flex-1">
        {lineage && lineage.nodes.length ? (
          <LineageGraph ref={graph} lineage={lineage} selected={picked} onSelect={setPicked} />
        ) : (
          <p className="text-muted-foreground p-4 text-xs">{t.emptyLineage()}</p>
        )}
      </div>

      <div className="border-t px-3 py-2 text-xs">
        {detail ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <strong className="truncate">{detail.label}</strong>
              <span className="text-muted-foreground">{t.stepKind(detail.kind)}</span>
              {detail.flags.map((flag) => (
                <span key={flag} className={cn("rounded border px-1", FLAG_STYLE[flag])}>
                  {flagLabel(flag)}
                </span>
              ))}
            </div>
            {detail.sublabel ? (
              <p className="text-muted-foreground font-mono break-all">{detail.sublabel}</p>
            ) : null}
            {detail.expression ? (
              <p>
                <span className="text-muted-foreground">{t.expression()}</span>{" "}
                <code className="break-all">{detail.expression}</code>
              </p>
            ) : null}
            {detail.sql && detail.sql !== detail.expression ? (
              <p>
                <span className="text-muted-foreground">SQL</span>{" "}
                <code className="break-all">{detail.sql}</code>
              </p>
            ) : null}
            {detail.filters?.map((filter) => (
              <p key={filter}>
                <span className="text-muted-foreground">{t.filterCondition()}</span>{" "}
                <code className="break-all">{filter}</code>
              </p>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">{t.pickStep()}</p>
        )}
      </div>
    </section>
  );
}
