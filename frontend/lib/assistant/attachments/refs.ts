

import type { AttachmentMeta } from "@/lib/assistant.gen";

import type { UiPart } from "../tool-groups";

export const ATTACHMENT_PART = "data-attachment";


export type AttachmentRef = {
  id?: string;
  name: string;
  mediaType: string;
  size: number;
  kind?: AttachmentMeta["kind"];
  source?: AttachmentMeta["source"];
  thumbnail?: string;
};

export function refOf(meta: AttachmentMeta): AttachmentRef {
  return {
    id: meta.id,
    name: meta.name,
    mediaType: meta.media_type,
    size: meta.size,
    kind: meta.kind,
    source: meta.source,
    ...(meta.thumbnail ? { thumbnail: meta.thumbnail } : {}),
  };
}


export function userParts(text: string, attachments: readonly AttachmentRef[]): UiPart[] {
  return [
    ...(text ? [{ type: "text", text }] : []),
    ...attachments.map((data) => ({ type: ATTACHMENT_PART, data })),
  ];
}

export function attachmentsOf(parts: readonly UiPart[]): AttachmentRef[] {
  return parts.flatMap((p) =>
    p.type === ATTACHMENT_PART && p.data ? [p.data as AttachmentRef] : [],
  );
}


export const attachmentLines = (parts: readonly UiPart[]) =>
  attachmentsOf(parts)
    .map((a) => `[附件：${a.name}]`)
    .join("\n");
