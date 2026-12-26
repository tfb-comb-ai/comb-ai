



import { inSpace } from "./space-scope";

type SpacedModel = { space_id?: string | null; space_name?: string | null };


export const spaceSuffix = (model: SpacedModel) =>
  model.space_name ? `（${model.space_name}）` : "";


export function currentSpaceFirst<T extends SpacedModel>(
  list: readonly T[],
  current?: string,
): T[] {
  const rank = (m: T) => (m.space_id ? 0 : 1);
  return list
    .filter((m) => inSpace(m.space_id, current))
    .map((m, i) => [m, i] as const)
    .sort(([a, i], [b, j]) => rank(a) - rank(b) || i - j)
    .map(([m]) => m);
}
