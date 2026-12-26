



import type { DriverInstanceStatus, JdbcCatalogOut } from "./contracts.gen";

export const DRIVERS_PAGE = "/settings?scope=platform&section=drivers";

export type EntryStatus =
  | "builtin"
  | "downloading"
  | "failed"
  | "missing"
  | "pending_restart"
  | "sync_failed"
  | "syncing"
  | "unconfirmed"
  | "active";


export function isDefaultDriver(entry: JdbcCatalogOut): boolean {
  return Boolean(
    entry.default_driver?.sha256 && entry.current?.sha256 === entry.default_driver.sha256,
  );
}


export function entryStatus(entry: JdbcCatalogOut): EntryStatus {
  if (entry.builtin) return "builtin";
  if (entry.pending?.status === "downloading") return "downloading";
  if (!entry.current) return entry.pending?.status === "failed" ? "failed" : "missing";
  const states = new Set(entry.instances.map((item) => item.state));
  for (const state of ["pending_restart", "sync_failed", "syncing"] as const) {
    if (states.has(state)) return state;
  }
  const online = entry.instances.filter((item) => item.state !== "offline");
  return online.length > 0 && online.every((item) => item.state === "active")
    ? "active"
    : "unconfirmed";
}


export function refreshFast(entries: JdbcCatalogOut[] | undefined): boolean {
  return (entries ?? []).some(
    (entry) =>
      entry.pending?.status === "downloading" ||
      entry.instances.some((item) => item.state === "syncing" || item.state === "pending_restart"),
  );
}

export const STATE_BADGE: Record<
  DriverInstanceStatus["state"],
  "secondary" | "outline" | "destructive"
> = {
  active: "secondary",
  pending_restart: "outline",
  syncing: "outline",
  sync_failed: "destructive",
  offline: "destructive",
  unknown: "outline",
  missing: "destructive",
};





export function restartPlan(entry: JdbcCatalogOut): { rolling: boolean; workers: boolean } {
  const pending = entry.instances.filter((item) => item.state === "pending_restart");
  return {
    rolling: pending.some((item) => item.service === "cube"),
    workers: pending.some((item) => item.service === "cube-refresh-worker"),
  };
}
