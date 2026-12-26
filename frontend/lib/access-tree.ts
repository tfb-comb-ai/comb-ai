







import type { AccessCatalogModel, AccessCatalogView, AccessGroupView } from "./contracts.gen";

export type NodeState = "on" | "off" | "partial";

const same = (item: AccessGroupView, model: string, view: string) =>
  item.model === model && item.view === view;


export function checkedFields(
  item: AccessGroupView | undefined,
  members: readonly string[],
): string[] {
  if (!item) return [];
  const listed = new Set(item.fields ?? []);
  switch (item.field_mode ?? "all") {
    case "all":
      return [...members];
    case "include": {
      const masked = new Set(item.masked ?? []);
      return members.filter((f) => listed.has(f) || masked.has(f));
    }
    default:
      return members.filter((f) => !listed.has(f));
  }
}

export function viewState(
  item: AccessGroupView | undefined,
  members: readonly string[],
): NodeState {
  if (!item) return "off";
  if ((item.field_mode ?? "all") === "all") return "on";
  const n = checkedFields(item, members).length;
  return n === 0 ? "off" : n === members.length ? "on" : "partial";
}


export function combine(states: readonly NodeState[]): NodeState {
  if (states.length && states.every((s) => s === "on")) return "on";
  return states.every((s) => s === "off") ? "off" : "partial";
}


export function modelState(
  model: AccessCatalogModel,
  views: readonly AccessGroupView[],
): NodeState {
  return combine(
    model.views.map((v) =>
      viewState(
        views.find((item) => same(item, model.model, v.view)),
        v.fields,
      ),
    ),
  );
}


export function toggleView(
  views: readonly AccessGroupView[],
  model: string,
  view: string,
  on: boolean,
): AccessGroupView[] {
  const found = views.find((v) => same(v, model, view));
  if (!on) return views.filter((v) => v !== found);
  const next: AccessGroupView = {
    model,
    view,
    field_mode: "all",
    fields: [],
    masked: found?.masked ?? [],
  };
  return found ? views.map((v) => (v === found ? next : v)) : [...views, next];
}


export function toggleFieldIn(
  views: readonly AccessGroupView[],
  model: string,
  view: string,
  field: string,
  on: boolean,
  members: readonly string[],
): { views: AccessGroupView[]; convertedFromExclude: boolean } {
  const found = views.find((v) => same(v, model, view));
  const now = new Set(checkedFields(found, members));
  if (on) now.add(field);
  else now.delete(field);
  const checked = members.filter((f) => now.has(f));
  const masked = (found?.masked ?? []).filter((f) => now.has(f));
  const next: AccessGroupView | null = !checked.length
    ? null
    : checked.length === members.length
      ? { model, view, field_mode: "all", fields: [], masked }
      : {
          model,
          view,
          field_mode: "include",
          fields: checked.filter((f) => !masked.includes(f)),
          masked,
        };
  const rest = views.filter((v) => v !== found);
  return {
    views: !next ? rest : found ? views.map((v) => (v === found ? next : v)) : [...views, next],

    convertedFromExclude: found?.field_mode === "exclude" && next?.field_mode === "include",
  };
}


export function toggleHideValue(
  views: readonly AccessGroupView[],
  model: string,
  view: string,
  field: string,
  on: boolean,
): AccessGroupView[] {
  const found = views.find((v) => same(v, model, view));
  if (!found) return views as AccessGroupView[];
  const mode = found.field_mode ?? "all";
  const fields = found.fields ?? [];
  const masked = found.masked ?? [];
  const isChecked =
    mode === "all" ||
    (mode === "include"
      ? fields.includes(field) || masked.includes(field)
      : !fields.includes(field));
  if (!isChecked) return views as AccessGroupView[];
  const nextMasked = on
    ? [...masked.filter((f) => f !== field), field]
    : masked.filter((f) => f !== field);
  const nextFields =
    mode !== "include"
      ? fields
      : on
        ? fields.filter((f) => f !== field)
        : [...fields.filter((f) => f !== field), field];
  return views.map((v) => (v === found ? { ...v, fields: nextFields, masked: nextMasked } : v));
}

const hit = (q: string, ...texts: (string | null | undefined)[]) =>
  texts.some((t) => !!t && t.toLowerCase().includes(q));


export function filterTree(catalog: AccessCatalogModel[], q: string): AccessCatalogModel[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return catalog;
  return catalog.flatMap((model) => {
    if (hit(needle, model.name, model.model)) return [model];
    const views = model.views.flatMap((entry): AccessCatalogView[] => {
      if (hit(needle, entry.title, entry.view)) return [entry];
      const meta = new Map((entry.members ?? []).map((m) => [m.name, m]));
      const fields = entry.fields.filter((f) => hit(needle, f, meta.get(f)?.title));
      if (!fields.length) return [];
      return [
        { ...entry, fields, members: (entry.members ?? []).filter((m) => fields.includes(m.name)) },
      ];
    });
    return views.length ? [{ ...model, views }] : [];
  });
}
