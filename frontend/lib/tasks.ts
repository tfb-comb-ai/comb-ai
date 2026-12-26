
import { useQuery } from "@tanstack/react-query";

import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { DataFreshness, TaskRun, TaskRunNode, TaskSchedule } from "@/lib/contracts.gen";
import { fromCron, pad } from "@/lib/task-frequency";

export const tasksPath = (spaceId: string, path: string) =>
  `/spaces/${encodeURIComponent(spaceId)}/tasks${path}`;

export function useTaskSchedules(spaceId: string | undefined) {
  return useQuery({
    queryKey: ["task-schedules", spaceId],
    enabled: Boolean(spaceId),
    queryFn: ({ signal }) => api.get<TaskSchedule[]>(tasksPath(spaceId!, "/schedules"), signal),
  });
}

export const ACTIVE: TaskRun["status"][] = ["queued", "running"];



export function schedulableTables<T extends { id: string; storage_mode?: string | null }>(
  tables: T[],
): T[] {
  return tables.filter((t) => t.storage_mode === "materialized");
}



export function keptTables(saved: string[], tables: { id: string }[]): string[] {
  const known = new Set(tables.map((t) => t.id));
  return saved.filter((id) => known.has(id));
}

export function weekdayLabel(day: number): string {
  return [
    translate("host:m_ee239f394329"),
    translate("host:m_c430f4c12eaa"),
    translate("host:m_d1378a68e620"),
    translate("host:m_2961168962be"),
    translate("host:m_e9d3b01a5a00"),
    translate("host:m_572388f3b096"),
    translate("host:m_f9aa11dbb15c"),
  ][day % 7];
}


export function describeCron(cron: string): string {
  const f = fromCron(cron);
  switch (f.kind) {
    case "daily":
      return translate("host:m_2acb0b25b24e", { v0: `${pad(f.hour)}:${pad(f.minute)}` });
    case "weekly":
      return translate("host:m_5484164c22d4", {
        v0: weekdayLabel(f.weekday),
        v1: `${pad(f.hour)}:${pad(f.minute)}`,
      });
    case "monthly":
      return translate("host:m_938eb7caebf2", { v0: f.day, v1: `${pad(f.hour)}:${pad(f.minute)}` });
    case "hours":
      return translate("host:m_a1a25a50b7ae", { v0: f.every, v1: f.minute });
    case "custom":
      return cron;
  }
}


export function describeSchedule(
  row: Pick<TaskSchedule, "cron" | "trigger_mode" | "min_interval_seconds">,
): string {
  if (row.trigger_mode === "upstream")
    return translate("host:m_bd446acf4638", {
      v0: Math.round((row.min_interval_seconds ?? 600) / 60),
    });
  return describeCron(row.cron);
}


export function extraTables(
  extra: Record<string, string> | undefined | null,
  names: (id: string) => string = (id) => id,
): string {
  return Object.entries(extra ?? {})
    .map(([table, why]) => `${names(table)}（${why}）`)
    .join("；");
}


export const workflowRunHref = (runId: string) =>
  `/workflows/runs?run=${encodeURIComponent(runId)}`;

export function runStatusLabel(status: TaskRun["status"]): string {
  return {
    queued: translate("host:m_d6f766f2adf5"),
    running: translate("host:m_1f0eb99b7ed0"),
    succeeded: translate("host:m_053461ce86d2"),
    failed: translate("host:m_28384d7afd2e"),
    skipped: translate("host:m_fc50a99caae0"),
    missed: translate("host:m_2bbcaebc0176"),
    cancelled: translate("host:m_a37778f17c5f"),
  }[status];
}

export function nodeStatusLabel(status: TaskRunNode["status"]): string {
  return {
    pending: translate("host:m_f6e0d6919f8e"),
    waiting: translate("host:m_26c8cfcbf763"),
    running: translate("host:m_1f0eb99b7ed0"),
    succeeded: translate("host:m_053461ce86d2"),
    failed: translate("host:m_28384d7afd2e"),
    blocked: translate("host:m_1f1b709de145"),
    skipped: translate("host:m_fc50a99caae0"),
  }[status];
}

export function triggerLabel(trigger: TaskRun["trigger"]): string {
  return {
    schedule: translate("host:m_6a2b5eb8d433"),
    manual: translate("host:m_962f41ef825b"),
    upstream: translate("host:m_2630f13d4d82"),
    retry: translate("host:m_b8784c8dd563"),
    catchup: translate("host:m_1ce0743aee03"),
  }[trigger];
}

export function nodeKindLabel(kind: TaskRunNode["kind"]): string {
  return {
    dataset: translate("host:m_0d6ce6679b55"),
    check: translate("host:m_c6824b6eb683"),
    models: translate("host:m_7122a29a7508"),
    environment: translate("host:m_ce858d31c810"),
    workflow: translate("host:m_9fa7b0816e95"),
  }[kind];
}

export function statusTone(status: string): "ok" | "bad" | "busy" | "plain" {
  if (status === "succeeded") return "ok";
  if (status === "failed" || status === "blocked") return "bad";
  if (status === "queued" || status === "running" || status === "waiting") return "busy";
  return "plain";
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}


export function shortTime(value: string, now: Date = new Date()): string {
  const d = new Date(value);
  const day = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.getFullYear() === now.getFullYear() ? day : `${d.getFullYear()}-${day}`;
}


export function freshnessText(data: DataFreshness | undefined): string | null {
  if (!data?.as_of) return null;
  const parts = [translate("host:m_d17a36f85ad9", { v0: shortTime(data.as_of) })];
  if (data.next_refresh_at)
    parts.push(translate("host:m_66dac44ebfbf", { v0: shortTime(data.next_refresh_at) }));
  return parts.join(" · ");
}

export function duration(start: string | null, end: string | null): string {
  if (!start) return "";
  const ms = (end ? new Date(end) : new Date()).getTime() - new Date(start).getTime();
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return translate("host:m_f44035e7b559", { v0: s });
  if (s < 3600) return translate("host:m_8e97467fb5ee", { v0: Math.floor(s / 60), v1: s % 60 });
  return translate("host:m_d7632ec6edac", {
    v0: Math.floor(s / 3600),
    v1: Math.floor((s % 3600) / 60),
  });
}
