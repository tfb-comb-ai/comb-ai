import { translate } from "@/i18n/runtime";
import type {
  CollectionTableCandidate,
  CubeBinding,
  DatasetSpec,
  SemanticModelDraft,
} from "./contracts.gen";
import { modelIds, normalizeModel } from "./lineage";


export type NativeObject = Record<string, unknown>;
export function isObject(value: unknown): value is NativeObject {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function objects(value: unknown): NativeObject[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}
export function cubes(draft: SemanticModelDraft): NativeObject[] {
  return objects(draft.native?.cubes);
}

export type Selection =
  | { kind: "model" }
  | { kind: "cube"; name: string }
  | { kind: "join"; source: string; target: string }
  | { kind: "view"; name: string };
export type Relationship = "many_to_one" | "one_to_many" | "one_to_one";

export type JoinPair = { source: string; target: string };


export const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

const quote = (column: string) => `"${column.replaceAll('"', '""')}"`;
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const lastSegment = (path: unknown) =>
  String(path ?? "")
    .split(".")
    .at(-1) ?? "";





export function identifierFrom(text: string, fallback: string): string {
  const cleaned = text
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  if (!/[A-Za-z]/.test(cleaned)) return fallback;
  return (/^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned).slice(0, 128);
}


export function uniqueName(draft: SemanticModelDraft, base: string): string {
  const taken = new Set(
    [...cubes(draft), ...objects(draft.native?.views)].map((item) => String(item.name)),
  );
  let name = base.slice(0, 128);
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 127 - String(n).length)}_${n}`;
  return name;
}

function nodeHeight(rows: number): number {
  return Math.max(150, 72 + rows * 28);
}


function freeSlot(draft: SemanticModelDraft): { x: number; y: number } {
  const columns = [0, 1, 2, 3].map((index) => 60 + index * 320);
  const bottoms = columns.map((x) =>
    Math.max(
      70,
      ...cubes(draft).flatMap((cube) => {
        const at = draft.layout?.[String(cube.name)];
        if (at?.x === undefined || at.y === undefined || Math.abs(at.x - x) >= 280) return [];
        return [at.y + nodeHeight(objects(cube.dimensions).length) + 40];
      }),
    ),
  );
  const column = bottoms.indexOf(Math.min(...bottoms));
  return { x: columns[column], y: bottoms[column] };
}


export function dimensionType(columnType: string): "number" | "time" | "boolean" | "string" {
  return /decimal|int|float|double|number/.test(columnType)
    ? "number"
    : /date|time/.test(columnType)
      ? "time"
      : columnType === "boolean"
        ? "boolean"
        : "string";
}


const GROUPING_NUMBER =
  /(^|_)(id|code|key|no|num|number|seq|index|idx|year|quarter|month|week|day|hour|flag|type|status|level|rank|order|sort|lat|lng|lon|latitude|longitude)$/i;

const AVERAGED = /(^|_)(rate|ratio|pct|percent|percentage|price|avg|average)(_|$)/i;






export function measureAggregation(
  col: Pick<DatasetSpec["columns"][number], "column" | "type">,
  primaryKey: string[],
): "sum" | "avg" | null {
  if (dimensionType(col.type) !== "number" || primaryKey.includes(col.column)) return null;
  if (GROUPING_NUMBER.test(col.column)) return null;
  return AVERAGED.test(col.column) ? "avg" : "sum";
}

export type Aggregation = "count" | "count_distinct" | "sum" | "avg" | "min" | "max";

const SUFFIX: Record<Aggregation, string> = {
  count: "count",
  count_distinct: "distinct",
  sum: "sum",
  avg: "avg",
  min: "min",
  max: "max",
};
export const AGGREGATION_LABEL: Record<Aggregation, () => string> = {
  count: () => translate("common:count"),
  count_distinct: () => translate("common:distinctCount"),
  sum: () => translate("common:sum"),
  avg: () => translate("common:average"),
  min: () => translate("common:minimum"),
  max: () => translate("common:maximum"),
};

function unique(taken: ReadonlySet<string>, base: string): string {
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
  return name;
}





export function newMeasure(input: {
  type: Aggregation | "number";

  column?: string;

  label?: string;
  taken: ReadonlySet<string>;
}): NativeObject {
  const { type, column, label, taken } = input;
  if (type === "number") return { name: unique(taken, "measure"), type, sql: "" };
  const base = column
    ? `${IDENTIFIER.test(column) ? column : identifierFrom(column, "column")}_${SUFFIX[type]}`
    : SUFFIX[type];
  return {
    name: unique(taken, base),
    title: column ? `${label || column} ${AGGREGATION_LABEL[type]()}` : AGGREGATION_LABEL[type](),
    type,
    ...(column ? { sql: `{CUBE}.${quote(column)}` } : {}),
  };
}

function withNewCube(
  draft: SemanticModelDraft,
  base: string,
  title: string,
  columns: DatasetSpec["columns"],
  primaryKey: string[],
  binding: CubeBinding,
  position?: { x: number; y: number },
): SemanticModelDraft {
  const name = uniqueName(draft, base);
  const dimensions = columns
    .filter((col) => !measureAggregation(col, primaryKey))
    .map((col) => ({
      name: col.column,
      ...(col.label ? { title: col.label } : {}),
      ...(col.description ? { description: col.description } : {}),
      sql: `{CUBE}.${quote(col.column)}`,
      type: dimensionType(col.type),
      ...(primaryKey.includes(col.column) ? { primary_key: true } : {}),
    }));
  let count = "count";
  for (let n = 2; dimensions.some((d) => d.name === count); n++) count = `count_${n}`;
  const taken = new Set([...dimensions.map((d) => d.name), count]);
  const measures: NativeObject[] = [{ name: count, type: "count" }];
  for (const col of columns) {
    const type = measureAggregation(col, primaryKey);
    if (!type) continue;
    const measure = newMeasure({
      type,
      column: col.column,
      label: col.label || col.description,
      taken,
    });
    taken.add(String(measure.name));
    measures.push(col.description ? { ...measure, description: col.description } : measure);
  }
  const { x, y } = position ?? freeSlot(draft);
  return {
    ...draft,
    native: {
      ...draft.native,
      cubes: [
        ...cubes(draft),
        {
          name,
          ...(title && title !== name ? { title } : {}),
          dimensions,
          measures,
          joins: [],
        },
      ],
    },
    bindings: { ...draft.bindings, [name]: binding },
    layout: { ...draft.layout, [name]: { x, y, role: "" } },
  };
}


const RANDOM_TABLE_ID = /^t_[0-9a-f]{32}$/i;


const GENERATED_TABLE_ID = /^(?:.+_)?tbl_(.+)_[a-z0-9]{4}$/;






const readableTableId = (id: string) =>
  RANDOM_TABLE_ID.test(id) ? "table" : (GENERATED_TABLE_ID.exec(id)?.[1] ?? id);


export function addCubeFromCandidate(
  draft: SemanticModelDraft,
  candidate: CollectionTableCandidate,
  position?: { x: number; y: number },
): SemanticModelDraft {

  return withNewCube(
    draft,
    identifierFrom(candidate.name, identifierFrom(readableTableId(candidate.table_id), "table")),
    candidate.name,
    candidate.dataset?.columns ?? candidate.columns,
    candidate.dataset?.primary_key ?? candidate.grain,
    {
      collection_id: candidate.collection_id,
      definition_revision: candidate.definition_revision,
      table_id: candidate.table_id,
      version: null,
    },
    position,
  );
}


export function addCube(
  draft: SemanticModelDraft,
  dataset: DatasetSpec,
  binding?: CubeBinding,
  position?: { x: number; y: number },
): SemanticModelDraft {
  return withNewCube(
    draft,
    identifierFrom(dataset.name, identifierFrom(readableTableId(dataset.id), "table")),
    dataset.name,
    dataset.columns,
    dataset.primary_key ?? [],
    binding ?? { dataset_id: dataset.id, version: null },
    position,
  );
}

export type WarehouseSource = {
  registration_id: string;
  schema_name: string;
  columns: DatasetSpec["columns"];
  primary_key: string[];
} & (
  | { table: string; sql?: undefined; name?: undefined }

  | { sql: string; name: string; table?: undefined }
);





export function addCubeFromWarehouse(
  draft: SemanticModelDraft,
  source: WarehouseSource,
  position?: { x: number; y: number },
): SemanticModelDraft {
  const label = source.sql !== undefined ? source.name : source.table;
  return withNewCube(
    draft,
    identifierFrom(label, "table"),
    label,
    source.columns,
    source.primary_key,
    {
      registration_id: source.registration_id,
      schema_name: source.schema_name,
      ...(source.sql !== undefined ? { sql: source.sql } : { table: source.table }),
      primary_key: source.primary_key,
      columns: source.columns,
    },
    position,
  );
}


export function draftSource(
  draft: SemanticModelDraft,
): { kind: "empty" } | { kind: "local" } | { kind: "warehouse"; registration_id: string } {
  const bindings = Object.values(draft.bindings ?? {});
  if (bindings.length === 0) return { kind: "empty" };
  const registration = bindings.find((b) => b.registration_id)?.registration_id;
  return registration ? { kind: "warehouse", registration_id: registration } : { kind: "local" };
}


function mapStrings(value: unknown, fn: (text: string, key: string) => string, key = ""): unknown {
  if (typeof value === "string") return fn(value, key);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, fn, key));
  if (isObject(value))
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn, k)]));
  return value;
}

const MEMBER_LISTS = new Set([
  "measures",
  "dimensions",
  "segments",
  "time_dimension",
  "drill_members",
]);






function carryLineage(
  before: SemanticModelDraft,
  after: SemanticModelDraft,
  from: string,
  to: string,
  moved: (key: string) => string = (key) => key,
): SemanticModelDraft {
  const ids = modelIds(before.native, before.lineage ?? {});
  const lineage: Record<string, string> = {};
  for (const [key, value] of Object.entries(before.lineage ?? {}))
    if (key !== from) lineage[moved(key)] = value;
  lineage[to] = ids[from] ?? from;
  return { ...after, lineage: normalizeModel(after.native, lineage) };
}





export function keepLineage(
  before: SemanticModelDraft,
  after: SemanticModelDraft,
): SemanticModelDraft {
  const lineage = after.lineage ?? {};
  if (!Object.keys(lineage).length) return after;
  const had = new Set(Object.keys(modelIds(before.native, before.lineage ?? {})));
  const has = new Set(Object.keys(modelIds(after.native, lineage)));
  const kept = Object.fromEntries(
    Object.entries(lineage).filter(([path]) => has.has(path) || !had.has(path)),
  );
  return Object.keys(kept).length === Object.keys(lineage).length
    ? after
    : { ...after, lineage: kept };
}


export function renameCube(
  draft: SemanticModelDraft,
  from: string,
  to: string,
): SemanticModelDraft {
  if (from === to || !cubes(draft).some((cube) => cube.name === from)) return draft;
  const memberKeys = new Map<string, string>();
  for (const exposed of exposedViewMembers(draft)) {
    if (exposed.cube === from && exposed.prefixed && !exposed.explicitAlias)
      memberKeys.set(exposed.key, `${exposed.view}.${to}_${exposed.member}`);
  }
  const token = new RegExp(`\\{${escapeRegExp(from)}(?=[}.])`, "g");
  const native = mapStrings(draft.native ?? {}, (text, key) => {
    if (key === "sql") return text.replace(token, () => `{${to}`);
    if (key === "join_path")
      return text
        .split(".")
        .map((segment) => (segment === from ? to : segment))
        .join(".");
    return MEMBER_LISTS.has(key) && text.startsWith(`${from}.`)
      ? `${to}${text.slice(from.length)}`
      : text;
  }) as NativeObject;
  const renameKey = <T>(record?: Record<string, T>) =>
    record && Object.fromEntries(Object.entries(record).map(([k, v]) => [k === from ? to : k, v]));
  const next: SemanticModelDraft = {
    ...draft,
    native: {
      ...native,
      cubes: (native.cubes as unknown[]).map((cube) =>
        isObject(cube)
          ? {
              ...cube,
              ...(cube.name === from ? { name: to } : {}),
              ...(Array.isArray(cube.joins)
                ? {
                    joins: cube.joins.map((join) =>
                      isObject(join) && join.name === from ? { ...join, name: to } : join,
                    ),
                  }
                : {}),
            }
          : cube,
      ),
    },
    bindings: renameKey(draft.bindings),
    layout: renameKey(draft.layout),
    member_localizations:
      draft.member_localizations &&
      Object.fromEntries(
        Object.entries(draft.member_localizations).map(([key, value]) => [
          key.startsWith(`${from}.`)
            ? `${to}${key.slice(from.length)}`
            : (memberKeys.get(key) ?? key),
          value,
        ]),
      ),
  };

  return carryLineage(draft, next, from, to, (key) =>
    key.startsWith(`${from}.`) ? `${to}${key.slice(from.length)}` : key,
  );
}





export function renameMember(
  draft: SemanticModelDraft,
  cube: string,
  kind: "dimensions" | "measures" | "segments",
  from: string,
  to: string,
): SemanticModelDraft {
  const owner = cubes(draft).find((c) => c.name === cube);
  if (from === to || !objects(owner?.[kind]).some((member) => member.name === from)) return draft;
  const member = escapeRegExp(from);
  const qualified = new RegExp(`\\{${escapeRegExp(cube)}\\.${member}\\}`, "g");
  const local = new RegExp(`\\{((?:CUBE|${escapeRegExp(cube)})\\.)?${member}\\}`, "g");
  const ref = (text: string) =>
    text === from
      ? to
      : text === `CUBE.${from}`
        ? `CUBE.${to}`
        : text === `${cube}.${from}`
          ? `${cube}.${to}`
          : text;
  const native = mapStrings(draft.native ?? {}, (text, key) =>
    key === "sql"
      ? text.replace(qualified, () => `{${cube}.${to}}`)
      : MEMBER_LISTS.has(key) && text === `${cube}.${from}`
        ? `${cube}.${to}`
        : text,
  ) as NativeObject;
  const rename = (items: unknown) =>
    Array.isArray(items)
      ? items.map((item) =>
          item === from ? to : isObject(item) && item.name === from ? { ...item, name: to } : item,
        )
      : items;
  const memberKeys = new Map([[`${cube}.${from}`, `${cube}.${to}`]]);
  for (const exposed of exposedViewMembers(draft)) {
    if (exposed.cube === cube && exposed.member === from && !exposed.explicitAlias)
      memberKeys.set(exposed.key, `${exposed.view}.${exposed.prefixed ? `${cube}_` : ""}${to}`);
  }
  const next: SemanticModelDraft = {
    ...draft,
    member_localizations:
      draft.member_localizations &&
      Object.fromEntries(
        Object.entries(draft.member_localizations).map(([key, value]) => [
          memberKeys.get(key) ?? key,
          value,
        ]),
      ),
    native: {
      ...native,
      cubes: (native.cubes as unknown[]).map((c) => {
        if (!isObject(c) || c.name !== cube) return c;
        const patched = mapStrings(c, (text, key) =>
          key === "sql"
            ? text.replace(local, (_match, prefix: string | undefined) => `{${prefix ?? ""}${to}}`)
            : MEMBER_LISTS.has(key)
              ? ref(text)
              : text,
        ) as NativeObject;
        return { ...patched, [kind]: rename(patched[kind]) };
      }),
      ...(Array.isArray(native.views)
        ? {
            views: native.views.map((view) =>
              isObject(view) && Array.isArray(view.cubes)
                ? {
                    ...view,
                    cubes: view.cubes.map((path) =>
                      isObject(path) && lastSegment(path.join_path) === cube
                        ? {
                            ...path,
                            ...(Array.isArray(path.includes)
                              ? { includes: rename(path.includes) }
                              : {}),
                            ...(Array.isArray(path.excludes)
                              ? { excludes: rename(path.excludes) }
                              : {}),
                          }
                        : path,
                    ),
                  }
                : view,
            ),
          }
        : {}),
    },
  };
  return carryLineage(draft, next, `${cube}.${from}`, `${cube}.${to}`);
}


export function memberColumn(sql: unknown): string | null {
  const match =
    typeof sql === "string" && /^\{CUBE\}\.(?:"((?:[^"]|"")+)"|([A-Za-z_]\w*))$/.exec(sql.trim());
  return match ? (match[2] ?? match[1].replaceAll('""', '"')) : null;
}

const AGG_LABEL: Record<string, string> = {
  get count() {
    return translate("host:m_21179deb9a74");
  },
  get count_distinct() {
    return translate("host:m_1e96cd1f49bf");
  },
  get count_distinct_approx() {
    return translate("host:m_09d77f57fe5c");
  },
  get sum() {
    return translate("host:m_2819237ddb01");
  },
  get avg() {
    return translate("host:m_a49ffd73bc85");
  },
  get min() {
    return translate("host:m_d80c21a20490");
  },
  get max() {
    return translate("host:m_9730c15f3c19");
  },
};

export function readableSql(sql: string): string {
  return sql
    .replace(/\{(?:CUBE|[A-Za-z_]\w*)\}\."((?:[^"]|"")+)"/g, (_, col: string) =>
      col.replaceAll('""', '"'),
    )
    .replace(/\{(?:CUBE|[A-Za-z_]\w*)\}\.([A-Za-z_]\w*)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}






export function describeMember(member: NativeObject, kind: "dimensions" | "measures"): string {
  const sql = typeof member.sql === "string" ? member.sql : "";
  const column = memberColumn(sql);
  if (kind === "dimensions")
    return column
      ? translate("host:m_b74ca7537096", { v0: column })
      : sql
        ? readableSql(sql)
        : translate("host:m_4bdc37c3470b");
  const type = String(member.type ?? "");
  const filters = objects(member.filters)
    .map((f) => (typeof f.sql === "string" ? readableSql(f.sql) : ""))
    .filter(Boolean);
  let head: string;
  if (type === "number") {

    const refs = [
      ...new Set(
        [...sql.matchAll(/\{(?:CUBE\.)?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)\}/g)].map((m) => m[1]),
      ),
    ].filter((ref) => ref !== "CUBE");
    head = refs.length
      ? translate("host:m_dfee40365127", { v0: refs.join("、") })
      : sql
        ? `= ${readableSql(sql)}`
        : translate("host:m_015dd2c196ad");
  } else {
    const label = AGG_LABEL[type] ?? type;
    const target = column ?? (sql ? readableSql(sql) : "");
    head = target ? `${label} ${target}` : label;
  }
  return [head, ...filters].join(" · ");
}



const REF = String.raw`\{([A-Za-z_]\w*)\}\.(?:"((?:[^"]|"")+)"|([A-Za-z_]\w*)(?!\w))`;






export function parseJoinKeys(sql: string, source: string, target: string): JoinPair[] | null {
  const conjunct = new RegExp(String.raw`\s*${REF}\s*=\s*${REF}\s*(?:(AND)\b|$)`, "iy");
  const pairs: JoinPair[] = [];
  let more = true;
  while (more) {
    const match = conjunct.exec(sql);
    if (!match) return null;
    const left = { cube: match[1], column: match[3] ?? match[2].replaceAll('""', '"') };
    const right = { cube: match[4], column: match[6] ?? match[5].replaceAll('""', '"') };
    const isSource = (cube: string) => cube === "CUBE" || cube === source;
    if (isSource(left.cube) && right.cube === target)
      pairs.push({ source: left.column, target: right.column });
    else if (left.cube === target && isSource(right.cube))
      pairs.push({ source: right.column, target: left.column });
    else return null;
    more = !!match[7];
  }
  return pairs;
}

export function joinSql(target: string, pairs: JoinPair[]): string {
  return pairs
    .map((pair) => `{CUBE}.${quote(pair.source)} = {${target}}.${quote(pair.target)}`)
    .join(" AND ");
}


export function inferRelationship(
  sourcePk: string[],
  targetPk: string[],
  pairs: JoinPair[],
): { relationship: Relationship | null; missingTargetPk: string[] } {
  const sourceCols = new Set(pairs.map((pair) => pair.source));
  const targetCols = new Set(pairs.map((pair) => pair.target));
  const covers = (pk: string[], cols: Set<string>) => pk.length > 0 && pk.every((c) => cols.has(c));
  const sourceFull = covers(sourcePk, sourceCols);
  const targetFull = covers(targetPk, targetCols);
  if (sourceFull && targetFull) return { relationship: "one_to_one", missingTargetPk: [] };
  if (targetFull) return { relationship: "many_to_one", missingTargetPk: [] };
  if (sourceFull) return { relationship: "one_to_many", missingTargetPk: [] };


  const covered = targetPk.filter((c) => targetCols.has(c));
  if (targetPk.length > 1 && covered.length)
    return {
      relationship: "many_to_one",
      missingTargetPk: targetPk.filter((c) => !targetCols.has(c)),
    };
  return { relationship: null, missingTargetPk: [] };
}

export function findJoin(
  draft: SemanticModelDraft,
  source: string,
  target: string,
): NativeObject | undefined {
  return objects(cubes(draft).find((cube) => cube.name === source)?.joins).find(
    (join) => join.name === target,
  );
}

export function upsertJoin(
  draft: SemanticModelDraft,
  source: string,
  target: string,
  patch: NativeObject,
): SemanticModelDraft {
  const joins = objects(cubes(draft).find((cube) => cube.name === source)?.joins);
  return patchCube(draft, source, {
    joins: joins.some((join) => join.name === target)
      ? joins.map((join) => (join.name === target ? { ...join, ...patch, name: target } : join))
      : [...joins, { name: target, ...patch }],
  });
}






export function pairTwoWayJoins<
  T extends { source: string; target: string; relationship?: unknown; pairs: JoinPair[] | null },
>(joins: T[]): (T & { reverse?: T })[] {
  const keys = (pairs: JoinPair[], flip: boolean) =>
    pairs
      .map((p) => (flip ? `${p.target}=${p.source}` : `${p.source}=${p.target}`))
      .sort()
      .join("&");
  const used = new Set<T>();
  const out: (T & { reverse?: T })[] = [];
  for (const join of joins) {
    if (used.has(join)) continue;
    used.add(join);
    const reverse = joins.find(
      (other) =>
        !used.has(other) &&
        other.source === join.target &&
        other.target === join.source &&
        !!join.pairs?.length &&
        !!other.pairs?.length &&
        keys(join.pairs, false) === keys(other.pairs, true),
    );
    if (!reverse) {
      out.push(join);
      continue;
    }
    used.add(reverse);
    const [main, back] =
      reverse.relationship === "many_to_one" && join.relationship !== "many_to_one"
        ? [reverse, join]
        : [join, reverse];
    out.push({ ...main, reverse: back });
  }
  return out;
}

export function removeJoin(
  draft: SemanticModelDraft,
  source: string,
  target: string,
): SemanticModelDraft {
  const joins = objects(cubes(draft).find((cube) => cube.name === source)?.joins);
  return patchCube(draft, source, { joins: joins.filter((join) => join.name !== target) });
}

const FLIPPED: Record<string, string> = {
  many_to_one: "one_to_many",
  one_to_many: "many_to_one",
};


export function reverseJoin(
  draft: SemanticModelDraft,
  source: string,
  target: string,
): SemanticModelDraft | null {
  const join = findJoin(draft, source, target);
  if (!join || findJoin(draft, target, source)) return null;
  const pairs = parseJoinKeys(String(join.sql ?? ""), source, target);
  if (!pairs) return null;
  const { name: _name, sql: _sql, relationship, ...rest } = join;
  const reversed = upsertJoin(draft, target, source, {
    ...rest,
    ...(relationship === undefined
      ? {}
      : { relationship: FLIPPED[String(relationship)] ?? relationship }),
    sql: joinSql(
      source,
      pairs.map((pair) => ({ source: pair.target, target: pair.source })),
    ),
  });
  return removeJoin(reversed, source, target);
}


export function duplicateAsRole(
  draft: SemanticModelDraft,
  name: string,
): { draft: SemanticModelDraft; name: string } | null {
  const source = cubes(draft).find((cube) => cube.name === name);
  const binding = draft.bindings?.[name];
  if (!source || !binding) return null;
  const copy = uniqueName(draft, `${name}_copy`);
  const position = draft.layout?.[name];
  return {
    name: copy,
    draft: {
      ...draft,
      native: {
        ...draft.native,
        cubes: [...cubes(draft), { ...structuredClone(source), name: copy, joins: [] }],
      },
      bindings: { ...draft.bindings, [copy]: binding },
      layout: {
        ...draft.layout,
        [copy]: {
          x: (position?.x ?? 60) + 40,
          y: (position?.y ?? 70) + 180,
          role: position?.role ?? "",
        },
      },
    },
  };
}


function exposedViewMembers(draft: SemanticModelDraft) {
  const references: {
    key: string;
    view: string;
    cube: string;
    member: string;
    prefixed: boolean;
    explicitAlias: boolean;
  }[] = [];
  for (const view of objects(draft.native?.views)) {
    for (const path of objects(view.cubes)) {
      const owner = cubes(draft).find((cube) => cube.name === lastSegment(path.join_path));
      if (!owner) continue;
      const members = ["dimensions", "measures", "segments"].flatMap((kind) =>
        objects(owner[kind]).map((member) => String(member.name)),
      );
      const includes = Array.isArray(path.includes) ? path.includes : members;
      const excludes = Array.isArray(path.excludes) ? path.excludes : [];
      const entries = includes.includes("*")
        ? [...members, ...includes.filter((item) => item !== "*")]
        : includes;
      for (const entry of entries) {
        const name = typeof entry === "string" ? entry : isObject(entry) ? String(entry.name) : "";
        if (
          !members.includes(name) ||
          excludes.some(
            (excluded) => excluded === name || (isObject(excluded) && excluded.name === name),
          )
        )
          continue;
        const explicitAlias = isObject(entry) && typeof entry.alias === "string";
        const alias = explicitAlias
          ? String(entry.alias)
          : path.prefix
            ? `${String(owner.name)}_${name}`
            : name;
        references.push({
          key: `${String(view.name)}.${alias}`,
          view: String(view.name),
          cube: String(owner.name),
          member: name,
          prefixed: !!path.prefix,
          explicitAlias,
        });
      }
    }
  }
  return references;
}


function exposedMemberKeys(draft: SemanticModelDraft): Set<string> {
  const keys = new Set<string>();
  for (const cube of cubes(draft)) {
    for (const kind of ["dimensions", "measures", "segments"])
      for (const member of objects(cube[kind]))
        keys.add(`${String(cube.name)}.${String(member.name)}`);
  }
  for (const exposed of exposedViewMembers(draft)) keys.add(exposed.key);
  return keys;
}
function pruneRemovedMemberTranslations(
  before: SemanticModelDraft,
  after: SemanticModelDraft,
): SemanticModelDraft {
  if (!before.member_localizations) return after;
  const oldKeys = exposedMemberKeys(before),
    currentKeys = exposedMemberKeys(after);
  return {
    ...after,
    member_localizations: Object.fromEntries(
      Object.entries(after.member_localizations ?? {}).filter(
        ([key]) => !oldKeys.has(key) || currentKeys.has(key),
      ),
    ),
  };
}


export function removeCube(draft: SemanticModelDraft, name: string): SemanticModelDraft {
  const bindings = { ...draft.bindings };
  const layout = { ...draft.layout };
  delete bindings[name];
  delete layout[name];
  return pruneRemovedMemberTranslations(draft, {
    ...draft,
    bindings,
    layout,
    member_localizations:
      draft.member_localizations &&
      Object.fromEntries(
        Object.entries(draft.member_localizations).filter(([key]) => !key.startsWith(`${name}.`)),
      ),
    native: {
      ...draft.native,
      cubes: cubes(draft)
        .filter((cube) => cube.name !== name)
        .map((cube) =>
          Array.isArray(cube.joins)
            ? { ...cube, joins: objects(cube.joins).filter((join) => join.name !== name) }
            : cube,
        ),
      views: objects(draft.native?.views).map((view) => ({
        ...view,
        cubes: objects(view.cubes).filter(
          (path) => !String(path.join_path).split(".").includes(name),
        ),
      })),
    },
  });
}


export function removeView(draft: SemanticModelDraft, name: string): SemanticModelDraft {
  const { [name]: _gone, ...viewLocalizations } = draft.view_localizations ?? {};
  return pruneRemovedMemberTranslations(draft, {
    ...draft,
    ...(draft.view_localizations ? { view_localizations: viewLocalizations } : {}),
    native: {
      ...draft.native,
      views: objects(draft.native?.views).filter((view) => view.name !== name),
    },
  });
}

export function viewsUsingCube(draft: SemanticModelDraft, name: string): string[] {
  return objects(draft.native?.views)
    .filter((view) =>
      objects(view.cubes).some((path) => String(path.join_path).split(".").includes(name)),
    )
    .map((view) => String(view.name));
}


export function issueTarget(path: string[]): Selection {
  const [root, name, section, target] = path;
  if (root === "cubes" && name !== undefined)
    return section === "joins" && target !== undefined
      ? { kind: "join", source: name, target }
      : { kind: "cube", name };
  if (root === "views" && name !== undefined) return { kind: "view", name };
  return { kind: "model" };
}


export function arrangeCubes(
  draft: SemanticModelDraft,
  rowCounts?: Record<string, number>,
): SemanticModelDraft {
  const items = cubes(draft);
  const names = items.map((item) => String(item.name));
  const known = new Set(names);
  const incoming = new Map(names.map((name) => [name, 0]));
  const outgoing = new Map(names.map((name) => [name, [] as string[]]));
  for (const item of items) {
    const source = String(item.name);
    for (const join of objects(item.joins)) {
      const target = String(join.name);
      if (!known.has(target) || target === source) continue;
      outgoing.get(source)?.push(target);
      incoming.set(target, (incoming.get(target) ?? 0) + 1);
    }
  }
  const level = new Map(names.map((name) => [name, 0]));
  const queue = names.filter((name) => incoming.get(name) === 0);
  for (let index = 0; index < queue.length; index++) {
    const source = queue[index];
    for (const target of outgoing.get(source) ?? []) {
      level.set(target, Math.max(level.get(target) ?? 0, (level.get(source) ?? 0) + 1));
      incoming.set(target, (incoming.get(target) ?? 0) - 1);
      if (incoming.get(target) === 0) queue.push(target);
    }
  }
  const heights = new Map<number, number>();
  const layout = { ...draft.layout };
  for (const item of items) {
    const name = String(item.name);
    const column = level.get(name) ?? 0;
    const y = heights.get(column) ?? 60;
    layout[name] = { ...layout[name], x: 60 + column * 360, y, role: layout[name]?.role ?? "" };
    const rows = rowCounts?.[name] ?? objects(item.dimensions).length;
    heights.set(column, y + nodeHeight(rows) + 72);
  }
  return { ...draft, layout };
}
export function patchCube(
  draft: SemanticModelDraft,
  name: string,
  patch: NativeObject,
): SemanticModelDraft {
  return pruneRemovedMemberTranslations(draft, {
    ...draft,
    native: {
      ...draft.native,
      cubes: cubes(draft).map((c) => (c.name === name ? { ...c, ...patch } : c)),
    },
  });
}
export function physicalType(column: DatasetSpec["columns"][number]): string {
  return column.type === "decimal"
    ? `decimal(${column.precision ?? 38},${column.scale ?? 6})`
    : column.type;
}










export function latestCandidate(
  candidates: CollectionTableCandidate[],
  binding: Pick<CubeBinding, "collection_id" | "table_id"> | undefined,
): CollectionTableCandidate | undefined {
  if (!binding?.collection_id || !binding.table_id) return undefined;
  const same = candidates.filter(
    (c) => c.collection_id === binding.collection_id && c.table_id === binding.table_id,
  );
  return same.find((c) => c.available) ?? same[0];
}






export function liveBindings(
  bindings: SemanticModelDraft["bindings"],
  candidates: CollectionTableCandidate[] | undefined,
): SemanticModelDraft["bindings"] {
  if (!bindings || !candidates?.length) return bindings;
  return Object.fromEntries(
    Object.entries(bindings).map(([cube, binding]) => {
      const latest = latestCandidate(candidates, binding);
      return [
        cube,
        latest ? { ...binding, definition_revision: latest.definition_revision } : binding,
      ];
    }),
  );
}






export function softenUnpublished<
  I extends { severity: string; code: string; path: string[]; message: string },
>(
  issues: I[],
  bindings: Record<string, { collection_id?: string | null }> | null | undefined,
  drafted: Set<string>,
): I[] {
  return issues.map((issue) => {
    const [root, cube, leaf] = issue.path;
    if (issue.code !== "binding_unavailable" || root !== "cubes" || leaf !== "binding")
      return issue;
    const code = bindings?.[cube]?.collection_id?.replace(/__[0-9a-f]{8}$/, "");
    if (!code || !drafted.has(code)) return issue;
    return { ...issue, severity: "info", message: translate("host:m_52ab0744f2f4", { v0: code }) };
  });
}






export function splitUnpublished<T extends { collection_id: string }>(
  missing: T[],
  drafted: ReadonlySet<string>,
): { unpublished: T[]; missing: T[] } {
  const inDraft = (m: T) =>
    drafted.has(m.collection_id) || drafted.has(m.collection_id.replace(/__[0-9a-f]{8}$/, ""));
  return { unpublished: missing.filter(inDraft), missing: missing.filter((m) => !inDraft(m)) };
}

export function missingBindings(
  draft: SemanticModelDraft,
  candidates: CollectionTableCandidate[],
): { cube: string; collection_id: string; table_id: string }[] {
  return Object.entries(draft.bindings ?? {}).flatMap(([cube, binding]) =>
    binding.collection_id &&
    binding.table_id &&
    !candidates.some(
      (c) =>
        c.available && c.collection_id === binding.collection_id && c.table_id === binding.table_id,
    )
      ? [{ cube, collection_id: binding.collection_id, table_id: binding.table_id }]
      : [],
  );
}
