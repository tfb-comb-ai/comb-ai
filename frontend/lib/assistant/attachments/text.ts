



export const MAX_TEXT_CHARS = 200_000;

const TEXT_EXTS = new Set(
  "txt md csv tsv json xml html htm css js ts jsx tsx py sql yml yaml log ini toml sh".split(" "),
);

const MEDIA_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  avif: "image/avif",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  md: "text/markdown",
  html: "text/html",
  htm: "text/html",
  json: "application/json",
  xml: "application/xml",
};

export function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i + 1).toLowerCase();
}


export function mediaTypeOfExt(ext: string): string | undefined {
  return MEDIA_TYPES[ext.toLowerCase()];
}


export function isTextExt(ext: string): boolean {
  return TEXT_EXTS.has(ext);
}

const SNIFF_BYTES = 8192;


function plausibleText(s: string): boolean {
  if (s.includes("\0")) return false;
  let control = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if ((c < 0x20 && c !== 9 && c !== 10 && c !== 13) || (c >= 0x7f && c <= 0x9f)) control++;
  }
  return control <= s.length * 0.05;
}






function decodeStrict(bytes: Uint8Array, stream: boolean): string | null {
  for (const label of ["utf-8", "gb18030"]) {
    try {
      const s = new TextDecoder(label, { fatal: true }).decode(bytes, { stream });
      if (label === "utf-8" ? !s.includes("\0") : plausibleText(s)) return s;
      return null;
    } catch {

    }
  }
  return null;
}


export function looksLikeText(bytes: Uint8Array): boolean {
  return bytes.length > 0 && decodeStrict(bytes.subarray(0, SNIFF_BYTES), true) !== null;
}


export function decodeText(bytes: Uint8Array): string | null {
  return decodeStrict(bytes, false);
}




export function truncateText(text: string, max: number, early = false): string {
  if (text.length <= max && !early) return text;
  let end = Math.min(max, text.length);

  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  const total = early ? `超过 ${max}` : `共 ${text.length}`;
  return `${text.slice(0, end)}\n[已截断：${total} 字符，只保留前 ${max} 字符]`;
}





export class LineSink {
  readonly lines: string[] = [];
  private size = 0;
  constructor(readonly max: number) {}
  add(...items: string[]) {
    for (const l of items) {
      this.lines.push(l);
      this.size += l.length + 1;
    }
  }
  get full() {
    return this.size > this.max;
  }
  get text() {
    return this.lines.join("\n");
  }
}


export function attr(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
