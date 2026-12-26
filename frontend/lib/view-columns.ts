





import type { SemanticModelDraft } from "./contracts.gen";
import { cubes, objects, type NativeObject } from "./semantic-model";
import { exposedMembers, readView, type ExposedMember } from "./semantic-view";

export type MemberKind = ExposedMember["kind"];
export const KIND_ORDER: MemberKind[] = ["dimension", "measure", "segment"];

type Named = { name: string; title?: string };


export const displayName = (item: Named): string => item.title || item.name;

const collator = new Intl.Collator(["zh-Hans-CN", "en"], { sensitivity: "base", numeric: true });


export function sortByName<T extends Named>(items: T[]): T[] {
  return [...items].sort(
    (a, b) => collator.compare(displayName(a), displayName(b)) || collator.compare(a.name, b.name),
  );
}

export type KindGroup<T> = { kind: MemberKind | "missing"; items: T[] };


export function groupByKind<T extends Named & { kind?: MemberKind }>(items: T[]): KindGroup<T>[] {
  const groups: KindGroup<T>[] = [...KIND_ORDER, "missing" as const].map((kind) => ({
    kind,
    items: sortByName(items.filter((item) => (item.kind ?? "missing") === kind)),
  }));
  return groups.filter((group) => group.items.length > 0);
}


export const cubeLabel = (cube: { name: string; title?: string }): string => displayName(cube);

export type ColumnRow = {

  key: string;
  joinPath: string;
  cube: string;
  cubeTitle: string;
  member: string;
  title: string;
  kind: MemberKind;

  exposed: string;
  alias?: string;

  type?: string;
  sql?: string;
};


export function columnRows(draft: SemanticModelDraft, view: NativeObject): ColumnRow[] {
  const byName = new Map(cubes(draft).map((cube) => [String(cube.name), cube]));
  const read = readView(draft, view);
  const aliases = new Map<string, string>();
  if (read.ok)
    for (const path of read.model.paths)
      for (const item of path.includes)
        if (item.alias) aliases.set(`${path.joinPath}|${item.name}`, item.alias);

  const rows = exposedMembers(draft, view).members.map((member): ColumnRow => {
    const cube = byName.get(member.cube);
    const source = (["dimensions", "measures", "segments"] as const)
      .flatMap((key) => objects(cube?.[key]))
      .find((m) => String(m.name) === member.member);
    const key = `${member.joinPath}|${member.member}`;
    return {
      key,
      joinPath: member.joinPath,
      cube: member.cube,
      cubeTitle: cubeLabel({
        name: member.cube,
        title: typeof cube?.title === "string" ? cube.title : undefined,
      }),
      member: member.member,
      title: typeof source?.title === "string" ? source.title : "",
      kind: member.kind,
      exposed: member.exposed,
      ...(aliases.has(key) ? { alias: aliases.get(key) } : {}),
      ...(typeof source?.type === "string" ? { type: source.type } : {}),
      ...(typeof source?.sql === "string" ? { sql: source.sql } : {}),
    };
  });
  return groupByKind(rows.map((row) => ({ ...row, name: row.member }))).flatMap((group) =>
    group.items.map(({ name: _name, ...row }) => row as ColumnRow),
  );
}
