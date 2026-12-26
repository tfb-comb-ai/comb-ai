



import type {
  ClusterOverview,
  RollingJobOut,
  SemanticServerOut,
  SemanticServerStatus,
} from "./contracts.gen";

export type Param = SemanticServerOut["catalog"][number];
export type Values = Record<string, Record<string, string>>;
export type Service = "cube" | "cube-refresh-worker" | "cubestore";

export const GROUPS = ["cube", "cube-refresh-worker", "pg", "cubestore", "platform"] as const;
export const SERVICES: Service[] = ["cube", "cube-refresh-worker", "cubestore"];
export const STATUS_SERVICES = [...SERVICES, "cube-agent"] as const;


const GROUP_SERVICES: Record<string, Service[]> = {
  cube: ["cube"],
  "cube-refresh-worker": ["cube-refresh-worker"],
  pg: ["cube", "cube-refresh-worker"],
  cubestore: ["cubestore"],
  platform: [],
};

const read = (values: Values, group: string, key: string) => (values[group]?.[key] ?? "").trim();


export function dirtyKeys(saved: Values, draft: Values): Array<[string, string]> {
  const keys: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (const values of [saved, draft]) {
    for (const [group, items] of Object.entries(values)) {
      for (const key of Object.keys(items)) {
        const id = `${group}\u0000${key}`;
        if (seen.has(id)) continue;
        seen.add(id);
        if (read(saved, group, key) !== read(draft, group, key)) keys.push([group, key]);
      }
    }
  }
  return keys;
}

export function affectedServices(dirty: Array<[string, string]>): Service[] {
  const hit = new Set(dirty.flatMap(([group]) => GROUP_SERVICES[group] ?? []));
  return SERVICES.filter((service) => hit.has(service));
}


export function cleanValues(draft: Values): Values {
  const result: Values = {};
  for (const [group, items] of Object.entries(draft)) {
    for (const [key, value] of Object.entries(items)) {
      if (value.trim()) (result[group] ??= {})[key] = value.trim();
    }
  }
  return result;
}


export function restartConfirmed(
  status: SemanticServerStatus | undefined,
  service: string,
  generation: number,
): boolean {
  const item = status?.services.find((s) => s.service === service);
  return (
    !!item && item.online && (item.running_generation ?? -1) >= generation && !item.pending_restart
  );
}

export function groupParams(catalog: Param[]): Array<[string, Param[]]> {
  return GROUPS.map(
    (group) => [group, catalog.filter((p) => p.group === group)] as [string, Param[]],
  ).filter(([, params]) => params.length > 0);
}






export function settleWaiting(
  waiting: Record<string, number>,
  status: SemanticServerStatus | undefined,
  since: number,
  now: number,
  limitMs: number,
): { done: string[]; remaining: Record<string, number>; timedOut: boolean } {
  const done = Object.entries(waiting)
    .filter(([service, generation]) => restartConfirmed(status, service, generation))
    .map(([service]) => service);
  const remaining = Object.fromEntries(
    Object.entries(waiting).filter(([service]) => !done.includes(service)),
  );
  if (Object.keys(remaining).length && now - since > limitMs) {
    return { done, remaining: {}, timedOut: true };
  }
  return { done, remaining, timedOut: false };
}



export type Instance = ClusterOverview["nodes"][number]["instances"][number];

export const STATE_BADGE: Record<Instance["state"], "secondary" | "outline" | "destructive"> = {
  online: "secondary",
  joining: "outline",
  drained: "outline",
  offline: "destructive",
};



const STEP_FRACTION: Record<string, number> = {
  drain: 0,
  draining: 0.05,
  waiting: 0.3,
  waiting_pipeline: 0.3,
  validating: 0.75,
  waiting_dependencies: 0.85,
  dependencies_applied: 0.9,
};


export function jobProgress(job: RollingJobOut): {
  done: number;
  total: number;
  current: string | null;
  percent: number;
  step:
    | "draining"
    | "waiting"
    | "waitingPipeline"
    | "deploying"
    | "validating"
    | "dependencies"
    | "done"
    | "failed";
} {
  const total = job.instances.length;
  if (job.status === "done")
    return { done: total, total, current: null, percent: 100, step: "done" };
  const current = job.instances[job.position] ?? null;
  const done = Math.min(job.position, total);

  const percent = total
    ? Math.min(99, Math.floor(((done + (STEP_FRACTION[job.step] ?? 0)) / total) * 100))
    : 0;
  if (job.status === "failed") return { done, total, current, percent, step: "failed" };
  const step =
    job.step === "waiting_pipeline"
      ? job.automatic
        ? "deploying"
        : "waitingPipeline"
      : ["waiting_dependencies", "dependencies_applied"].includes(job.step)
        ? "dependencies"
        : job.step === "validating"
          ? "validating"
          : job.step === "waiting"
            ? "waiting"
            : "draining";
  return { done, total, current, percent, step };
}


export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const rest = `${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`;
  return hours ? `${hours}:${rest}` : rest;
}


export function quietMs(job: RollingJobOut, now: number): number {
  const last = (job.log ?? []).at(-1)?.at ?? job.updated_at;
  return now - Date.parse(last);
}


export function mismatched(overview: ClusterOverview | undefined): string[] {
  return (
    overview?.nodes.flatMap((node) =>
      node.instances.filter((i) => i.version_mismatch).map((i) => i.id),
    ) ?? []
  );
}
