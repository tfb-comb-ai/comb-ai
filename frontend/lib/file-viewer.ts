/**
 * 统一文件查看器的分流：
 * 一个文件按名字、大小、前 8192 字节交给哪种查看器。附件、仓库文件、对话代码块、/docs 都走这一份，不各写一套。
 *
 * 二进制判断改编自 Orca（MIT，Copyright (c) 2026 Lovecast Inc.）`src/shared/file-preview/binary-buffer.ts`：
 * 前 8192 字节里有 NUL 就算二进制（和 git 同一条规则）。分档的阈值比 Orca 小——我们在浏览器里打开、服务器是共享的。
 */
import { officeFormatOf } from "@/lib/office/formats";

export const BINARY_PROBE_BYTES = 8192;

export const NORMAL_LIMIT = 1024 * 1024;

export const OPEN_LIMIT = 5 * 1024 * 1024;

export const DIFF_CHAR_LIMIT = 600_000;

export type ViewerKind =
  | "office"
  | "markdown"
  | "code"
  | "csv"
  | "image"
  | "svg"
  | "pdf"
  | "html"
  | "binary"
  | "too-large";

export type Viewer = {
  kind: ViewerKind;

  plain: boolean;
};


export function isBinary(head: Uint8Array | string | null | undefined): boolean {
  if (!head) return false;
  const len = Math.min(head.length, BINARY_PROBE_BYTES);
  if (typeof head === "string") {
    for (let i = 0; i < len; i += 1) if (head.charCodeAt(i) === 0) return true;
    return false;
  }
  for (let i = 0; i < len; i += 1) if (head[i] === 0) return true;
  return false;
}

export function extensionOf(name: string): string {
  const base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
}

const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico"]);
const MARKDOWN = new Set(["md", "markdown", "mdx"]);
const HTML = new Set(["html", "htm"]);





export function viewerFor(input: {
  name: string;
  size?: number | null;
  mediaType?: string | null;
  head?: Uint8Array | string | null;
}): Viewer {
  const ext = extensionOf(input.name);
  const size = input.size ?? 0;
  const media = (input.mediaType ?? "").toLowerCase();
  const office = officeFormatOf(input.name);

  if (office && office !== "convert" && office !== "md") return { kind: "office", plain: false };
  if (ext === "svg" || media === "image/svg+xml") return { kind: "svg", plain: false };
  if (IMAGE.has(ext) || (!ext && media.startsWith("image/")))
    return { kind: "image", plain: false };
  if (ext === "pdf" || media === "application/pdf") return { kind: "pdf", plain: false };
  if (size > OPEN_LIMIT) return { kind: "too-large", plain: true };
  if (isBinary(input.head)) return { kind: "binary", plain: true };
  const plain = size > NORMAL_LIMIT;
  if (MARKDOWN.has(ext)) return { kind: plain ? "code" : "markdown", plain };
  if (ext === "csv" || ext === "tsv") return { kind: "csv", plain };
  if (HTML.has(ext)) return { kind: "html", plain };
  return { kind: "code", plain };
}
