import { CRAFT } from "@/lib/craft-versions.gen";
import { readTier } from "@/lib/office/tier";
















type App = keyof typeof CRAFT.apps;
const APP_OF: Record<string, App> = { xlsx: "gridcraft", docx: "wordcraft", pptx: "deckcraft" };
const done = new Set<string>();
const DELAY_MS = 2000;

export const craftBase = (app: App) => `/craft/${app}@${CRAFT.apps[app].version}/`;


export function markCraftUsed(app: App): void {
  done.add(app);
}


export function preloadsOf(html: string): { href: string; as: string }[] {
  const out: { href: string; as: string }[] = [];
  for (const tag of html.match(/<link\b[^>]*>/g) ?? []) {
    const rel = /\brel="([^"]+)"/.exec(tag)?.[1];
    const href = /\bhref="\.\/([^"]+)"/.exec(tag)?.[1];
    if (!href || (rel !== "preload" && rel !== "modulepreload")) continue;
    out.push({ href, as: rel === "modulepreload" ? "script" : "fetch" });
  }
  return out;
}

function prefetch(url: string, as: string) {
  const link = document.createElement("link");
  link.rel = "prefetch";
  link.href = url;
  link.as = as;
  link.crossOrigin = "anonymous";
  document.head.appendChild(link);
}


export type WebEditors = { sheet: () => Promise<unknown>; slides: () => Promise<unknown> };
const WEB_EDITORS: WebEditors = {
  sheet: () => import("@/components/office/office-editor"),
  slides: () => import("@/components/office/slides-editor"),
};
const WEB_OF: Record<string, keyof WebEditors> = { xlsx: "sheet", docx: "sheet", pptx: "slides" };
const webDone = new Set<keyof WebEditors>();

const idle = (fn: () => void) =>
  "requestIdleCallback" in window
    ? window.requestIdleCallback(fn, { timeout: 5000 })
    : setTimeout(fn, 0);


export function warmCraft(formats: Iterable<string>, web: WebEditors = WEB_EDITORS): void {
  if (typeof window === "undefined") return;
  const list = [...formats];
  if (readTier() === "web") {
    const todo = [...new Set(list.map((f) => WEB_OF[f]).filter(Boolean))] as (keyof WebEditors)[];
    if (!todo.some((key) => !webDone.has(key))) return;
    setTimeout(
      () =>
        idle(() => {
          for (const key of todo) {
            if (webDone.has(key)) continue;
            webDone.add(key);
            void web[key]().catch(() => webDone.delete(key));
          }
        }),
      DELAY_MS,
    );
    return;
  }
  const apps = [...new Set(list.map((f) => APP_OF[f]).filter(Boolean))] as App[];
  const todo = apps.filter((app) => !done.has(app));
  if (!todo.length) return;
  setTimeout(
    () =>
      idle(() => {
        for (const app of todo) {
          if (done.has(app)) continue;
          done.add(app);
          const base = craftBase(app);
          void fetch(`${base}index.html`)
            .then((res) => (res.ok ? res.text() : ""))
            .then((html) => {
              for (const item of preloadsOf(html)) prefetch(base + item.href, item.as);
              if ((CRAFT.font.for as readonly string[]).includes(app))
                prefetch(`/craft/fonts/${CRAFT.font.file}`, "fetch");
            })
            .catch(() => undefined);
        }
      }),
    DELAY_MS,
  );
}
