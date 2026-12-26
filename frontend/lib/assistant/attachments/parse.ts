

import { parseImage } from "./image";
import { parseDocx, parsePptx } from "./office";
import { parsePdf } from "./pdf";
import {
  decodeText,
  extOf,
  isTextExt,
  looksLikeText,
  MAX_TEXT_CHARS,
  mediaTypeOfExt,
  truncateText,
} from "./text";
import { parseXlsx, type ExtractedImage } from "./xlsx";

export interface ParsedAttachment {
  kind: "image" | "document" | "binary";

  mediaType: string;

  text?: string;

  thumbnail?: string;

  normalized?: Blob;

  images: ExtractedImage[];
}

type Kind = "image" | "pdf" | "docx" | "pptx" | "xlsx" | "text" | "sniff";

const BY_EXT: Record<string, Kind> = {
  pdf: "pdf",
  docx: "docx",
  pptx: "pptx",
  xlsx: "xlsx",
  svg: "text",
  ...Object.fromEntries(
    "png jpg jpeg gif webp bmp tif tiff avif ico heic heif"
      .split(" ")
      .map((e) => [e, "image" as const]),
  ),
};
const BY_MIME: Record<string, Kind> = {
  "application/pdf": "pdf",
  "image/svg+xml": "text",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};


export function classify(name: string, mime: string): Kind {
  const ext = extOf(name);
  if (isTextExt(ext)) return "text";
  const k = BY_EXT[ext] ?? BY_MIME[mime];
  if (k) return k;
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("text/")) return "text";
  return "sniff";
}

export async function parseAttachment(
  file: File,
  opts: { maxTextChars?: number } = {},
): Promise<ParsedAttachment> {
  const max = opts.maxTextChars ?? MAX_TEXT_CHARS;
  const mime =
    file.type.split(";")[0].trim().toLowerCase() || mediaTypeOfExt(extOf(file.name)) || "";
  const kind = classify(file.name, mime);
  const binary: ParsedAttachment = {
    kind: "binary",
    mediaType: mime || "application/octet-stream",
    images: [],
  };

  const doc = (
    mediaType: string,
    text: string,
    early = false,
    extra: Partial<ParsedAttachment> = {},
  ): ParsedAttachment => ({
    kind: "document",
    mediaType,
    text: truncateText(text, max, early),
    images: [],
    ...extra,
  });

  if (kind === "image") return parseImage(file, binary.mediaType);
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {

    switch (kind) {
      case "pdf": {
        const p = await parsePdf(bytes, file.name, max);
        return doc(mediaTypeOfExt(kind)!, p.text, p.early, { thumbnail: p.thumbnail });
      }
      case "docx": {
        const d = parseDocx(bytes, file.name, max);
        return doc(mediaTypeOfExt(kind)!, d.text, d.early);
      }
      case "pptx": {
        const d = parsePptx(bytes, file.name, max);
        return doc(mediaTypeOfExt(kind)!, d.text, d.early);
      }
      case "xlsx": {
        const x = parseXlsx(bytes, file.name, max);
        return doc(mediaTypeOfExt(kind)!, x.text, x.early, { images: x.images });
      }
      case "sniff":
        if (!looksLikeText(bytes)) return binary;

      case "text": {
        const text = decodeText(bytes);
        if (text === null) return binary;
        return doc(!mime || mime === "application/octet-stream" ? "text/plain" : mime, text);
      }
    }
  } catch {

    return binary;
  }
}
