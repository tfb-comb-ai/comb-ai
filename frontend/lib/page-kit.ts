












export const DEFAULT_SOURCES = [
  "cdn.jsdelivr.net",
  "fastly.jsdelivr.net",
  "unpkg.com",
  "cdnjs.cloudflare.com",
  "registry.npmmirror.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
];


const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
export const isHostname = (value: string): boolean => HOSTNAME.test(value);


export function buildCsp(origin: string, sources: string[]): string {
  const hosts = sources.filter(isHostname).map((host) => `https://${host}`);
  const libs = `${origin}/page-libs/`;
  const kit = `${origin}/page-kit/`;
  return [
    "default-src 'none'",
    ["script-src 'unsafe-inline'", libs, kit, ...hosts].join(" "),
    ["style-src 'unsafe-inline'", kit, ...hosts].join(" "),
    "img-src data: blob:",
    ["font-src data:", kit, ...hosts].join(" "),
    "media-src data:",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}


export type PageLib = { name: string; version: string; file: string };





export function styleOf(html: string, known: string[]): string {
  const id = declaredStyle(html);
  return known.includes(id) ? id : (known[0] ?? "light");
}

function declaredStyle(html: string): string {
  const root = /<html\b[^>]*>/i.exec(html)?.[0] ?? "";
  const declared = /\bdata-style\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(root);
  return declared?.[1] ?? declared?.[2] ?? "";
}





export function missingStyle(html: string, known: string[]): string | null {
  const id = declaredStyle(html);
  return id && known.length && !known.includes(id) ? id : null;
}





export function currentLibs(html: string, libs: PageLib[]): string {
  return html.replace(/\/page-libs\/([a-z0-9-]+)@[^/"'\s)]+\/[^"'\s)]+/g, (whole, name: string) => {
    return libs.find((lib) => lib.name === name)?.file ?? whole;
  });
}





export type PageComponent = {
  id: string;
  version: number;
  libs: string[];

  name?: string;
  description?: string;
  props?: import("@/lib/assistant/card-props").PropSpec[];
};


export const usesComponents = (html: string): boolean => /\bdata-sz\s*=/.test(html);


export function componentsOf(html: string, known: PageComponent[]): PageComponent[] {
  const used = new Set<string>();
  for (const match of html.matchAll(/\bdata-sz\s*=\s*["']([a-z0-9-]+)@(\d+)["']/g))
    used.add(`${match[1]}@${match[2]}`);
  return known.filter((component) => used.has(`${component.id}@${component.version}`));
}


export type PageStyle = {
  id: string;
  name: string;
  description: string;
  dark: boolean;
  motion: string;
  swatches: string[];

  tags?: string[];
  scenarios?: string[];
};

export type PageTemplate = { id: string; kind: string; name: string; description: string };
export type PageKitIndex = {
  styles: PageStyle[];
  components?: PageComponent[];
  templates?: PageTemplate[];

  card?: import("@/lib/assistant/card-props").PropSpec[];
};


export async function fetchPageStatics(): Promise<{
  styles: PageStyle[];
  libs: PageLib[];
  components: PageComponent[];
  analyses: PageTemplate[];
  card: import("@/lib/assistant/card-props").PropSpec[];
}> {
  const read = async <T>(path: string, fallback: T): Promise<T> => {
    try {
      const response = await fetch(path);
      return response.ok ? ((await response.json()) as T) : fallback;
    } catch {
      return fallback;
    }
  };
  const [kit, libs] = await Promise.all([
    read<PageKitIndex>("/page-kit/index.json", { styles: [] }),
    read<PageLib[]>("/page-libs/index.json", []),
  ]);
  return {
    styles: Array.isArray(kit.styles) ? kit.styles : [],
    libs: Array.isArray(libs) ? libs : [],
    components: Array.isArray(kit.components) ? kit.components : [],
    card: Array.isArray(kit.card) ? kit.card : [],
    analyses: Array.isArray(kit.templates)
      ? kit.templates.filter((item) => item.kind === "analysis")
      : [],
  };
}


export function sourcesFrom(options: { page_sources?: string[] } | undefined): string[] {
  return Array.isArray(options?.page_sources) ? options.page_sources.filter(isHostname) : [];
}
