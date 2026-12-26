





import type { UndoMap } from "./apply-proposal";

const PREFIX = "assistant.undo.v1:";
const INDEX = "assistant.undo.v1.index";
const MAX_ENTRIES = 20;

const storage = (): Storage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};

const readIndex = (area: Storage): string[] => {
  try {
    const raw: unknown = JSON.parse(area.getItem(INDEX) ?? "[]");
    return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
};

const isFiles = (value: unknown): boolean =>
  !!value && typeof value === "object" && !Array.isArray(value);


const isEntry = (entry: unknown): boolean => {
  const e = entry as { ops?: unknown; files?: unknown; created?: unknown } | null;
  if (!e || !isFiles(e.files)) return false;
  return e.created === true ? !("ops" in e) : e.created === undefined && Array.isArray(e.ops);
};

const isMap = (value: unknown): value is UndoMap =>
  value !== null &&
  typeof value === "object" &&
  Object.values(value as Record<string, unknown>).every(isEntry);

export function saveUndo(key: string, entry: UndoMap): void {
  try {
    const area = storage();
    if (!area) return;
    const order = [...readIndex(area).filter((k) => k !== key), key];
    while (order.length > MAX_ENTRIES) area.removeItem(PREFIX + order.shift()!);
    area.setItem(PREFIX + key, JSON.stringify(entry));
    area.setItem(INDEX, JSON.stringify(order));
  } catch {

  }
}

export function loadUndo(key: string): UndoMap | null {
  try {
    const raw = storage()?.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isMap(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function dropUndo(key: string): void {
  try {
    const area = storage();
    if (!area) return;
    area.removeItem(PREFIX + key);
    area.setItem(INDEX, JSON.stringify(readIndex(area).filter((k) => k !== key)));
  } catch {

  }
}
