

import { uuid } from "../uuid";
import type { ParsedAttachment } from "./parse";
import type { AttachmentRef } from "./refs";
import { extOf, mediaTypeOfExt } from "./text";


export const MAX_ATTACHMENTS = 10;

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export type Draft = {
  key: string;
  name: string;
  size: number;
  status: "parsing" | "ready" | "uploading" | "done" | "failed";

  file?: File;
  parsed?: ParsedAttachment;

  ref?: AttachmentRef;

  parent?: string;
  error?: string;
};

export function createDrafts(deps: {
  parse: (file: File) => Promise<ParsedAttachment>;

  onDropped: (count: number) => void;
  onTooBig: (names: string[]) => void;
}) {
  let items: Draft[] = [];
  const parsing = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  const set = (next: Draft[]) => {
    items = next;
    listeners.forEach((fn) => fn());
  };
  const patch = (key: string, change: Partial<Draft>) => {
    if (items.some((d) => d.key === key))
      set(items.map((d) => (d.key === key ? { ...d, ...change } : d)));
  };


  const fit = <T>(list: readonly T[]): T[] => {
    const room = Math.max(0, MAX_ATTACHMENTS - items.length);
    if (list.length > room) deps.onDropped(list.length - room);
    return list.slice(0, room);
  };


  const add = (files: File[], after?: string) => {
    const tooBig = files.filter((f) => f.size > MAX_FILE_BYTES);
    if (tooBig.length) deps.onTooBig(tooBig.map((f) => f.name));
    const added = fit(files.filter((f) => f.size <= MAX_FILE_BYTES)).map((file): Draft => ({
      key: uuid(),
      name: file.name,
      size: file.size,
      status: "parsing",
      file,
      ...(after ? { parent: after } : {}),
    }));
    if (!added.length) return;
    const found = after ? items.findIndex((d) => d.key === after) : -1;
    const at = found < 0 ? items.length : found + 1;
    set([...items.slice(0, at), ...added, ...items.slice(at)]);
    for (const draft of added) parsing.set(draft.key, parse(draft.key, draft.file!));
  };

  const parse = async (key: string, file: File) => {
    let parsed: ParsedAttachment;
    try {
      parsed = await deps.parse(file);
    } catch {
      parsed = { kind: "binary", mediaType: file.type || "application/octet-stream", images: [] };
    }
    parsing.delete(key);
    if (!items.some((d) => d.key === key)) return;
    patch(key, { status: "ready", parsed });
    const images = parsed.images.map(
      (img) => new File([img.data], `${file.name}-${img.name}`, { type: img.mediaType }),
    );
    if (images.length) add(images, key);
  };

  return {
    items: () => items,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    add: (files: File[]) => add(files),




    restore(refs: readonly AttachmentRef[]) {
      if (!refs.length) return;

      const have = new Set(items.map((d) => d.key));
      set([
        ...items,
        ...refs
          .filter((ref) => !ref.id || !have.has(ref.id))
          .map((ref): Draft => ({
            key: ref.id ?? uuid(),
            name: ref.name,
            size: ref.size,
            status: "done",
            ref,
          })),
      ]);
    },

    remove(key: string) {
      if (items.some((d) => d.key === key))
        set(items.filter((d) => d.key !== key && d.parent !== key));
    },

    drop(refs: readonly AttachmentRef[]) {
      if (!refs.length) return;
      const sent = new Set(refs);
      set(items.filter((d) => !d.ref || !sent.has(d.ref)));
    },




    async upload(send: (draft: Draft) => Promise<AttachmentRef>): Promise<AttachmentRef[]> {
      while (items.some((d) => parsing.has(d.key)))
        await Promise.all(items.map((d) => parsing.get(d.key)));
      const refs: AttachmentRef[] = [];
      for (const { key } of items) {
        const draft = items.find((d) => d.key === key);
        if (!draft) continue;
        if (draft.ref) {
          refs.push(draft.ref);
          continue;
        }
        patch(key, { status: "uploading", error: undefined });
        try {
          const ref = await send(draft);
          patch(key, { status: "done", ref });
          refs.push(ref);
        } catch (error) {
          patch(key, {
            status: "failed",
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
      }
      return refs;
    },
  };
}

export type Drafts = ReturnType<typeof createDrafts>;


function uploadName(name: string, parsed: ParsedAttachment): string {
  if (!parsed.normalized || mediaTypeOfExt(extOf(name)) === parsed.mediaType) return name;
  return `${name.replace(/\.[^.]*$/, "")}.${parsed.mediaType === "image/jpeg" ? "jpg" : "png"}`;
}


export function uploadForm(draft: Draft): FormData {
  const parsed = draft.parsed!;
  const bytes = parsed.normalized ?? draft.file!;
  const form = new FormData();
  form.append(
    "file",
    new File([bytes], uploadName(draft.name, parsed), { type: parsed.mediaType }),
  );
  form.append("kind", parsed.kind);
  form.append("source", "upload");
  if (parsed.text) form.append("text", parsed.text);
  if (parsed.thumbnail) form.append("thumbnail", parsed.thumbnail);
  return form;
}
