







import type { SemanticModelDraft } from "./contracts.gen";

type Member = { name?: unknown };
type Cube = { name?: unknown; dimensions?: unknown; measures?: unknown };

export function memberKeys(
  draft: Pick<SemanticModelDraft, "native"> | null | undefined,
): Set<string> {
  const out = new Set<string>();
  const cubes = (draft?.native as { cubes?: unknown } | null | undefined)?.cubes;
  for (const cube of Array.isArray(cubes) ? (cubes as Cube[]) : []) {
    if (typeof cube?.name !== "string") continue;
    for (const kind of ["dimensions", "measures"] as const) {
      const list = cube[kind];
      for (const member of Array.isArray(list) ? (list as Member[]) : [])
        if (typeof member?.name === "string") out.add(`${cube.name}.${member.name}`);
    }
  }
  return out;
}


export function trackRemoved(
  removed: ReadonlySet<string>,
  previous: Pick<SemanticModelDraft, "native">,
  next: Pick<SemanticModelDraft, "native">,
): Set<string> {
  const after = memberKeys(next);
  const out = new Set(removed);
  for (const key of memberKeys(previous)) if (!after.has(key)) out.add(key);
  return out;
}


export function recreatedOf(
  removed: ReadonlySet<string>,
  live: Pick<SemanticModelDraft, "native"> | null | undefined,
  current: Pick<SemanticModelDraft, "native">,
): string[] {
  const before = memberKeys(live);
  const now = memberKeys(current);
  return [...removed].filter((key) => before.has(key) && now.has(key)).sort();
}
