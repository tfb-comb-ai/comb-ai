












import type { NativeQueryRequest, NativeQueryResult } from "./contracts.gen";
import { CHART_JS, FORMAT_JS } from "./data-app";
import { isHostname } from "./page-kit";

export type OfflineInput = {

  html: string;

  title: string;

  styleCss: string;
  themeJs: string;

  libs: { address: string; text: string | null }[];

  queries: { request: NativeQueryRequest; result: NativeQueryResult }[];
  exportedAt: Date;
  timezoneLabel: string;

  locale?: string;
  labels: {

    banner: string;

    noData: string;

    unsupported: string;
  };
};


const TAG_BODY = String.raw`((?:[^>"']|"[^"]*"|'[^']*')*)`;

const ASSET = new RegExp(
  String.raw`<script\b${TAG_BODY}>\s*<\/script\s*>|<link\b${TAG_BODY}>`,
  "gi",
);

const decodeAttr = (value: string): string =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
const encodeAttr = (value: string): string => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const escapeText = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Attr = [name: string, value: string | null];

function attrsOf(source: string): Attr[] {
  const out: Attr[] = [];
  const pattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of source.matchAll(pattern)) {
    const value = m[2] ?? m[3] ?? m[4];
    out.push([m[1]!, value === undefined ? null : decodeAttr(value)]);
  }
  return out;
}
const attrOf = (attrs: Attr[], name: string): string | null =>
  attrs.find(([key]) => key.toLowerCase() === name)?.[1] ?? null;
const render = (attrs: Attr[], drop: string[]): string =>
  attrs
    .filter(([key]) => !drop.includes(key.toLowerCase()))
    .map(([key, value]) => (value === null ? ` ${key}` : ` ${key}="${encodeAttr(value)}"`))
    .join("");


const escapeScript = (text: string): string => text.replace(/<\/(script)/gi, "<\\/$1");
const escapeStyle = (text: string): string => text.replace(/<\/(style)/gi, "<\\/$1");

const jsonForScript = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

const jsString = (value: string): string => JSON.stringify(value).replace(/</g, "\\u003c");

const isInlineable = (address: string) =>
  address !== "" && !/^(data|blob|javascript):/i.test(address) && !address.startsWith("#");


function assetOf(script: string | undefined, link: string | undefined) {
  if (script !== undefined) {
    const attrs = attrsOf(script);
    const address = attrOf(attrs, "src");
    return address ? { kind: "script" as const, attrs, address } : null;
  }
  const attrs = attrsOf(link ?? "");
  const address = attrOf(attrs, "href");
  const stylesheet = /\bstylesheet\b/i.test(attrOf(attrs, "rel") ?? "");
  return stylesheet && address ? { kind: "link" as const, attrs, address } : null;
}


export function pageAssets(html: string): string[] {
  const found = [...html.matchAll(ASSET)]
    .map((m) => assetOf(m[1], m[2])?.address)
    .filter((address): address is string => !!address && isInlineable(address));
  return [...new Set(found)];
}






function offlineSdk(input: OfflineInput): string {
  const noData = jsString(input.labels.noData);
  const unsupported = jsString(input.labels.unsupported);
  return (
    `(function(){var snap=null;${FORMAT_JS}${CHART_JS}` +
    `function sorted(x){if(Array.isArray(x))return x.map(sorted);if(x&&typeof x==="object"){var o={},k=Object.keys(x).sort(),i;for(i=0;i<k.length;i++)o[k[i]]=sorted(x[k[i]]);return o}return x}` +
    `function key(v){return JSON.stringify(sorted(v))}` +
    `function load(){if(snap)return snap;snap={};var el=document.getElementById("shuzi-snapshot"),d,i;try{d=JSON.parse(el.textContent)}catch(e){d=null}` +
    `if(d&&Array.isArray(d.queries))for(i=0;i<d.queries.length;i++)snap[key(d.queries[i].request)]=d.queries[i].result;return snap}` +
    `function no(message){return Promise.reject(new Error(message))}` +
    `window.shuzi={locale:${jsString(input.locale ?? "zh-CN")},canExport:false,` +
    `onPermissionsChange:function(){return function(){}},onLocaleChange:function(){return function(){}},` +
    `format:{amount:amount,percent:percent},chart:szChart,` +
    `query:function(request){var k,m=load();try{k=key(request)}catch(e){return no(${noData})}` +
    `return Object.prototype.hasOwnProperty.call(m,k)?Promise.resolve(JSON.parse(JSON.stringify(m[k]))):no(${noData})},` +
    `download:function(){return no(${unsupported})},email:function(){return no(${unsupported})}}})();`
  );
}





export function buildOfflinePage(input: OfflineInput): { html: string; missing: string[] } {
  const texts = new Map(input.libs.map((lib) => [lib.address, lib.text]));
  const missing: string[] = [];
  const miss = (address: string) => {
    if (!missing.includes(address)) missing.push(address);
  };



  const banner =
    `<div data-shuzi-offline="" style="position:fixed;right:8px;bottom:6px;z-index:2147483647;` +
    `pointer-events:none;font:11px/1.4 system-ui,sans-serif;color:#667085;opacity:.75">` +
    `${escapeText(input.labels.banner)}</div>`;
  const body = new RegExp(String.raw`<body\b${TAG_BODY}>`, "i");
  const hasBody = body.test(input.html);
  const withBanner = hasBody ? input.html.replace(body, (whole) => whole + banner) : input.html;

  let page = withBanner.replace(ASSET, (whole, script?: string, link?: string) => {
    const asset = assetOf(script, link);

    if (!asset || !texts.has(asset.address)) return whole;
    const text = texts.get(asset.address);
    if (text === null || text === undefined) return (miss(asset.address), whole);
    if (asset.kind === "script")
      return `<script${render(asset.attrs, ["src", "integrity", "crossorigin"])}>${escapeScript(text)}</script>`;
    const media = attrOf(asset.attrs, "media");
    return `<style${media ? ` media="${encodeAttr(media)}"` : ""}>${escapeStyle(text)}</style>`;
  });

  page = page.replace(new RegExp(String.raw`<meta\b${TAG_BODY}>`, "gi"), (whole, rest: string) =>
    attrsOf(rest).some(([key]) => key.toLowerCase() === "charset") ? "" : whole,
  );

  const hasTitle = /<title[\s>]/i.test(page);
  const hasViewport = /<meta\b[^>]*\bname\s*=\s*["']?viewport/i.test(page);
  const snapshot = {
    exportedAt: input.exportedAt.toISOString(),
    timezone: input.timezoneLabel,
    queries: input.queries.map(({ request, result }) => ({ request, result })),
  };
  const head =
    `<!doctype html><meta charset="utf-8">` +
    (hasViewport ? "" : `<meta name="viewport" content="width=device-width,initial-scale=1">`) +
    (hasTitle ? "" : `<title>${escapeText(input.title)}</title>`) +
    `<style data-shuzi-style="">${escapeStyle(input.styleCss)}</style>` +
    `<script data-shuzi-theme="">${escapeScript(input.themeJs)}</script>` +
    `<script type="application/json" id="shuzi-snapshot">${jsonForScript(snapshot)}</script>` +
    `<script data-shuzi-sdk="">${escapeScript(offlineSdk(input))}</script>`;
  return { html: head + (hasBody ? "" : banner) + page, missing };
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "text">>;





export async function fetchAssets(
  addresses: string[],
  origin: string,
  sources: string[],
  fetcher: Fetcher = (url, init) => fetch(url, init),
): Promise<{ address: string; text: string | null }[]> {
  const allowed = new Set(sources.filter(isHostname));
  return Promise.all(
    addresses.map(async (address) => {
      try {
        const url = new URL(address, origin);
        const hosted = url.origin === origin;
        if (!hosted && !(url.protocol === "https:" && allowed.has(url.hostname)))
          return { address, text: null };
        if (url.protocol !== "https:" && url.protocol !== "http:") return { address, text: null };
        const response = await fetcher(url.href, { credentials: "omit", mode: "cors" });
        return { address, text: response.ok ? await response.text() : null };
      } catch {
        return { address, text: null };
      }
    }),
  );
}


export async function fetchPlatformText(
  path: string,
  fetcher: Fetcher = (url, init) => fetch(url, init),
): Promise<string> {
  const response = await fetcher(path, { credentials: "omit" });
  if (!response.ok) throw new Error(path);
  return response.text();
}

type BinaryFetcher = (
  url: string,
  init?: RequestInit,
) => Promise<Pick<Response, "ok" | "arrayBuffer">>;

const FONT_URL = /url\(\s*["']?(\/page-kit\/fonts\/[^"')\s]+)["']?\s*\)/g;

const base64 = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};


const licenseOf = (address: string): string =>
  address.replace(/\/([^/]+?)(?:-\d+)?\.woff2$/, "/OFL-$1.txt");







export async function inlineFonts(
  css: string,
  fetcher: BinaryFetcher = (url, init) => fetch(url, init),
): Promise<string> {
  const addresses = [...new Set([...css.matchAll(FONT_URL)].map((m) => m[1]!))];
  if (!addresses.length) return css;
  const get = async (address: string): Promise<ArrayBuffer | null> => {
    try {
      const response = await fetcher(address, { credentials: "omit" });
      return response.ok ? await response.arrayBuffer() : null;
    } catch {
      return null;
    }
  };
  const licenses = new Map<string, Promise<ArrayBuffer | null>>();
  const data = new Map<string, { url: string; license: string } | null>();
  await Promise.all(
    addresses.map(async (address) => {
      const path = licenseOf(address);
      if (!licenses.has(path)) licenses.set(path, get(path));
      const [font, license] = await Promise.all([get(address), licenses.get(path)!]);
      data.set(
        address,
        font && license ? { url: `data:font/woff2;base64,${base64(font)}`, license: path } : null,
      );
    }),
  );
  const out = css
    .replace(/@font-face\s*\{[^}]*\}\s*/g, (rule) => {
      const missing = [...rule.matchAll(FONT_URL)].some((m) => !data.get(m[1]!));
      return missing ? "" : rule;
    })
    .replace(FONT_URL, (_, address: string) => `url("${data.get(address)?.url ?? ""}")`);
  const used = [...new Set(addresses.flatMap((a) => (data.get(a) ? [data.get(a)!.license] : [])))];
  if (!used.length) return out;
  const texts = await Promise.all(
    used.map(async (path) => {
      const text = new TextDecoder().decode((await licenses.get(path))!);

      return `${path.split("/").pop()}\n\n${text.trim().replace(/\*\//g, "* /")}`;
    }),
  );
  return `/*\nFonts embedded in this file are licensed under the SIL Open Font License 1.1.\n\n${texts.join("\n\n----------------\n\n")}\n*/\n${out}`;
}
