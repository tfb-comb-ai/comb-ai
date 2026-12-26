import type { DatasetColumn, SemanticModelDraft } from "./contracts.gen";
import {
  AGGREGATION_LABEL,
  cubes,
  IDENTIFIER,
  identifierFrom,
  measureAggregation,
  memberColumn,
  newMeasure,
  objects,
  patchCube,
  type NativeObject,
} from "./semantic-model";
import { exposedMembers, readView, writeView } from "./semantic-view";





export type MemberKind = "dimensions" | "measures";

const lastHop = (path: NativeObject) =>
  String(path.join_path ?? "")
    .split(".")
    .at(-1);
const isKey = (member: NativeObject) => member.primary_key === true;

export function patchMembers(
  draft: SemanticModelDraft,
  cube: string,
  kind: MemberKind,
  names: string[],
  patch: NativeObject,
): { draft: SemanticModelDraft; skipped: string[] } {
  const owner = cubes(draft).find((c) => c.name === cube);
  const touchesKey = "type" in patch || "sql" in patch;
  const skipped: string[] = [];
  const members = objects(owner?.[kind]).map((member) => {
    if (!names.includes(String(member.name))) return member;
    if (touchesKey && isKey(member)) {
      skipped.push(String(member.name));
      return member;
    }

    const next = { ...member, ...patch };
    for (const [key, value] of Object.entries(patch)) if (value === undefined) delete next[key];
    return next;
  });
  return { draft: patchCube(draft, cube, { [kind]: members }), skipped };
}


export function removeMembers(
  draft: SemanticModelDraft,
  cube: string,
  kind: MemberKind,
  names: string[],
): { draft: SemanticModelDraft; skipped: string[] } {
  const owner = cubes(draft).find((c) => c.name === cube);
  const skipped = objects(owner?.[kind])
    .filter((m) => names.includes(String(m.name)) && isKey(m))
    .map((m) => String(m.name));
  const gone = new Set(names.filter((name) => !skipped.includes(name)));
  const next = patchCube(draft, cube, {
    [kind]: objects(owner?.[kind]).filter((m) => !gone.has(String(m.name))),
  });
  const views = objects(next.native?.views).map((view) => {
    const read = readView(next, view);
    if (!read.ok) return view;
    return writeView(view, {
      ...read.model,
      paths: read.model.paths.map((path) =>
        path.joinPath.split(".").at(-1) === cube
          ? { ...path, includes: path.includes.filter((item) => !gone.has(item.name)) }
          : path,
      ),
    });
  });
  return { draft: { ...next, native: { ...next.native, views } }, skipped };
}

const SINGLE_COLUMN = new Set(["sum", "avg", "min", "max", "count_distinct"]);







export function convertMembers(
  draft: SemanticModelDraft,
  cube: string,
  from: MemberKind,
  names: string[],
): { draft: SemanticModelDraft; skipped: string[] } {
  const owner = cubes(draft).find((c) => c.name === cube);
  const to: MemberKind = from === "dimensions" ? "measures" : "dimensions";
  const source = objects(owner?.[from]);
  const all = [...objects(owner?.dimensions), ...objects(owner?.measures)];
  const taken = new Set(all.map((m) => String(m.name)));
  const referenced = (name: string) =>
    all.some(
      (m) =>
        m.name !== name &&
        (JSON.stringify(m).includes(`{${name}}`) || JSON.stringify(m).includes(`.${name}}`)),
    );
  const renamed = new Map<string, string>();
  const created: NativeObject[] = [];
  const skipped: string[] = [];
  for (const name of names) {
    const member = source.find((m) => m.name === name);
    const column = memberColumn(member?.sql);
    if (!member || !column || member.primary_key === true || referenced(name)) {
      skipped.push(name);
      continue;
    }
    let next: NativeObject;
    if (from === "dimensions") {
      const type =
        member.type === "number"
          ? (measureAggregation({ column, type: "decimal" }, []) ?? "count_distinct")
          : member.type === "time"
            ? "max"
            : "count_distinct";
      next = newMeasure({
        type,
        column,
        label: typeof member.title === "string" ? member.title : undefined,
        taken,
      });
    } else {
      if (!SINGLE_COLUMN.has(String(member.type))) {
        skipped.push(name);
        continue;
      }
      let dimension = IDENTIFIER.test(column) ? column : identifierFrom(column, "column");
      for (let n = 2; taken.has(dimension); n++) dimension = `${column}_${n}`;
      const suffix = Object.values(AGGREGATION_LABEL).map((label) => ` ${label()}`);
      const title =
        typeof member.title === "string"
          ? suffix.reduce(
              (text, tail) => (text.endsWith(tail) ? text.slice(0, -tail.length) : text),
              member.title,
            )
          : "";
      next = {
        name: dimension,
        ...(title && title !== column ? { title } : {}),
        sql: member.sql,
        type: member.type === "sum" || member.type === "avg" ? "number" : "string",
      };
    }
    if (typeof member.description === "string") next.description = member.description;
    taken.add(String(next.name));
    renamed.set(name, String(next.name));
    created.push(next);
  }
  if (!renamed.size) return { draft, skipped };
  const patched = patchCube(draft, cube, {
    [from]: source.filter((m) => !renamed.has(String(m.name))),
    [to]: [...objects(owner?.[to]), ...created],
  });
  const views = objects(patched.native?.views).map((view) => {
    const read = readView(patched, view);
    if (!read.ok) return view;
    return writeView(view, {
      ...read.model,
      paths: read.model.paths.map((path) =>
        path.joinPath.split(".").at(-1) === cube
          ? {
              ...path,
              includes: path.includes.map((item) =>
                renamed.has(item.name) ? { ...item, name: renamed.get(item.name)! } : item,
              ),
            }
          : path,
      ),
    });
  });
  return { draft: { ...patched, native: { ...patched.native, views } }, skipped };
}


export function viewFieldsUsing(
  draft: SemanticModelDraft,
  cube: string,
  names: string[],
): string[] {
  return objects(draft.native?.views).flatMap((view) =>
    exposedMembers(draft, view)
      .members.filter((m) => m.cube === cube && names.includes(m.member))
      .map((m) => `${String(view.name)}.${m.exposed}`),
  );
}

export type ViewTarget = {
  view: string;
  title: string;

  reason: "" | "unreadable" | "no_path";
  message?: string;
};

export function viewTargets(draft: SemanticModelDraft, cube: string): ViewTarget[] {
  return objects(draft.native?.views).map((view) => {
    const name = String(view.name);
    const title = typeof view.title === "string" && view.title ? view.title : name;
    const read = readView(draft, view);
    if (!read.ok) return { view: name, title, reason: "unreadable", message: read.message };
    const reachable = objects(view.cubes).some((path) => lastHop(path) === cube);
    return { view: name, title, reason: reachable ? "" : "no_path" };
  });
}

export function addMembersToView(
  draft: SemanticModelDraft,
  viewName: string,
  cube: string,
  names: string[],
): SemanticModelDraft {
  const views = objects(draft.native?.views).map((view) => {
    if (view.name !== viewName) return view;
    const read = readView(draft, view);
    if (!read.ok) return view;
    return writeView(view, {
      ...read.model,
      paths: read.model.paths.map((path) => {
        if (path.joinPath.split(".").at(-1) !== cube) return path;
        const have = new Set(path.includes.map((item) => item.name));
        return {
          ...path,
          includes: [
            ...path.includes,
            ...names.filter((n) => !have.has(n)).map((name) => ({ name })),
          ],
        };
      }),
    });
  });
  return { ...draft, native: { ...draft.native, views } };
}


export function rangeSelect(
  order: string[],
  anchor: string | null,
  target: string,
  current: ReadonlySet<string>,
): Set<string> {
  const next = new Set(current);
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(target);
  if (from < 0 || to < 0) return next.add(target);
  const [lo, hi] = from < to ? [from, to] : [to, from];
  for (const name of order.slice(lo, hi + 1)) next.add(name);
  return next;
}


export function visibleSelection(visible: string[], current: ReadonlySet<string>): Set<string> {
  const next = new Set(current);
  const all = visible.length > 0 && visible.every((name) => next.has(name));
  for (const name of visible) {
    if (all) next.delete(name);
    else next.add(name);
  }
  return next;
}


export { AGGREGATION_LABEL, newMeasure, type Aggregation } from "./semantic-model";


export type SqlReference = {

  label: string;

  match: string;
  apply: string;
  detail: string;
  type: "property" | "variable";
};


export function memberReferences(
  columns: DatasetColumn[],
  members: { name: string; title?: string; kind: MemberKind }[],
  self: string,
): SqlReference[] {
  return [
    ...columns.map((column) => ({
      label: `{CUBE}.${column.column}`,
      match: `{${column.column}}`,
      apply: `{CUBE}."${column.column.replaceAll('"', '""')}"`,
      detail: column.description || column.label || "",
      type: "property" as const,
    })),
    ...members
      .filter((member) => member.name !== self)
      .map((member) => ({
        label: `{${member.name}}`,
        match: `{${member.name}}`,
        apply: `{${member.name}}`,
        detail: member.title ?? "",
        type: "variable" as const,
      })),
  ];
}
