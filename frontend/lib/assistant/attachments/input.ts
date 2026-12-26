

type Clipboard = {
  getData(type: string): string;
  items: Iterable<{ kind: string; getAsFile(): File | null }>;
};





export function pastedFiles(data: Clipboard): File[] {
  if (data.getData("text/plain").trim()) return [];
  return Array.from(data.items).flatMap((item) => {
    const file = item.kind === "file" ? item.getAsFile() : null;
    return file ? [file] : [];
  });
}





export function droppedFiles(event: {
  defaultPrevented: boolean;
  dataTransfer: { types: readonly string[]; files: ArrayLike<File> } | null;
}): File[] | null {
  if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return null;
  return Array.from(event.dataTransfer.files);
}





export async function holding<T>(set: (on: boolean) => void, run: () => Promise<T>): Promise<T> {
  set(true);
  try {
    return await run();
  } finally {
    set(false);
  }
}


export const unreadable = (item: { kind?: string; source?: string }) =>
  item.kind === "binary" && item.source !== "generated";


export const quotesAttachments = (items: readonly { source?: string }[] | undefined) =>
  !!items?.some((item) => item.source !== "generated");


export const listNames = (names: readonly string[], locale: string) =>
  new Intl.ListFormat(locale, { type: "conjunction" }).format(names);


export const isSessionFull = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === "SESSION_ATTACHMENTS_FULL";
