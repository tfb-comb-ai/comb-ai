










import DOMPurify from "dompurify";

export const PNG_MAX_BYTES = 15_000_000;
export const EMAIL_MAX_HTML_CHARS = 2_000_000;
export const EMAIL_MAX_IMAGES = 20;

export const EMAIL_MAX_IMAGE_BYTES = 18_000_000;
export const EMAIL_SUBJECT_MAX = 200;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];


export function parsePngDataUrl(value: unknown, maxBytes = PNG_MAX_BYTES): Uint8Array | null {
  if (typeof value !== "string") return null;
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]*={0,2})$/.exec(value.trim());
  if (!m) return null;
  if ((m[1].length / 4) * 3 > maxBytes + 3) return null;
  let binary: string;
  try {
    binary = atob(m[1]);
  } catch {
    return null;
  }
  if (binary.length > maxBytes || binary.length < PNG_SIGNATURE.length) return null;
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return PNG_SIGNATURE.every((b, i) => bytes[i] === b) ? bytes : null;
}

const EMAIL_TAGS = [
  "p",
  "br",
  "div",
  "span",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "small",
  "sub",
  "sup",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "colgroup",
  "col",
  "ul",
  "ol",
  "li",
  "img",
  "hr",
  "blockquote",
  "font",
  "center",
];
const EMAIL_ATTRS = [
  "style",
  "width",
  "height",
  "align",
  "valign",
  "colspan",
  "rowspan",
  "alt",
  "title",
  "src",
  "border",
  "cellpadding",
  "cellspacing",
  "bgcolor",
  "color",
  "size",
  "face",
  "dir",
];

const UNSAFE_STYLE = /url\s*\(|@import|expression\s*\(|behavior\s*:|-moz-binding|javascript:|\\/i;


export function sanitizeEmailHtml(html: string, cids: ReadonlySet<string>): string {

  const purify = DOMPurify(window);
  purify.addHook("afterSanitizeAttributes", (node) => {
    const el = node as Element;
    const style = el.getAttribute?.("style");
    if (style && UNSAFE_STYLE.test(style)) el.removeAttribute("style");
    if (el.tagName === "IMG") {
      const src = (el.getAttribute("src") || "").trim();
      const cid = /^cid:(.+)$/i.exec(src)?.[1];
      if (!cid || !cids.has(cid)) el.remove();
    }
  });
  return purify.sanitize(html, {
    ALLOWED_TAGS: EMAIL_TAGS,
    ALLOWED_ATTR: EMAIL_ATTRS,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    KEEP_CONTENT: true,
  });
}

export type EmailImage = { cid: string; bytes: Uint8Array };
export type EmailDraft = { name: string; subject: string; html: string; images: EmailImage[] };

const CID = /^[A-Za-z0-9._-]{1,64}$/;


export function parseEmailMessage(
  data: unknown,
): { id: string; draft: EmailDraft } | { id: string; error: string } | null {
  if (!data || typeof data !== "object") return null;
  const m = data as Record<string, unknown>;
  if (m.type !== "shuzi:email" || typeof m.id !== "string") return null;
  const id = m.id;
  const mail = m.mail as Record<string, unknown> | undefined;
  if (!mail || typeof mail !== "object" || Array.isArray(mail))
    return { id, error: "邮件内容的格式不对" };
  if (typeof mail.html !== "string" || mail.html.length > EMAIL_MAX_HTML_CHARS)
    return { id, error: "邮件正文必须是字符串，且不超过 200 万字符" };
  const list = mail.images === undefined ? [] : mail.images;
  if (!Array.isArray(list) || list.length > EMAIL_MAX_IMAGES)
    return { id, error: `邮件图片最多 ${EMAIL_MAX_IMAGES} 张` };
  const images: EmailImage[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const item of list) {
    const img = item as Record<string, unknown> | null;
    const cid = img && typeof img.cid === "string" ? img.cid : "";
    if (!CID.test(cid) || seen.has(cid))
      return { id, error: "图片的 cid 只能用字母、数字和 . _ -，且不能重复" };
    const bytes = parsePngDataUrl(img?.content);
    if (!bytes) return { id, error: `图片 ${cid} 不是 PNG（data:image/png;base64,…）或太大` };
    total += bytes.length;
    if (total > EMAIL_MAX_IMAGE_BYTES) return { id, error: "邮件里的图片合计太大（上限约 18MB）" };
    seen.add(cid);
    images.push({ cid, bytes });
  }

  const subject = (typeof mail.subject === "string" ? mail.subject : "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, EMAIL_SUBJECT_MAX);
  const name = typeof mail.name === "string" && mail.name.trim() ? mail.name : subject;
  return { id, draft: { name, subject, html: mail.html, images } };
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const lines = (b64: string) => (b64.match(/.{1,76}/g) || []).join("\r\n");


export function encodeHeader(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const enc = new TextEncoder();
  const words: string[] = [];
  let chunk: number[] = [];
  for (const ch of text) {
    const b = enc.encode(ch);
    if (chunk.length + b.length > 39) {
      words.push(`=?UTF-8?B?${base64(Uint8Array.from(chunk))}?=`);
      chunk = [];
    }
    chunk.push(...b);
  }
  if (chunk.length) words.push(`=?UTF-8?B?${base64(Uint8Array.from(chunk))}?=`);
  return words.join("\r\n ");
}


export function buildEml(draft: EmailDraft, boundary = `=_shuzi_${crypto.randomUUID()}`): string {
  const cids = new Set(draft.images.map((i) => i.cid));
  const body = sanitizeEmailHtml(draft.html, cids);
  const doc = `<!doctype html><html><head><meta charset="utf-8"></head><body>${body}</body></html>`;
  const out = [
    "X-Unsent: 1",
    "MIME-Version: 1.0",
    `Subject: ${encodeHeader(draft.subject)}`,
    `Content-Type: multipart/related; boundary="${boundary}"; type="text/html"`,
    "",
    "This is a multi-part message in MIME format.",
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    lines(base64(new TextEncoder().encode(doc))),
  ];
  for (const img of draft.images) {
    out.push(
      `--${boundary}`,
      `Content-Type: image/png; name="${img.cid}.png"`,
      "Content-Transfer-Encoding: base64",
      `Content-ID: <${img.cid}>`,
      `Content-Disposition: inline; filename="${img.cid}.png"`,
      "",
      lines(base64(img.bytes)),
    );
  }
  out.push(`--${boundary}--`, "");
  return out.join("\r\n");
}
