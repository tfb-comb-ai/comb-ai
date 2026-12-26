







export type FileSyncAction = "keep" | "reload" | "stale";

export function fileSyncAction(
  file: { blob: string | null; base: string; text: string; loading: boolean; saving: boolean },
  treeBlob: string | undefined,
): FileSyncAction {
  if (file.loading || file.saving || file.blob === null) return "keep";
  if (treeBlob === undefined || treeBlob === file.blob) return "keep";
  return file.text === file.base ? "reload" : "stale";
}


export const sameFiles = (a: Record<string, string>, b: Record<string, string>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};







export const externalChange = (
  hasLocalEdits: boolean,
  loaded: Record<string, string>,
  latest: Record<string, string>,
) => hasLocalEdits && !sameFiles(loaded, latest);






export function editedTextSync(
  draft: string,
  editedFrom: string,
  latest: string,
): "keep" | "adopt" | "stale" {
  if (latest === editedFrom) return "keep";
  return draft === editedFrom ? "adopt" : "stale";
}
