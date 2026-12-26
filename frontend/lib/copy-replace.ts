



import type { CodeApplyItem } from "./contracts.gen";

const SUFFIX = "（副本）";


export function replaceItem(
  kind: "model" | "dataset",
  source: string,
  copyDefinition: Record<string, unknown>,
  originalName: string | undefined,
  originalFiles: Record<string, string>,
): CodeApplyItem {
  const name = String(copyDefinition.name ?? "");
  return {
    kind,
    code: source,
    op: "save",
    definition: {
      ...copyDefinition,
      id: source,
      name: originalName || (name.endsWith(SUFFIX) ? name.slice(0, -SUFFIX.length) : name),
    },
    base: originalFiles,
  } as CodeApplyItem;
}

export type Binding = { collection_id?: string | null };


export const splitInstance = (id: string) => {
  const suffix = id.match(/__[0-9a-f]{8}$/)?.[0] ?? "";
  return { code: suffix ? id.slice(0, -suffix.length) : id, suffix };
};







export function mapBindingsBack(
  definition: Record<string, unknown>,
  back: Record<string, string>,
): Record<string, unknown> {
  const bindings = definition.bindings as Record<string, Binding> | undefined;
  if (!bindings || !Object.keys(back).length) return definition;
  return {
    ...definition,
    bindings: Object.fromEntries(
      Object.entries(bindings).map(([cube, binding]) => {
        const id = binding?.collection_id;
        if (!id) return [cube, binding];
        const { code } = splitInstance(id);
        return [cube, back[code] ? { ...binding, collection_id: back[code] } : binding];
      }),
    ),
  };
}
