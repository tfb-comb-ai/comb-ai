"use client";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";









export const ReportDirtyContext = createContext<((dirty: boolean) => void) | null>(null);

/* SHUZI-PATCH */
export function useReportUnsaved(hasUnsavedChanges: boolean): void {
  const report = useContext(ReportDirtyContext);

  useEffect(() => {
    report?.(hasUnsavedChanges);
  }, [report, hasUnsavedChanges]);
}












export type Settled = { baseline: string | null; frozen: boolean };
export const INITIAL_SETTLED: Settled = { baseline: null, frozen: false };

export function settle(
  previous: Settled,
  input: { editing: boolean; fingerprint: string; interacted: boolean },
): Settled {
  if (!input.editing) return INITIAL_SETTLED;
  const frozen = previous.frozen || input.interacted;
  const baseline = previous.baseline === null || !frozen ? input.fingerprint : previous.baseline;
  return baseline === previous.baseline && frozen === previous.frozen
    ? previous
    : { baseline, frozen };
}

export const isSettledDirty = (settled: Settled, upstreamDirty: boolean, fingerprint: string) =>
  upstreamDirty && settled.baseline !== null && settled.baseline !== fingerprint;


export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/* SHUZI-PATCH


 */
export function useSettledUnsaved(
  upstreamDirty: boolean,
  state: unknown,
  editing: boolean,
): boolean {
  const fingerprint = useMemo(() => stableStringify(state), [state]);
  const interacted = useRef(false);
  const [settled, setSettled] = useState<Settled>(INITIAL_SETTLED);
  useEffect(() => {
    interacted.current = false;
    if (!editing) return;

    const freeze = () => {
      interacted.current = true;
    };
    document.addEventListener("pointerdown", freeze, true);
    document.addEventListener("keydown", freeze, true);
    return () => {
      document.removeEventListener("pointerdown", freeze, true);
      document.removeEventListener("keydown", freeze, true);
    };
  }, [editing]);
  const next = settle(settled, { editing, fingerprint, interacted: interacted.current });

  if (next !== settled) setSettled(next);
  return isSettledDirty(next, upstreamDirty, fingerprint);
}
