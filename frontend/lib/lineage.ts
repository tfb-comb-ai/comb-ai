












type Named = { name: string } & Record<string, unknown>;
type Native = Record<string, unknown> | null | undefined;
export type Lineage = Record<string, string>;

export const MEMBER_KINDS = ["dimensions", "measures", "segments"] as const;


function free(wanted: string, claimed: Set<string>): string {
  if (!claimed.has(wanted)) return wanted;
  let n = 2;
  while (claimed.has(`${wanted}~${n}`)) n++;
  return `${wanted}~${n}`;
}

function objects(value: unknown): Named[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is Named =>
      !!item && typeof item === "object" && typeof (item as Named).name === "string",
  );
}




function modelShape(native: Native): {
  tops: string[];
  members: { path: string; cube: string; member: string }[];
} {
  const tops: string[] = [];
  const members: { path: string; cube: string; member: string }[] = [];
  for (const cube of objects(native?.cubes)) {
    tops.push(cube.name);
    for (const kind of MEMBER_KINDS)
      for (const member of objects(cube[kind]))
        members.push({ path: `${cube.name}.${member.name}`, cube: cube.name, member: member.name });
  }
  for (const view of objects(native?.views)) tops.push(view.name);
  return { tops, members };
}


export function modelIds(native: Native, lineage: Lineage = {}): Record<string, string> {
  const { tops, members } = modelShape(native);
  const ids: Record<string, string> = {};
  for (const name of tops) ids[name] = lineage[name] || name;
  for (const { path, cube, member } of members)
    ids[path] = lineage[path] || `${ids[cube]}.${member}`;
  return ids;
}


export function normalizeModel(native: Native, lineage: Lineage = {}): Lineage {
  const { tops, members } = modelShape(native);
  const claimed = new Set<string>();
  const final: Record<string, string> = {};
  const has = (path: string) =>
    Object.prototype.hasOwnProperty.call(lineage, path) && !!lineage[path];

  const settle = (paths: string[], fallback: (path: string) => string) => {
    for (const path of paths)
      if (has(path)) {
        final[path] = free(lineage[path], claimed);
        claimed.add(final[path]);
      }
    for (const path of paths)
      if (!has(path)) {
        final[path] = free(fallback(path), claimed);
        claimed.add(final[path]);
      }
  };

  settle(tops, (name) => name);
  const owner = new Map(members.map((m) => [m.path, m]));
  settle([...owner.keys()], (path) => {
    const m = owner.get(path)!;
    return `${final[m.cube]}.${m.member}`;
  });

  const out: Lineage = {};
  for (const name of tops) if (final[name] !== name) out[name] = final[name];
  for (const [path, m] of owner)
    if (final[path] !== `${final[m.cube]}.${m.member}`) out[path] = final[path];
  return out;
}




export type TableLineage = { columns?: Record<string, string> };
type TableLike = {
  id: string;
  columns?: { column: string }[] | null;
  lineage?: TableLineage | null;
};

function tableColumns(table: TableLike, outputs: Record<string, string[]>): string[] {
  const names = (table.columns ?? []).map((c) => c.column).filter(Boolean);
  for (const name of outputs[table.id] ?? []) if (!names.includes(name)) names.push(name);
  return names;
}


export function datasetIds(
  tables: TableLike[],
  outputColumns: Record<string, string[]> = {},
): Record<string, string> {
  const ids: Record<string, string> = {};
  for (const table of tables) {
    const recorded = table.lineage?.columns ?? {};
    for (const column of tableColumns(table, outputColumns))
      ids[`${table.id}.${column}`] = recorded[column] || `${table.id}.${column}`;
  }
  return ids;
}


export function normalizeDataset(
  tables: TableLike[],
  outputColumns: Record<string, string[]> = {},
): Record<string, TableLineage | null> {
  const claimed = new Set<string>();
  const out: Record<string, TableLineage | null> = {};
  for (const table of tables) {
    const known = tableColumns(table, outputColumns);
    const kept = Object.fromEntries(
      Object.entries(table.lineage?.columns ?? {}).filter(
        ([c, v]) => !!v && (!known.length || known.includes(c)),
      ),
    );
    const order = [
      ...known.filter((c) => c in kept),
      ...Object.keys(kept).filter((c) => !known.includes(c)),
    ];
    const final: Record<string, string> = {};
    for (const column of order) {
      final[column] = free(kept[column], claimed);
      claimed.add(final[column]);
    }
    for (const column of known)
      if (!(column in final)) {
        final[column] = free(`${table.id}.${column}`, claimed);
        claimed.add(final[column]);
      }
    const explicit = Object.fromEntries(
      Object.entries(final).filter(([c, v]) => v !== `${table.id}.${c}`),
    );
    out[table.id] = Object.keys(explicit).length ? { columns: explicit } : null;
  }
  return out;
}
