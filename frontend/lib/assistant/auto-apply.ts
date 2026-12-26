"use client";







import { useSyncExternalStore } from "react";

import { isCreate, isEdit, isSource, type ProposedEdit } from "./apply-proposal";
import type { Warning } from "./compile-source";
import type { CardPhase } from "./proposal-view";

export const AUTO_APPLY_KEY = "assistant.autoapply.v1";
const listeners = new Set<() => void>();

export function readAutoApply(): boolean {
  try {
    return window.localStorage.getItem(AUTO_APPLY_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeAutoApply(on: boolean): void {
  try {
    window.localStorage.setItem(AUTO_APPLY_KEY, on ? "true" : "false");
  } catch {

  }
  listeners.forEach((fn) => fn());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  const onStorage = (event: StorageEvent) => {
    if (event.key === AUTO_APPLY_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}


export const useAutoApply = (): boolean =>
  useSyncExternalStore(subscribe, readAutoApply, () => false);








export function shouldAutoApply(p: {
  enabled: boolean;
  allowed: boolean;
  phase: CardPhase;
  arrivedLive: boolean;
  stale: boolean;
  ready: boolean;
  canAct: boolean;
  exempt?: boolean;
}): boolean {
  return (
    p.enabled &&
    p.allowed &&
    p.phase === "pending" &&
    p.arrivedLive &&
    p.ready &&
    !p.stale &&
    p.canAct &&
    !p.exempt
  );
}


export type Preview = { warnings: Warning[] } | "error" | undefined;


export const hasBase = (edit: ProposedEdit) => isEdit(edit) || (isSource(edit) && !!edit.base);






export function proposalReadiness(
  edits: ProposedEdit[],
  states: ({ fresh: boolean } | undefined)[],
  previews: Preview[] = [],
): { ready: boolean; stale: boolean } {
  return {
    ready:
      edits.length > 0 &&
      edits.every(
        (edit, i) =>
          (!hasBase(edit) || states[i] !== undefined) &&
          (!isSource(edit) || previews[i] !== undefined),
      ),
    stale: edits.some((edit, i) => hasBase(edit) && states[i] !== undefined && !states[i]!.fresh),
  };
}








export function autoExempt(edits: ProposedEdit[], previews: Preview[]): boolean {
  return (
    edits.some((edit) => edit.kind === "dataapp") ||
    previews.some(
      (preview) =>
        preview === "error" ||
        (!!preview && preview.warnings.some((warning) => warning.kind === "dropped")),
    )
  );
}
