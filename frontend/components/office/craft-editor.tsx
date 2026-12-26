"use client";











import { Loader2 } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { toast } from "sonner";

import type {
  CraftCommand,
  FidelityReport,
  OfficeEditorProps,
  OfficeShow,
  SaveOutput,
} from "@/components/office/editor-types";
import { CRAFT } from "@/lib/craft-versions.gen";
import { saveToDownloadCenter } from "@/lib/download-center";
import { useWhoAmI } from "@/lib/hooks";
import type { OfficeSelection } from "@/lib/office/ai/selection";
import { craftReport, type CraftMessage } from "@/lib/office/craft-notices";
import { markCraftUsed } from "@/lib/office/craft-warm";
import { quickView } from "@/lib/office/quick-view";
import type { OfficeFormat } from "@/lib/office/formats";
import { ot } from "@/lib/office/text";

type App = keyof typeof CRAFT.apps;
export const CRAFT_APP: Partial<Record<OfficeFormat, App>> = {
  xlsx: "gridcraft",
  docx: "wordcraft",
  pptx: "deckcraft",
};

type CraftApi = {
  execute(command: string, params?: Record<string, unknown>): Promise<unknown>;
  commands(): Promise<{ id: string }[]>;
  docInspect(params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  uiInspect?(params?: Record<string, unknown>): Promise<CraftUi>;
  screenshot?(params?: Record<string, unknown>): Promise<{ base64?: string; data?: string }>;
  request?(method: string, params?: Record<string, unknown>): Promise<unknown>;
};
type CraftUi = {
  message?: CraftMessage;

  grid?: number[];
  window?: number[];
  ui?: { dark?: boolean };
};
type Pending = { resolve: (bytes: Uint8Array) => void; reject: (error: Error) => void };

const SAVE_WAIT_MS = 60_000;
const OPEN_WAIT_MS = 30_000;
const NOTICE_WAIT_MS = 3_000;

const LANGUAGE: Record<string, string> = {
  "zh-CN": "zh",
  en: "en",
  ja: "ja",
  ko: "ko",
  fr: "fr",
  de: "de",
  es: "es",
  "pt-BR": "pt",
};

const READ_MODE: Partial<Record<App, string>> = {
  wordcraft: "view.readMode",
  deckcraft: "view.reading",
};


let fontData: Promise<string> | null = null;
function cjkFont(): Promise<string> {
  fontData ??= fetch(`/craft/fonts/${CRAFT.font.file}`)
    .then((res) => {
      if (!res.ok) throw new Error(`/craft/fonts/${CRAFT.font.file}: HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((buf) => {
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        bin += String.fromCharCode.apply(
          null,
          bytes.subarray(i, i + 0x8000) as unknown as number[],
        );
      return btoa(bin);
    })
    .catch((error) => {
      fontData = null;
      throw error;
    });
  return fontData;
}

const extOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function CraftEditor(props: OfficeEditorProps) {
  const app = CRAFT_APP[props.format]!;
  const me = useWhoAmI();
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const opened = useRef(false);
  const appReady = useRef(false);
  const shownBytes = useRef<Uint8Array | null>(null);


  const previewing = useRef(false);
  const full = useRef(false);
  const [quick, setQuickState] = useState<null | "view" | "loading">(null);
  const setQuick = (state: null | "view" | "loading") => {
    setQuickState(state);
    latest.current.onQuick?.(state);
  };

  const report = useRef<FidelityReport>({ dropped: [], warnings: [] });
  const pending = useRef<Pending | null>(null);
  const saving = useRef<Promise<unknown>>(Promise.resolve());


  const missedDirty = useRef(false);

  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    markCraftUsed(app);
    if ((CRAFT.font.for as readonly string[]).includes(app)) void cjkFont().catch(() => undefined);
  }, [app]);
  useEffect(() => {
    if (src || me.isLoading) return;
    const params = new URLSearchParams({ host: "parent", chrome: "notitlebar" });
    if (me.data?.display_name) params.set("author", me.data.display_name);
    setSrc(`/craft/${app}@${CRAFT.apps[app].version}/index.html?${params}`);
  }, [app, me.isLoading, me.data, src]);

  const api = (): CraftApi => {
    const win = frame.current?.contentWindow as unknown as Record<string, CraftApi> | null;
    const found = win?.[app];
    if (!found || !opened.current) throw new Error(ot.craftNotReady());
    return found;
  };
  const post = (kind: string, fields: Record<string, unknown>, transfer?: Transferable[]) =>
    frame.current?.contentWindow?.postMessage(
      { type: `${app}:${kind}`, ...fields },
      location.origin,
      transfer,
    );


  const open = async (bytes: Uint8Array) => {
    shownBytes.current = bytes;
    opened.current = false;
    let shown = bytes;
    if (app === "gridcraft" && !full.current) {
      const fast = await quickView(bytes);
      if (shownBytes.current !== bytes) return;
      if (fast) shown = fast;
    }
    previewing.current = shown !== bytes;
    const copy = previewing.current ? shown.buffer : bytes.slice().buffer;
    post("open", { name: latest.current.name, bytes: copy }, [copy]);
    const win = frame.current?.contentWindow as unknown as Record<string, CraftApi> | null;
    const stem = latest.current.name.replace(/\.[^.]+$/, "");
    const until = Date.now() + OPEN_WAIT_MS;
    while (Date.now() < until) {
      await sleep(200);
      if (shownBytes.current !== bytes) return;
      const doc = await win?.[app]?.docInspect().catch(() => null);

      if (doc && (app === "wordcraft" || JSON.stringify(doc).includes(stem))) break;
    }
    opened.current = true;
    setQuick(previewing.current ? "view" : null);
    report.current = { dropped: [], warnings: [] };
    const readMode = READ_MODE[app];
    if (latest.current.readOnly && readMode)
      await win?.[app]?.execute(readMode).catch(() => undefined);
    latest.current.onReady(report.current);
    if (missedDirty.current) {
      missedDirty.current = false;
      if (!latest.current.readOnly) latest.current.onChange();
    }
    void watchNotice(bytes, win?.[app]);
  };





  const upgrade = async (): Promise<void> => {
    if (!previewing.current || !shownBytes.current) return;
    if (upgrading.current) return upgrading.current;
    full.current = true;
    setQuick("loading");
    const run = (async () => {
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 60)));
      await reopen(shownBytes.current!);
    })().finally(() => {
      upgrading.current = null;
      if (!previewing.current) setQuick(null);
    });
    upgrading.current = run;
    return run;
  };
  const upgrading = useRef<Promise<void> | null>(null);






  const watchNotice = async (bytes: Uint8Array, craft: CraftApi | undefined) => {
    for (let waited = 0; waited < NOTICE_WAIT_MS; waited += 150) {
      if (shownBytes.current !== bytes) return;
      const ui = await craft?.uiInspect?.().catch(() => null);
      const found = craftReport(ui?.message, {
        cfCells: ot.craftCfCells(),
        cfX14: ot.craftCfX14(),
        externalLinks: ot.craftExternalLinks(),
      });
      if (found.dropped.length || found.warnings.length) {
        report.current = found;

        await dismissNotice(app, craft, frame.current).catch(() => undefined);
        if (shownBytes.current === bytes) latest.current.onReady(found);
        return;
      }
      await sleep(150);
    }
  };


  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== location.origin) return;
      const m = event.data as { type?: unknown; [key: string]: unknown };
      if (typeof m?.type !== "string" || !m.type.startsWith(`${app}:`)) return;
      const kind = m.type.slice(app.length + 1);
      if (kind === "ready") {
        const win = frame.current!.contentWindow as unknown as Record<string, CraftApi>;
        const craft = win[app]!;
        try {


          const language = LANGUAGE[latest.current.locale];
          if (language)
            await craft.execute("app.language.set", { language }).catch(() => undefined);

          if ((CRAFT.font.for as readonly string[]).includes(app))
            await craft.execute("font.add", { data: await cjkFont(), name: CRAFT.font.file });
          appReady.current = true;

          if (latest.current.bytes) await open(latest.current.bytes);
        } catch (error) {
          latest.current.onError(error instanceof Error ? error : new Error(String(error)));
        }
      } else if (kind === "dirty") {
        if (m.dirty === true && previewing.current) {

          if (!latest.current.readOnly) {
            toast.info(ot.quickTyped());
            void upgrade();
          }
          return;
        }
        if (m.dirty === true && !opened.current) missedDirty.current = true;
        else if (m.dirty === true && !latest.current.readOnly) latest.current.onChange();
        else if (m.dirty === false) missedDirty.current = false;
      } else if (kind === "save") {
        const name = String(m.name ?? "");
        const bytes = new Uint8Array(m.bytes as ArrayBuffer);
        if (typeof m.id === "string" || typeof m.id === "number") post("saved", { id: m.id });
        if (extOf(name) !== latest.current.format) {

          void saveToDownloadCenter(
            new Blob([bytes as BlobPart]),
            name,
            "application/octet-stream",
          );
          return;
        }
        const waiting = pending.current;
        pending.current = null;
        if (waiting) waiting.resolve(bytes);
        else if (!latest.current.readOnly) latest.current.onChange();
      } else if (kind === "failed") {
        const error = new Error(String(m.error ?? "failed"));
        const waiting = pending.current;
        pending.current = null;
        if (waiting) waiting.reject(error);
        else latest.current.onError(error);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [app]);





  const reopen = async (bytes: Uint8Array) => {
    const where = opened.current ? await readSelection(app, api).catch(() => null) : null;

    if (latest.current.bytes !== bytes) return;
    await open(bytes);
    if (shownBytes.current !== bytes || !where) return;
    const target =
      where.format === "xlsx"
        ? { range: `'${where.sheet.replace(/'/g, "''")}'!${where.range}` }
        : where.format === "docx"
          ? { paragraph: where.paragraph }
          : where.format === "pptx"
            ? ({ page: where.page } as OfficeShow["target"])
            : null;
    if (target) await show(app, api(), { action: "scroll_to", target }).catch(() => undefined);
  };


  const revision = useRef(props.revision);
  useEffect(() => {
    const moved = props.revision !== undefined && props.revision !== revision.current;
    if (props.revision !== undefined) revision.current = props.revision;
    const fail = (error: unknown) =>
      latest.current.onError(error instanceof Error ? error : new Error(String(error)));
    if (!props.bytes) return;
    if (!shownBytes.current) {

      if (appReady.current) void open(props.bytes).catch(fail);
    } else if (moved || shownBytes.current !== props.bytes) void reopen(props.bytes).catch(fail);
  }, [props.bytes, props.revision]);



  useEffect(() => {
    const el = frame.current;
    if (!el || !src) return;
    let doc: Document | null = null;
    const relay = (event: Event) => {
      const rect = el.getBoundingClientRect();
      if (event instanceof (el.contentWindow as unknown as typeof window).PointerEvent) {
        const e = event as PointerEvent;
        el.dispatchEvent(
          new PointerEvent(e.type, {
            bubbles: true,
            button: e.button,
            detail: e.detail,
            clientX: e.clientX + rect.left,
            clientY: e.clientY + rect.top,
          }),
        );
      } else {
        const e = event as KeyboardEvent;
        el.dispatchEvent(new KeyboardEvent(e.type, { bubbles: true, key: e.key }));
      }
    };

    const guard = (event: Event) => {
      if (!previewing.current || latest.current.readOnly) return;
      if (event instanceof (el.contentWindow as unknown as typeof window).KeyboardEvent) {
        const e = event as KeyboardEvent;
        const typing =
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          (e.key.length === 1 || ["Backspace", "Delete", "F2", "Enter"].includes(e.key));
        if (!typing) return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      toast.info(ot.quickTyped());
      void upgrade();
    };
    const attach = () => {
      doc = el.contentDocument;
      for (const type of ["pointerdown", "pointerup", "keydown"])
        doc?.addEventListener(type, relay, true);
      el.contentWindow?.addEventListener("keydown", guard, true);
      el.contentWindow?.addEventListener("dblclick", guard, true);
    };
    el.addEventListener("load", attach);
    return () => {
      el.removeEventListener("load", attach);
      for (const type of ["pointerdown", "pointerup", "keydown"])
        doc?.removeEventListener(type, relay, true);
      el.contentWindow?.removeEventListener("keydown", guard, true);
      el.contentWindow?.removeEventListener("dblclick", guard, true);
    };
  }, [src]);

  useImperativeHandle(props.handle, () => ({
    save: () => {

      if (latest.current.readOnly || previewing.current)
        return Promise.resolve<SaveOutput>({
          bytes: latest.current.bytes ?? new Uint8Array(),
          savedAs: "original",
          report: { dropped: [], warnings: [] },
        });
      const run = saving.current
        .catch(() => undefined)
        .then(async (): Promise<SaveOutput> => {
          const craft = api();
          const bytes = new Promise<Uint8Array>((resolve, reject) => {
            const timer = setTimeout(() => {
              pending.current = null;
              reject(new Error(ot.craftNoSave()));
            }, SAVE_WAIT_MS);
            pending.current = {
              resolve: (b) => (clearTimeout(timer), resolve(b)),
              reject: (e) => (clearTimeout(timer), reject(e)),
            };
          });
          await craft.execute("file.save", {});

          return { bytes: await bytes, savedAs: "rewrite", report: report.current };
        });
      saving.current = run;
      return run;
    },
    selection: () => readSelection(app, api),
    edit: upgrade,
    run: async (commands: CraftCommand[]) => {
      await upgrade();
      const craft = api();
      for (const { command, params } of commands) await craft.execute(command, params);
    },
    show: (command: OfficeShow) => show(app, api(), command),
    screenshot: async () => {
      const shot = await api()
        .screenshot?.()
        .catch(() => null);
      const data = shot?.base64 ?? shot?.data;
      return data ? `data:image/png;base64,${data}` : null;
    },
  }));

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden">
      {quick === "loading" ? (
        <div
          className="bg-background/80 text-muted-foreground absolute inset-0 z-10 flex items-center justify-center gap-2 text-sm"
          data-slot="craft-quick-loading"
        >
          <Loader2 className="size-4 animate-spin" /> {ot.quickLoading()}
        </div>
      ) : null}
      {props.readOnly && app === "gridcraft" ? (
        <p className="bg-muted/40 border-b px-3 py-1 text-xs" data-slot="craft-readonly">
          {ot.craftReadOnly()}
        </p>
      ) : null}
      {src ? (
        <iframe
          ref={frame}
          src={src}
          title={props.name}
          className="min-h-0 w-full flex-1 border-0"
          allow="fullscreen; clipboard-read; clipboard-write"
          data-slot="craft-editor"
          data-app={app}
        />
      ) : null}
    </div>
  );
}








async function dismissNotice(
  app: App,
  craft: CraftApi | undefined,
  el: HTMLIFrameElement | null,
): Promise<void> {
  if (!craft?.request || !craft.uiInspect) return;
  await craft.request("ui.key", { key: "Escape" });
  if (app !== "gridcraft" || !el) return;
  const minWidth = el.style.minWidth;
  el.style.minWidth = "2000px";
  try {
    let ui = await craft.uiInspect();
    for (let i = 0; i < 20 && (ui.window?.[0] ?? 0) < 1900; i++) {
      await sleep(50);
      ui = await craft.uiInspect();
    }
    const [, gridY] = ui.grid ?? [];
    const [width] = ui.window ?? [];
    const shot = await craft.screenshot?.();
    const data = shot?.base64 ?? shot?.data;
    if (!gridY || !width || width < 1900 || !data) return;
    const bitmap = await createImageBitmap(
      new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "image/png" }),
    );
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const scale = bitmap.width / width;


    const px = (x: number, y: number) =>
      ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data;
    const bar = (y: number) => {
      const [r, g, b] = px(4, y);
      const [r2, g2, b2] = px(width - 4, y);
      return r === r2 && g === g2 && b === b2 && b! - r! >= 12 && g! > r! && b! > g!;
    };
    const rows: number[] = [];
    for (let y = Math.max(0, gridY - 120); y < gridY; y++) if (bar(y)) rows.push(y);
    if (rows.length < 12 || rows.length > 40) return;
    await craft.request("ui.click", { x: width - 22, y: (rows[0]! + rows.at(-1)!) / 2 });
  } finally {
    el.style.minWidth = minWidth;
  }
}

type Block = { type?: string; cells?: unknown[][]; cols?: number };
type DeckSel = { shapes?: number[]; slide?: number };


async function readSelection(app: App, api: () => CraftApi): Promise<OfficeSelection | null> {
  let craft: CraftApi;
  try {
    craft = api();
  } catch {
    return null;
  }
  const doc = await craft.docInspect().catch(() => null);
  if (!doc) return null;
  if (app === "gridcraft") {
    const sheets = (doc.sheets as { name: string }[] | undefined) ?? [];
    const sheet = sheets[Number(doc.activeSheet ?? 0)]?.name;
    const range = String(doc.selection ?? "").split(",")[0];
    return sheet && range ? { format: "xlsx", sheet, range, text: "" } : null;
  }
  if (app === "wordcraft") {
    const sel = doc.selection as
      { anchor?: { path?: number[] }; focus?: { path?: number[] }; text?: string } | undefined;
    if (!sel?.anchor?.path || !sel.focus?.path) return null;

    const blocks = (doc.blocks as Block[] | undefined) ?? [];
    const number = (path: number[]) => {
      const [block = 0, row = 0, col = 0] = path;
      let n = 0;
      for (const b of blocks.slice(0, block))
        n += b.type === "table" ? (b.cells ?? []).reduce((sum, r) => sum + r.length, 0) : 1;
      const here = blocks[block];
      return here?.type === "table" ? n + row * (here.cols ?? 1) + col + 1 : n + 1;
    };
    const [a, b] = [number(sel.anchor.path), number(sel.focus.path)].sort((x, y) => x - y);
    return { format: "docx", paragraph: a!, paragraphEnd: b!, text: sel.text ?? "" };
  }

  const sel = doc.selection as DeckSel | undefined;
  const slides = (doc.slides as { id: number; index: number }[] | undefined) ?? [];
  const index = sel?.slide ?? 0;
  const slide = slides[index];
  if (!slide) return null;
  const shapes = sel?.shapes ?? [];
  let text = "";
  if (shapes.length) {
    const info = (await craft.execute("slide.inspect", { index }).catch(() => null)) as {
      shapes?: { id: number; text?: unknown }[];
    } | null;
    text = (info?.shapes ?? [])
      .filter((s) => shapes.includes(s.id) && typeof s.text === "string" && s.text)
      .map((s) => s.text as string)
      .join(" / ");
  }
  return {
    format: "pptx",
    slide: String(slide.id),
    page: index + 1,
    elements: shapes.map(String),
    text,
  };
}


async function show(app: App, craft: CraftApi, { action, target }: OfficeShow): Promise<void> {
  const t = target as OfficeShow["target"] & { text?: string; occurrence?: number; page?: number };
  if (app === "gridcraft") {
    if (!t.range) throw new Error("no range");
    await craft.execute("edit.goTo", { reference: t.range });
    return;
  }
  if (app === "wordcraft") {
    if (t.text) {
      await craft.execute("select.text", {
        text: t.text,
        ...(t.occurrence ? { occurrence: t.occurrence } : {}),
      });
      return;
    }
    if (!t.paragraph) throw new Error("no paragraph");
    await craft.execute("edit.goto", { paragraph: t.paragraph });
    if (action === "select") await craft.execute("select.paragraph", {});
    return;
  }
  if (t.page) await craft.execute("slide.go", { index: t.page - 1 });
  else if (t.slide && /^\d+$/.test(t.slide))
    await craft.execute("slide.go", { id: Number(t.slide) });
  else throw new Error(`no such slide: ${t.slide ?? ""}`);
  if (action === "select" && t.element && /^\d+$/.test(t.element))
    await craft.execute("selection.select", { id: Number(t.element) });
}
