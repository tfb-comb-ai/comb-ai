"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";

import { RefreshCw } from "@/components/icons/animated";
import { HelpTip } from "@/components/help-tip";
import { Reveal } from "@/components/motion";
import type { PreviewHost } from "@/components/semantic-model/trial-query";
import { KindIcon } from "@/components/semantic-model/view-kinds";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { NativeQueryResult, SemanticModelDraft } from "@/lib/contracts.gen";
import { formatAmount, formatPercent } from "@/lib/format";
import { t } from "@/lib/model-editor-text";
import { cubes, objects, type NativeObject } from "@/lib/semantic-model";
import { previewModel, previewQuery } from "@/lib/semantic-model-code";
import { cn } from "@/lib/utils";

const TOTALS = "__totals";
const DETAIL = "__detail";
const LIMIT = 100;

export type TrialMember = { name: string; label: string; percent?: boolean; hidden?: boolean };
const labelOf = (m: TrialMember) => m.label;


export function cubeTrialMembers(draft: SemanticModelDraft, cube: string) {
  const owner = cubes(draft).find((c) => c.name === cube);
  const of = (list: NativeObject[]): TrialMember[] =>
    list.map((m) => ({
      name: String(m.name),
      label: String(m.title || m.name),
      percent: m.format === "percent",
      hidden: m.public === false,
    }));
  return { dimensions: of(objects(owner?.dimensions)), measures: of(objects(owner?.measures)) };
}








export function TableTrial({
  id,
  spaceId,
  view,
  cube,
  dimensions,
  measures,
  host,
}: {
  id: string;
  spaceId: string;

  view: string;

  cube?: string;
  dimensions: TrialMember[];
  measures: TrialMember[];
  host: PreviewHost;
}) {
  const [open, setOpen] = useState(true);
  const [group, setGroup] = useState(TOTALS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shown, setShown] = useState<{
    key: string;
    group: string;
    dimensions: TrialMember[];
    measures: TrialMember[];
    result: NativeQueryResult;
  }>();
  const stale = !!shown && (host.dirty || shown.key !== host.key);

  const round = useRef(0);

  async function run(by: string, more = false) {
    const mine = ++round.current;
    setBusy(true);
    setError("");
    try {
      const saved = await host.prepare();
      if (!saved || mine !== round.current) return;
      const model = await previewModel(spaceId, saved.change, id, cube);
      const by_ =
        by === TOTALS ? [] : by === DETAIL ? dimensions : dimensions.filter((d) => d.name === by);
      const name = (m: TrialMember) => `${view}.${m.name}`;

      const cursor = more && shown?.key === saved.key ? shown.result.next_cursor : undefined;
      const result = await previewQuery(spaceId, saved.change, {
        artifact_id: model.artifact_id,
        model_id: id,
        view,
        query: {
          measures: measures.map(name),
          dimensions: by_.map(name),
          segments: [],
          filters: [],
          order: [],
          timeDimensions: [],
          limit: LIMIT,
        },
        ...(cursor ? { cursor } : {}),
      });
      if (mine !== round.current) return;
      setShown({
        key: saved.key,
        group: by,
        dimensions: by_,
        measures,
        result: cursor ? { ...result, data: [...shown!.result.data, ...result.data] } : result,
      });
    } catch (e) {

      if (mine === round.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === round.current) setBusy(false);
    }
  }

  useEffect(() => {
    if (host.canPreview && (measures.length || dimensions.length))
      void run(measures.length ? TOTALS : DETAIL);

  }, [view]);

  if (!host.canPreview) return null;
  const cell = (m: TrialMember, row: Record<string, unknown>, measure: boolean) => {
    const value = row[`${view}.${m.name}`];
    if (value === null || value === undefined) return "—";

    if (!measure)
      return String(value)
        .replace(/^(\d{4}-\d{2}-\d{2})T00:00:00(\.0+)?$/, "$1")
        .replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d+)?$/, "$1 $2");
    if (m.percent) return formatPercent(String(value));

    const decimals = String(value).split(".")[1]?.length ?? 0;
    return formatAmount(String(value), { scale: decimals > 6 ? 6 : null });
  };
  const rows = shown?.result.data ?? [];
  const totals = shown?.group === TOTALS;
  return (
    <section data-slot="table-trial" className="bg-muted/30 border-b px-4 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          className="flex items-center gap-1 text-xs font-medium"
          aria-expanded={open}
          aria-label={open ? t.trialCollapse() : t.trialExpand()}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
          {t.trialTitle()}
        </button>
        <HelpTip>{t.trialHint()}</HelpTip>
        {stale && !busy ? (
          <span className="text-warning-foreground truncate text-xs">{t.trialStale()}</span>
        ) : null}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Select
            value={group}
            onValueChange={(next) => {
              setGroup(next);
              setOpen(true);
              void run(next);
            }}
          >
            <SelectTrigger size="sm" className="h-7 max-w-56 text-xs" aria-label={t.trialTitle()}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {measures.length ? <SelectItem value={TOTALS}>{t.trialTotals()}</SelectItem> : null}
                {measures.length
                  ? dimensions.map((d) => (
                      <SelectItem key={d.name} value={d.name}>
                        {t.trialGroupBy(labelOf(d))}
                      </SelectItem>
                    ))
                  : null}
                {dimensions.length ? (
                  <SelectItem value={DETAIL}>{t.trialDetail()}</SelectItem>
                ) : null}
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="xs"
            disabled={busy}
            onClick={() => {
              setOpen(true);
              void run(group);
            }}
          >
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            {busy ? t.trialBusy() : t.refresh()}
          </Button>
        </div>
      </div>
      <Reveal open={open} className="flex flex-col gap-2 pt-2">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription className="break-words whitespace-pre-wrap">{error}</AlertDescription>
          </Alert>
        ) : null}
        {!measures.length && !error ? (
          <p className="text-muted-foreground text-xs">{t.trialNoMeasures()}</p>
        ) : null}
        {shown && totals ? (

          <div
            data-slot="trial-totals"
            className={cn(
              "grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2 transition-opacity",
              (busy || stale) && "opacity-60",
            )}
          >
            {shown.measures.map((m) => (
              <div
                key={m.name}
                data-trial-measure={m.name}
                className="bg-card min-w-0 rounded-md border px-2.5 py-1.5"
              >
                <p className="text-muted-foreground flex items-center gap-1 text-[11px]">
                  <KindIcon kind="measure" className="size-3" />
                  <span className="truncate" title={m.name}>
                    {labelOf(m)}
                  </span>
                  {m.hidden ? (
                    <span className="shrink-0 opacity-70">· {t.hiddenMember()}</span>
                  ) : null}
                </p>
                <p className="figure truncate text-sm font-medium">
                  {rows[0] ? cell(m, rows[0], true) : "—"}
                </p>
              </div>
            ))}
          </div>
        ) : null}
        {shown && !totals ? (
          <div
            data-slot="trial-rows"
            className={cn(
              "bg-card max-h-64 overflow-auto rounded-md border transition-opacity",
              (busy || stale) && "opacity-60",
            )}
          >
            <table className="w-full text-xs">
              <thead className="bg-muted/60 sticky top-0">
                <tr>
                  {[...shown.dimensions, ...shown.measures].map((m, i) => (
                    <th
                      key={m.name}
                      title={m.name}
                      className={cn(
                        "px-2 py-1.5 font-medium whitespace-nowrap",
                        i >= shown.dimensions.length ? "text-right" : "text-left",
                      )}
                    >
                      {labelOf(m)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, r) => (
                  <tr key={r} className="border-t">
                    {shown.dimensions.map((m) => (
                      <td key={m.name} className="px-2 py-1 whitespace-nowrap">
                        {cell(m, row, false)}
                      </td>
                    ))}
                    {shown.measures.map((m) => (
                      <td key={m.name} className="figure px-2 py-1 text-right whitespace-nowrap">
                        {cell(m, row, true)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length ? (
              <p className="text-muted-foreground p-3 text-xs">{t.noData()}</p>
            ) : (
              <p className="text-muted-foreground flex items-center gap-2 border-t px-2 py-1 text-[11px]">
                {shown.result.next_cursor ? t.trialShown(rows.length) : t.trialTotal(rows.length)}
                {shown.result.next_cursor ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="h-5 text-[11px]"
                    disabled={busy || stale}
                    onClick={() => void run(group, true)}
                  >
                    {t.loadMore()}
                  </Button>
                ) : null}
              </p>
            )}
          </div>
        ) : null}
      </Reveal>
    </section>
  );
}
