import { translate } from "@/i18n/runtime";














import type { ShapeEntry } from "@/lib/contracts.gen";
import type { VarGroup } from "@/lib/flow-vars";


export interface TreeItem {

  id: string;

  name: string;

  insert: string;

  depth: number;

  meta: string;

  detail: string;

  group: string;
}

const KIND_TEXT: Record<string, string> = {
  get object() {
    return translate("host:m_53f92c063963");
  },
  get array() {
    return translate("host:m_685bb17fdb2b");
  },
  get string() {
    return translate("host:m_dd81861811e5");
  },
  get number() {
    return translate("host:m_c16ec9274e9d");
  },
  get boolean() {
    return translate("host:m_ffff767f8d96");
  },
  get null() {
    return translate("host:m_2f8267a89ad5");
  },
};


export function fromShape(shape: ShapeEntry[]): TreeItem[] {
  return shape.map((entry) => ({
    id: entry.path,
    name: entry.name,
    insert: entry.path,
    depth: entry.depth ?? 0,
    meta:
      entry.kind === "array"
        ? translate("host:m_51622dc501a2", { v0: entry.count })
        : (entry.sample ?? "") || (KIND_TEXT[entry.kind] ?? entry.kind),
    detail: describeEntry(entry),
    group: translate("host:m_f2b635760279"),
  }));
}

function describeEntry(entry: ShapeEntry): string {
  const kind = KIND_TEXT[entry.kind] ?? entry.kind;
  if (entry.kind === "array") {

    return translate("host:m_cd3e26330b25", { v0: kind, v1: entry.count });
  }
  if (entry.kind === "object") {
    return translate("host:m_f162c50e62b0", { v0: kind });
  }
  if (entry.kind === "null") {
    return translate("host:m_16fcd5632394");
  }
  return translate("host:m_3534e3e45c97", { v0: kind, v1: entry.sample });
}


export function fromVars(groups: VarGroup[]): TreeItem[] {
  const out: TreeItem[] = [];
  for (const group of groups) {
    for (const item of group.items) {
      out.push({
        id: item.ref,
        name: item.name,
        insert: item.ref,
        depth: 0,
        meta: item.type,
        detail: item.hint ? `${item.ref}\n${item.hint}` : item.ref,
        group: group.label,
      });
    }
  }
  return out;
}


export function fromTables(groups: VarGroup[]): TreeItem[] {
  const out: TreeItem[] = [];
  for (const group of groups) {

    out.push({
      id: `表:${group.name}`,
      name: group.name,
      insert: `"${group.name}"`,
      depth: 0,
      meta: translate("host:m_851e42a1b8dc", { v0: group.columns.length }),
      detail: translate("host:m_e7d217f1a1f5", { v0: group.name }),
      group: translate("host:m_abe7c6f7595d"),
    });
    for (const column of group.columns) {
      out.push({
        id: `列:${group.name}.${column}`,
        name: column,
        insert: `"${column}"`,
        depth: 1,
        meta: translate("host:m_c06d21404eee"),
        detail: translate("host:m_997f2fc5e619", { v0: group.name }),
        group: translate("host:m_abe7c6f7595d"),
      });
    }
  }
  return out;
}

export interface PathExplanation {

  text: string;

  level: "ok" | "warn" | "unknown";
}








export function explainPath(shape: ShapeEntry[], path: string): PathExplanation {
  const body = path.trim();
  if (!body) return { text: translate("host:m_b140ca49d6c7"), level: "ok" };
  if (!shape.length) {
    return { text: translate("host:m_17cff9967352"), level: "unknown" };
  }
  const hit = shape.find((entry) => entry.path === body);
  if (hit) return { text: describeEntry(hit), level: "ok" };


  const deeper = shape.filter((entry) => entry.path.startsWith(body + "."));
  if (deeper.length) {
    return {
      text: translate("host:m_b7466ff8775f", { v0: deeper.length }),
      level: "warn",
    };
  }
  return {
    text: translate("host:m_64580552174d"),
    level: "warn",
  };
}


export function filterTree(items: TreeItem[], keyword: string): TreeItem[] {
  const needle = keyword.trim().toLowerCase();
  if (!needle) return items;
  return items.filter(
    (item) =>
      item.name.toLowerCase().includes(needle) || item.insert.toLowerCase().includes(needle),
  );
}
