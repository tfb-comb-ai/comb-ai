








import type { AnalyticsPublic } from "@/lib/contracts.gen";

type AnyFn = (...args: unknown[]) => void;
type Win = Window & {
  _czc?: unknown[][];
  _hmt?: unknown[][];
  dataLayer?: unknown[];
  gtag?: AnyFn;
  umami?: { track: (fn: (props: Record<string, unknown>) => Record<string, unknown>) => void };
  plausible?: AnyFn & { q?: unknown[] };
};

const MARK = "data-shuzi-analytics";


export function pagePath(url: string): string {
  const cut = url.search(/[?#]/);
  const path = cut < 0 ? url : url.slice(0, cut);
  return path || "/";
}

export function isExcluded(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => {
    const base = p.endsWith("/") ? p.slice(0, -1) : p;
    return base === "" || path === base || path.startsWith(`${base}/`);
  });
}

function addScript(
  doc: Document,
  tool: string,
  attrs: Record<string, string>,
  onload?: () => void,
) {
  const el = doc.createElement("script");
  el.async = true;
  el.setAttribute(MARK, tool);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (onload) el.addEventListener("load", onload);
  doc.head.appendChild(el);
}


export function injectCustom(doc: Document, html: string): void {
  const tpl = doc.createElement("template");
  tpl.innerHTML = html;
  for (const node of Array.from(tpl.content.childNodes)) {
    if (node instanceof (doc.defaultView?.HTMLScriptElement ?? HTMLScriptElement)) {
      const el = doc.createElement("script");
      for (const a of Array.from(node.attributes)) el.setAttribute(a.name, a.value);
      el.text = node.text;
      el.setAttribute(MARK, "custom");
      doc.head.appendChild(el);
    } else if (node.nodeType === 1) {
      (node as Element).setAttribute(MARK, "custom");
      doc.head.appendChild(doc.importNode(node, true));
    }
  }
}

export type Tracker = { track: (path: string) => void };


export function installAnalytics(
  cfg: AnalyticsPublic,
  win: Window = window,
  doc: Document = document,
): Tracker {
  const w = win as Win;
  const trackers: ((path: string) => void)[] = [];
  const guard = (fn: () => void) => {
    try {
      fn();
    } catch {

    }
  };

  if (cfg.cnzz?.site_id) {
    const id = cfg.cnzz.site_id;
    guard(() => {
      w._czc = w._czc || [];
      w._czc.push(["_setAutoPageview", false]);
      addScript(doc, "cnzz", {
        src: `https://s4.cnzz.com/z.js?id=${encodeURIComponent(id)}&async=1`,
      });
      trackers.push((path) => w._czc!.push(["_trackPageview", path]));
    });
  }
  if (cfg.baidu?.site_id) {
    const id = cfg.baidu.site_id;
    guard(() => {
      w._hmt = w._hmt || [];
      w._hmt.push(["_setAutoPageview", false]);
      addScript(doc, "baidu", { src: `https://hm.baidu.com/hm.js?${encodeURIComponent(id)}` });
      trackers.push((path) => w._hmt!.push(["_trackPageview", path]));
    });
  }
  if (cfg.ga4?.measurement_id) {
    const id = cfg.ga4.measurement_id;
    guard(() => {
      w.dataLayer = w.dataLayer || [];

      w.gtag =
        w.gtag ||
        function gtag() {
          // eslint-disable-next-line prefer-rest-params
          w.dataLayer!.push(arguments);
        };
      w.gtag("js", new Date());
      w.gtag("config", id, { send_page_view: false });
      addScript(doc, "ga4", {
        src: `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`,
      });
      trackers.push((path) =>
        w.gtag!("event", "page_view", {
          page_path: path,
          page_location: `${win.location.origin}${path}`,
        }),
      );
    });
  }
  if (cfg.umami?.website_id && cfg.umami.script_url) {
    const { website_id, script_url } = cfg.umami;
    guard(() => {

      let pending: string | null = null;
      const send = (path: string) => w.umami!.track((props) => ({ ...props, url: path }));
      addScript(
        doc,
        "umami",
        { src: script_url, "data-website-id": website_id, "data-auto-track": "false" },
        () => guard(() => pending !== null && send(pending)),
      );
      trackers.push((path) => (w.umami ? send(path) : (pending = path)));
    });
  }
  if (cfg.plausible?.domain && cfg.plausible.script_url) {
    const { domain, script_url } = cfg.plausible;
    guard(() => {

      w.plausible =
        w.plausible ||
        Object.assign(
          function plausible() {
            // eslint-disable-next-line prefer-rest-params
            (w.plausible!.q = w.plausible!.q || []).push(arguments);
          },
          { q: [] as unknown[] },
        );
      addScript(doc, "plausible", { src: script_url, "data-domain": domain });
      trackers.push((path) => w.plausible!("pageview", { u: `${win.location.origin}${path}` }));
    });
  }
  if (cfg.custom?.head) {
    const head = cfg.custom.head;
    guard(() => injectCustom(doc, head));
  }

  return {
    track: (path) => {
      for (const t of trackers) guard(() => t(path));
    },
  };
}
