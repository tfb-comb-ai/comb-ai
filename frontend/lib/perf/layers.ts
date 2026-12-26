






import type { PerfAnalysisOut, PerfStage } from "@/lib/contracts.gen";
import type { ClientTiming } from "@/lightdash/adapter";

export type PerfLayer = PerfStage["layer"];
export const LAYERS: readonly PerfLayer[] = [
  "prepare",
  "network",
  "platform",
  "cube",
  "database",
  "postprocess",
  "render",
];

export type LayerShare = { layer: PerfLayer; ms: number | null; share: number };





export function toLayers(out: PerfAnalysisOut, client?: ClientTiming): LayerShare[] {
  const given = new Map<PerfLayer, number | null>(
    (out.result?.stages ?? []).map((stage) => [stage.layer, stage.ms]),
  );
  const fromClient: Partial<Record<PerfLayer, number | null | undefined>> = client
    ? {
        prepare: client.prepareMs,
        network: client.networkMs,
        render: client.renderMs,
        postprocess: client.serverMs.postprocess,
      }
    : {};
  const ms = new Map<PerfLayer, number | null>(
    LAYERS.map((layer) => {
      const value = given.get(layer) ?? fromClient[layer] ?? null;
      return [layer, value === null ? null : Math.round(value)];
    }),
  );
  const cube = ms.get("cube");
  const database = ms.get("database");
  if (cube != null && database != null) ms.set("cube", Math.max(0, cube - database));

  const total = [...ms.values()].reduce<number>((sum, value) => sum + (value ?? 0), 0);
  return LAYERS.map((layer) => {
    const value = ms.get(layer) ?? null;
    return { layer, ms: value, share: value !== null && total > 0 ? value / total : 0 };
  });
}



const COMPARABLE: readonly PerfLayer[] = ["platform", "database", "postprocess"];


export type PlanTimedOut = { before: boolean; after: boolean };






export function compareLayers(
  before: LayerShare[],
  after: LayerShare[],
  timedOut: PlanTimedOut = { before: false, after: false },
): {
  rows: { layer: PerfLayer; before: number | "timeout"; after: number | "timeout" }[];
  total: { before: number; after: number } | null;
} {
  const ms = (layers: LayerShare[], layer: PerfLayer) =>
    layers.find((l) => l.layer === layer)?.ms ?? null;
  const rows = COMPARABLE.flatMap((layer) => {
    const cell = (layers: LayerShare[], side: keyof PlanTimedOut) =>
      ms(layers, layer) ?? (layer === "database" && timedOut[side] ? ("timeout" as const) : null);
    const [b, a] = [cell(before, "before"), cell(after, "after")];
    return b !== null && a !== null ? [{ layer, before: b, after: a }] : [];
  });
  const measured = rows.filter(
    (row): row is { layer: PerfLayer; before: number; after: number } =>
      row.before !== "timeout" && row.after !== "timeout",
  );
  return {
    rows,
    total: measured.length
      ? {
          before: measured.reduce((sum, row) => sum + row.before, 0),
          after: measured.reduce((sum, row) => sum + row.after, 0),
        }
      : null,
  };
}


export function fmtMs(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}
