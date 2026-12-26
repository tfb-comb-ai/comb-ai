




import type { PageStatus } from "@/lib/data-app";

import { t } from "./text";

export type StatusCounts = {
  total: number;
  ready: number;
  empty: number;
  error: number;
  loading: number;
};

export function countStatus(status: PageStatus): StatusCounts {
  const counts: StatusCounts = {
    total: status.cards.length,
    ready: 0,
    empty: 0,
    error: 0,
    loading: 0,
  };
  for (const card of status.cards) counts[card.state] += 1;
  return counts;
}


export const usersOf = (status: PageStatus, query: string): string[] =>
  status.cards.filter((card) => card.query === query).map((card) => card.title || card.card);

const MAX_LISTED = 10;
const MAX_MESSAGE = 200;
const oneLine = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_MESSAGE ? `${flat.slice(0, MAX_MESSAGE)}…` : flat;
};


export function statusRepairMessage(status: PageStatus): string | null {
  const failed = status.cards.filter((card) => card.state === "error");
  if (!failed.length) return null;
  const lines = failed.slice(0, MAX_LISTED).map((card) => {
    const where = [card.component, card.query ? `data-query="${oneLine(card.query)}"` : ""]
      .filter(Boolean)
      .join("，");
    return `- 图卡 ${oneLine(card.card)}「${oneLine(card.title)}」（${oneLine(where)}）：${oneLine(card.message)}`;
  });
  const rest = failed.length - MAX_LISTED;
  return [
    t.runStatusRepairHead(failed.length),
    t.runStatusRepairNote(),
    ...lines,
    ...(rest > 0 ? [t.runStatusRepairMore(rest)] : []),
  ].join("\n");
}


export function redoMessage(title: string, used: { model_id: string; view: string }[]): string {
  const names = [...new Set(used.map((q) => oneLine(`${q.model_id} / ${q.view}`)))];
  return [
    t.redoModelHead(oneLine(title)),
    t.redoModelNote(),
    ...names.slice(0, MAX_LISTED).map((name) => `- ${name}`),
  ].join("\n");
}


export type LogEntry = {
  key: string;
  level: "error" | "empty" | "info";
  kind: "card" | "query";
  title: string;
  detail: string;

  card?: PageStatus["cards"][number];
  query?: PageStatus["queries"][number];
};

const LEVELS = { error: 0, empty: 1, info: 2 } as const;

export function logEntries(status: PageStatus): LogEntry[] {
  const out: LogEntry[] = [];
  for (const card of status.cards)
    out.push({
      key: `card:${card.card}`,
      level: card.state === "error" ? "error" : card.state === "empty" ? "empty" : "info",
      kind: "card",
      title: card.title || card.card,
      detail: card.message,
      card,
    });
  for (const query of status.queries)
    out.push({
      key: `query:${query.name}`,
      level: query.state === "error" ? "error" : "info",
      kind: "query",
      title: query.name,
      detail: query.error,
      query,
    });
  return out
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => LEVELS[a.entry.level] - LEVELS[b.entry.level] || a.index - b.index)
    .map(({ entry }) => entry);
}


export const clearedOf = (entries: LogEntry[]): Map<string, string> =>
  new Map(entries.map((entry) => [entry.key, `${entry.level}|${entry.detail}`]));

export function filterLog(
  entries: LogEntry[],
  level: "all" | LogEntry["level"],
  text: string,
  cleared?: Map<string, string>,
): LogEntry[] {
  const word = text.trim().toLowerCase();
  return entries.filter(
    (entry) =>
      (level === "all" || entry.level === level) &&
      cleared?.get(entry.key) !== `${entry.level}|${entry.detail}` &&
      (!word || `${entry.title} ${entry.detail} ${entry.key}`.toLowerCase().includes(word)),
  );
}


export function cardRepairMessage(card: PageStatus["cards"][number]): string {
  const where = [card.component, card.query ? `data-query="${oneLine(card.query)}"` : ""]
    .filter(Boolean)
    .join("，");
  return [
    t.runStatusRepairOne(),
    t.runStatusRepairNote(),
    `- 图卡 ${oneLine(card.card)}「${oneLine(card.title)}」（${oneLine(where)}）：${oneLine(card.message)}`,
  ].join("\n");
}
