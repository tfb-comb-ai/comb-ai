import type { SemanticModelDraft } from "./contracts.gen";
import {
  cubes,
  describeMember,
  memberColumn,
  objects,
  parseJoinKeys,
  readableSql,
  type NativeObject,
} from "./semantic-model";
import type { MemberKind } from "./semantic-members";
import { exposedMembers } from "./semantic-view";






export type LineageFlag = "aggregate" | "filter" | "compute" | "advanced";
export const LINEAGE_FLAGS: LineageFlag[] = ["filter", "compute", "aggregate", "advanced"];

const AGGREGATES = new Set([
  "count",
  "count_distinct",
  "count_distinct_approx",
  "sum",
  "avg",
  "min",
  "max",
]);

const COLUMN_REF = /\{(CUBE|[A-Za-z_]\w*)\}\.(?:"((?:[^"]|"")+)"|([A-Za-z_]\w*))/g;

const MEMBER_REF = /\{([A-Za-z_]\w*)(?:\.([A-Za-z_]\w*))?\}(?!\.)/g;
const ADVANCED = /\bselect\b|\bover\s*\(/i;
const REL: Record<string, string> = { many_to_one: "N:1", one_to_many: "1:N", one_to_one: "1:1" };

type Ref = { cube: string; member: string };

function memberOf(draft: SemanticModelDraft, ref: Ref) {
  const cube = cubes(draft).find((c) => c.name === ref.cube);
  for (const kind of ["dimensions", "measures"] as const) {
    const member = objects(cube?.[kind]).find((m) => m.name === ref.member);
    if (member) return { member, kind };
  }
  return null;
}

const texts = (member: NativeObject) => [
  typeof member.sql === "string" ? member.sql : "",
  ...objects(member.filters).map((f) => (typeof f.sql === "string" ? f.sql : "")),
];


function directRefs(draft: SemanticModelDraft, cube: string, member: NativeObject) {
  const names = new Set(cubes(draft).map((c) => String(c.name)));
  const columns: { cube: string; column: string }[] = [];
  const members: Ref[] = [];
  for (const sql of texts(member)) {
    for (const [, owner, quoted, bare] of sql.matchAll(COLUMN_REF))
      columns.push({
        cube: owner === "CUBE" ? cube : owner,
        column: quoted ? quoted.replaceAll('""', '"') : bare,
      });
    for (const [, first, second] of sql.matchAll(MEMBER_REF)) {
      if (second) {
        if (first === "CUBE") members.push({ cube, member: second });
        else if (names.has(first)) members.push({ cube: first, member: second });
      } else if (first !== "CUBE" && !names.has(first)) members.push({ cube, member: first });
    }
  }
  return { columns, members };
}


export function memberColumns(
  draft: SemanticModelDraft,
  cube: string,
  member: string,
): { cube: string; columns: string[] }[] {
  const found = new Map<string, Set<string>>();
  const seen = new Set<string>();
  const walk = (ref: Ref) => {
    const key = `${ref.cube}.${ref.member}`;
    if (seen.has(key)) return;
    seen.add(key);
    const hit = memberOf(draft, ref);
    if (!hit) return;
    const { columns, members } = directRefs(draft, ref.cube, hit.member);
    for (const col of columns)
      found.set(col.cube, (found.get(col.cube) ?? new Set()).add(col.column));
    for (const next of members) walk(next);
  };
  walk({ cube, member });
  return [...found].map(([owner, columns]) => ({ cube: owner, columns: [...columns] }));
}


export function memberFlags(member: NativeObject, kind: MemberKind): LineageFlag[] {
  const flags: LineageFlag[] = [];
  const sql = typeof member.sql === "string" ? member.sql.trim() : "";
  if (kind === "measures" && AGGREGATES.has(String(member.type))) flags.push("aggregate");
  if (objects(member.filters).length) flags.push("filter");
  if ((sql && memberColumn(sql) === null) || member.case !== undefined) flags.push("compute");
  if (texts(member).some((text) => ADVANCED.test(text)) || member.sub_query === true)
    flags.push("advanced");
  return flags;
}

export type LineageNode = {
  id: string;
  kind: "source" | "cube" | "column" | "member" | "result";
  label: string;
  sublabel?: string;
  flags: LineageFlag[];
  depth: number;
  cube?: string;

  expression?: string;
  filters?: string[];
  sql?: string;
};
export type LineageEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
  flags: LineageFlag[];
};
export type Lineage = {
  nodes: LineageNode[];
  edges: LineageEdge[];
  counts: Record<LineageFlag, number>;
};

const emptyCounts = (): Record<LineageFlag, number> => ({
  filter: 0,
  compute: 0,
  aggregate: 0,
  advanced: 0,
});





export function buildLineage(
  draft: SemanticModelDraft,
  viewName: string,
  exposed: string[],
  sourceLabel: (cube: string) => string,
): Lineage {
  const view = objects(draft.native?.views).find((v) => v.name === viewName);
  const fields = view ? exposedMembers(draft, view).members : [];
  const nodes = new Map<string, LineageNode>();
  const edges = new Map<string, LineageEdge>();
  const link = (source: string, target: string, label?: string, flags: LineageFlag[] = []) => {
    const id = `${source}>${target}`;
    if (!edges.has(id)) edges.set(id, { id, source, target, label, flags });
  };
  const titleOf = (cube: string) => {
    const found = cubes(draft).find((c) => c.name === cube);
    return typeof found?.title === "string" && found.title ? found.title : cube;
  };
  const addCube = (cube: string) => {
    const id = `cube:${cube}`;
    if (nodes.has(id)) return id;
    nodes.set(`source:${cube}`, {
      id: `source:${cube}`,
      kind: "source",
      label: sourceLabel(cube),
      flags: [],
      depth: 0,
      cube,
    });
    nodes.set(id, {
      id,
      kind: "cube",
      label: titleOf(cube),
      sublabel: cube,
      flags: [],
      depth: 1,
      cube,
    });
    link(`source:${cube}`, id);
    return id;
  };

  const depthOf = new Map<string, number>();
  const visit = (ref: Ref, trail: Set<string>): string | null => {
    const id = `member:${ref.cube}.${ref.member}`;
    if (nodes.has(id)) return id;
    if (trail.has(id)) return null;
    const hit = memberOf(draft, ref);
    if (!hit) return null;
    const cubeId = addCube(ref.cube);
    const { member, kind } = hit;
    const { columns, members } = directRefs(draft, ref.cube, member);
    const filters = objects(member.filters)
      .map((f) => (typeof f.sql === "string" ? readableSql(f.sql) : ""))
      .filter(Boolean);
    const sql = typeof member.sql === "string" ? member.sql : "";
    let depth = 3;
    const upstream: string[] = [];
    for (const next of members) {
      const child = visit(next, new Set([...trail, id]));
      if (child) {
        upstream.push(child);
        depth = Math.max(depth, (depthOf.get(child) ?? 3) + 1);
      }
    }
    depthOf.set(id, depth);
    nodes.set(id, {
      id,
      kind: "member",
      label: typeof member.title === "string" && member.title ? member.title : ref.member,
      sublabel: describeMember(member, kind),
      flags: memberFlags(member, kind),
      depth,
      cube: ref.cube,
      expression: sql ? readableSql(sql) : undefined,
      filters,
      sql: sql || undefined,
    });
    for (const col of columns) {
      const owner = addCube(col.cube);
      const colId = `col:${col.cube}.${col.column}`;
      if (!nodes.has(colId))
        nodes.set(colId, {
          id: colId,
          kind: "column",
          label: col.column,
          flags: [],
          depth: 2,
          cube: col.cube,
        });
      link(owner, colId);
      link(colId, id);
    }
    for (const child of upstream) link(child, id);
    if (!columns.length && !upstream.length) link(cubeId, id);
    return id;
  };

  const results: string[] = [];
  for (const name of exposed) {
    const field = fields.find((f) => f.exposed === name);
    if (!field) continue;
    const hops = field.joinPath.split(".");
    hops.forEach((cube, i) => {
      addCube(cube);
      if (!i) return;
      const join = objects(cubes(draft).find((c) => c.name === hops[i - 1])?.joins).find(
        (j) => j.name === cube,
      );
      const sql = typeof join?.sql === "string" ? join.sql : "";
      const pairs = sql ? parseJoinKeys(sql, hops[i - 1], cube) : null;
      const keys = pairs?.map((p) => `${p.source} = ${p.target}`).join(", ");
      link(
        `cube:${hops[i - 1]}`,
        `cube:${cube}`,
        [REL[String(join?.relationship)] ?? "", keys ?? (sql ? readableSql(sql) : "")]
          .filter(Boolean)
          .join(" · "),
        sql && !pairs ? ["filter"] : [],
      );
    });
    const memberId = visit({ cube: field.cube, member: field.member }, new Set());
    if (!memberId) continue;
    const id = `result:${name}`;
    nodes.set(id, { id, kind: "result", label: name, flags: [], depth: 0 });
    results.push(id);
    link(memberId, id);
  }
  const last = Math.max(3, ...depthOf.values()) + 1;
  for (const id of results) nodes.get(id)!.depth = last;

  const counts = emptyCounts();
  for (const node of nodes.values())
    if (node.kind === "member") for (const flag of node.flags) counts[flag]++;
  for (const edge of edges.values()) for (const flag of edge.flags) counts[flag]++;
  return { nodes: [...nodes.values()], edges: [...edges.values()], counts };
}


export function collapsePassthrough(lineage: Lineage): Lineage {
  const kept = (node: LineageNode) =>
    node.kind !== "column" && (node.kind !== "member" || node.flags.length > 0);
  const byId = new Map(lineage.nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, LineageEdge[]>();
  for (const edge of lineage.edges)
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge]);

  const keptSources = (target: string, seen = new Set<string>()): LineageEdge[] =>
    (incoming.get(target) ?? []).flatMap((edge) => {
      const source = byId.get(edge.source);
      if (!source || seen.has(edge.source)) return [];
      if (kept(source)) return [edge];
      seen.add(edge.source);
      return keptSources(edge.source, seen);
    });
  const edges = new Map<string, LineageEdge>();
  for (const node of lineage.nodes) {
    if (!kept(node)) continue;
    for (const edge of keptSources(node.id)) {
      const id = `${edge.source}>${node.id}`;
      if (!edges.has(id)) edges.set(id, { ...edge, id, target: node.id });
    }
  }
  return { ...lineage, nodes: lineage.nodes.filter(kept), edges: [...edges.values()] };
}
