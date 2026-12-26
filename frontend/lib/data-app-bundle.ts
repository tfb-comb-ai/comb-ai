import { translate } from "@/i18n/runtime";



export const MAX_FILES = 200;
export const MAX_UNPACKED = 8_000_000;

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  webp: "image/webp",
  woff2: "font/woff2",
  woff: "font/woff",
};

interface Entry {
  name: string;
  method: number;
  compressed: number;
  size: number;
  offset: number;
}

function parseEntries(zip: Uint8Array): Entry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--)
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new Error(translate("host:m_36d1566a17cc"));
  const count = view.getUint16(end + 10, true);
  if (count > MAX_FILES) throw new Error(translate("host:m_121fb99a83a4", { v0: MAX_FILES }));
  let p = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const entries: Entry[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error(translate("host:m_9a77e88dab36"));
    const nameLen = view.getUint16(p + 28, true);
    const extra = view.getUint16(p + 30, true);
    const comment = view.getUint16(p + 32, true);
    entries.push({
      method: view.getUint16(p + 10, true),
      compressed: view.getUint32(p + 20, true),
      size: view.getUint32(p + 24, true),
      offset: view.getUint32(p + 42, true),
      name: decoder.decode(zip.subarray(p + 46, p + 46 + nameLen)),
    });
    p += 46 + nameLen + extra + comment;
  }
  return entries;
}

async function unpack(zip: Uint8Array, e: Entry, budget: { left: number }): Promise<Uint8Array> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const start =
    e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
  const data = zip.subarray(start, start + e.compressed);
  if (e.size > budget.left) throw new Error(translate("host:m_5563d32b4372"));
  let out: Uint8Array;
  if (e.method === 0) out = data;
  else if (e.method === 8) {
    const reader = new Blob([data as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"))
      .getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;

      if (total > e.size || total > budget.left) {
        await reader.cancel();
        throw new Error(translate("host:m_44c2c105b6e4"));
      }
      chunks.push(value);
    }
    out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
  } else throw new Error(translate("host:m_e5ae0a32652c", { v0: e.method }));
  budget.left -= out.length;
  return out;
}

const b64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const normalize = (base: string, ref: string): string | null => {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return null;
  const parts = (base + ref.split(/[?#]/)[0]).split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "." || part === "") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
};

export async function bundleZip(zip: Uint8Array): Promise<{ html: string; warnings: string[] }> {
  const entries = parseEntries(zip);
  for (const e of entries)
    if (e.name.startsWith("/") || e.name.split("/").includes(".."))
      throw new Error(translate("host:m_f4527e0fde0c", { v0: e.name }));
  const files = entries.filter((e) => !e.name.endsWith("/"));
  const tops = new Set(files.map((e) => e.name.split("/")[0]));
  const root = files.some((e) => e.name === "index.html")
    ? ""
    : tops.size === 1 && files.some((e) => e.name === `${[...tops][0]}/index.html`)
      ? `${[...tops][0]}/`
      : null;
  if (root === null) throw new Error(translate("host:m_b025fcb85d2d"));
  const budget = { left: MAX_UNPACKED };
  const store = new Map<string, Uint8Array>();
  for (const e of files)
    if (e.name.startsWith(root)) store.set(e.name.slice(root.length), await unpack(zip, e, budget));
  const text = (name: string) => new TextDecoder().decode(store.get(name));
  const warnings: string[] = [];
  const find = (ref: string): string | null => {
    const path = normalize("", ref);
    if (path === null) {
      if (!ref.startsWith("#") && !ref.startsWith("data:"))
        warnings.push(translate("host:m_2bfac29d0833", { v0: ref }));
      return null;
    }
    return store.has(path)
      ? path
      : (warnings.push(translate("host:m_d9ea42919752", { v0: ref })), null);
  };
  const safe = (code: string) => code.replace(/<\/(script|style)/gi, "<\\/$1");
  let html = text("index.html");
  html = html.replace(/<link\b[^>]*\brel=["']?stylesheet["']?[^>]*>/gi, (tag) => {
    const href = /\bhref=["']([^"']+)["']/i.exec(tag)?.[1];
    const path = href ? find(href) : null;
    return path ? `<style>${safe(text(path))}</style>` : tag;
  });
  html = html.replace(
    /<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (tag, a: string, src: string, b: string) => {
      const path = find(src);
      return path ? `<script${`${a}${b}`.trimEnd()}>${safe(text(path))}</script>` : tag;
    },
  );
  html = html.replace(
    /(<(?:img|source)\b[^>]*\bsrc=)["']([^"']+)["']/gi,
    (whole, head: string, src: string) => {
      const path = find(src);
      if (!path) return whole;
      const mime = MIME[path.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
      return `${head}"data:${mime};base64,${b64(store.get(path)!)}"`;
    },
  );
  return { html, warnings };
}

export const MAX_HTML = 1_500_000;


export async function readAppFile(file: File): Promise<{ html: string; warnings: string[] }> {
  const result = file.name.toLowerCase().endsWith(".zip")
    ? await bundleZip(new Uint8Array(await file.arrayBuffer()))
    : { html: await file.text(), warnings: [] as string[] };
  if (new Blob([result.html]).size > MAX_HTML)
    throw new Error(translate("host:m_7f1e8807c175", { v0: (MAX_HTML / 1e6).toFixed(1) }));
  return result;
}
