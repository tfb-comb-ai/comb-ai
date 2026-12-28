"use client";
import { getLocale, subscribeLocale, translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useQuery } from "@tanstack/react-query";
import { connect, WindowMessenger, type Connection } from "penpal";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import { useKeptBusy } from "@/components/keep-alive";
import { api } from "@/lib/api";
import type { NativeQueryRequest, NativeQueryResult } from "@/lib/contracts.gen";
import { perfHeaders } from "@/lib/perf/monitor-api";
import {
  buildSrcdoc,
  createQueryHold,
  createThrottle,
  DOWNLOADS_PER_MINUTE,
  isPickEndMessage,
  parseDownloadMessage,
  parsePickMessage,
  pickGenOf,
  parseQueryMessage,
  type PickedElement,
  QUERIES_PER_MINUTE,
  safeFileName,
  SANDBOX,
  SANDBOX_NO_EXPORT,
  parseStatusMessage,
  type PageStatus,
  parseComputedReport,
  parseEditItem,
  parseShot,
  type EditItem,
} from "@/lib/data-app";
import type { ElementChange } from "@/lib/assistant/page-source";
import { buildEml, parseEmailMessage } from "@/lib/data-app-export";
import type { QueryEvent } from "@/lib/assistant/card-queries";
import { useChatOptions } from "@/lib/assistant/options";
import { t } from "@/lib/assistant/text";
import { goneMessage, isModelGone } from "@/lib/model-gone";
import { gt } from "@/lib/page-gallery/text";
import { fetchPageStatics, missingStyle, sourcesFrom } from "@/lib/page-kit";


function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}


export type EditBridge = {
  apply: (src: string, change: ElementChange) => Promise<boolean>;
  select: (src: string | null) => Promise<EditItem | null>;

  computed: (
    src: string,
  ) => Promise<{ computed: Record<string, string>; inherited: string[] } | null>;
};





export type PickBridge = {
  shot: (target: { src?: string; selector?: string }) => Promise<string | null>;
  notes: (notes: { n: number; src?: string; selector?: string }[]) => void;
};


export type EditHooks = {
  active: boolean;
  onSelect: (item: EditItem) => void;
  onText: (src: string, before: string, after: string) => void;
  onExit: () => void;

  onRemove: (src: string) => void;

  onMove: (src: string, where: "before" | "after", target: string) => void;

  onUndo: (redo: boolean) => void;

  labels: { remove: string; parent: string; card: string };
  bridge: RefObject<EditBridge | null>;
};

type FrameMethods = {
  mode: (on: boolean, labels?: EditHooks["labels"]) => boolean;
  apply: (src: string, change: ElementChange) => { ok: boolean };
  select: (src: string | null) => unknown;
  computed: (src: string) => unknown;
  shot: (src: string) => unknown;
};

const TEXT_LIMIT = 2000;
type PageQuery = NonNullable<ReturnType<typeof parseQueryMessage>>;


async function safely<T>(call: () => Promise<T> | T | undefined, fallback: T): Promise<T> {
  try {
    return (await call()) ?? fallback;
  } catch {
    return fallback;
  }
}


export function DataAppViewer({
  html,
  reportId,
  runQuery,
  canExport = false,
  sources: given,
  picking = null,
  onPicked,
  onPickEnd,
  onQuery,
  onQueryBusy,
  onStatus,
  onReady,
  edit,
  mark = false,
  pickBridge,
  canEdit = false,
}: {
  html: string;
  reportId?: string;





  canExport?: boolean;

  runQuery?: (request: NativeQueryRequest) => Promise<NativeQueryResult>;




  sources?: string[];




  picking?: "click" | "box" | null;

  onPicked?: (items: PickedElement[]) => void;

  onPickEnd?: () => void;




  onQuery?: (event: QueryEvent) => void;




  onQueryBusy?: (delta: 1 | -1) => void;

  onStatus?: (status: PageStatus) => void;





  onReady?: () => void;




  edit?: EditHooks;

  mark?: boolean;

  pickBridge?: RefObject<PickBridge | null>;

  canEdit?: boolean;
}) {
  const { locale: uiLocale } = useLocale();


  const frame = useRef<HTMLIFrameElement | null>(null);
  const setFrame = useCallback((node: HTMLIFrameElement | null) => {
    if (node) frame.current = node;
  }, []);
  const stopListening = useRef<(() => void) | null>(null);

  const pickingRef = useRef(picking);
  const onPickedRef = useRef(onPicked);
  const onPickEndRef = useRef(onPickEnd);
  const onQueryRef = useRef(onQuery);
  const onQueryBusyRef = useRef(onQueryBusy);
  const onStatusRef = useRef(onStatus);
  const onReadyRef = useRef(onReady);
  const editRef = useRef(edit);
  const pickBridgeRef = useRef(pickBridge);
  const notesRef = useRef<{ n: number; src?: string; selector?: string }[]>([]);
  const connection = useRef<Connection<FrameMethods> | null>(null);
  const remote = useRef<FrameMethods | null>(null);

  const shown = useRef<HTMLIFrameElement | null>(null);
  const editable = Boolean(edit);


  const generation = useRef(0);

  const [hold] = useState(() =>
    createQueryHold<PageQuery>(({ id }) =>
      frame.current?.contentWindow?.postMessage(
        { type: "shuzi:result", id, error: translate("host:m_16bcfe196119") },
        "*",
      ),
    ),
  );
  const inFlight = useRef(0);
  useKeptBusy(() => inFlight.current > 0);
  useEffect(() => {
    pickingRef.current = picking;
    onPickedRef.current = onPicked;
    onPickEndRef.current = onPickEnd;
    onQueryRef.current = onQuery;
    onQueryBusyRef.current = onQueryBusy;
    onStatusRef.current = onStatus;
    onReadyRef.current = onReady;
    editRef.current = edit;
    pickBridgeRef.current = pickBridge;
  });

  const editing = edit?.active ?? false;
  useEffect(() => {
    void safely(() => remote.current?.mode(editing, editRef.current?.labels), false);
  }, [editing]);


  useEffect(
    () => () =>
      void setTimeout(() => {
        if (shown.current?.isConnected) return;
        connection.current?.destroy();
        connection.current = null;
        remote.current = null;
      }, 0),
    [],
  );


  const pickGen = useRef(0);
  useEffect(() => {
    pickGen.current += 1;
    frame.current?.contentWindow?.postMessage(
      { type: "shuzi:pick", mode: picking, gen: pickGen.current },
      "*",
    );

    if (picking) frame.current?.focus();
  }, [picking]);
  const options = useChatOptions(given === undefined);

  const sources = given ?? (options.isPending ? null : sourcesFrom(options.data));

  const statics = useQuery({
    queryKey: ["page-statics"],
    queryFn: fetchPageStatics,
    staleTime: Infinity,
  }).data;
  const srcDoc = useMemo(
    () =>
      statics && sources
        ? buildSrcdoc(html, {
            origin: window.location.origin,
            sources,
            styles: statics.styles.map((style) => style.id),
            libs: statics.libs,
            components: statics.components,
            edit: editable,
            mark,
          })
        : null,

    // eslint-disable-next-line react-hooks/exhaustive-deps
    [html, statics, sources?.join(","), editable, mark],
  );

  useEffect(() => {
    stopListening.current?.();

    const shownInPage = (on: boolean) =>
      frame.current?.contentWindow?.postMessage({ type: "shuzi:shown", on }, "*");
    shownInPage(true);
    const allow = createThrottle(QUERIES_PER_MINUTE, 60_000);
    const allowDownload = createThrottle(DOWNLOADS_PER_MINUTE, 60_000);
    const sendLocale = () =>
      frame.current?.contentWindow?.postMessage({ type: "shuzi:locale", locale: getLocale() }, "*");
    const unsubscribe = subscribeLocale(sendLocale);
    const setBusy = (delta: 1 | -1) => {
      inFlight.current += delta;
      onQueryBusyRef.current?.(delta);
    };

    const shots = new Map<string, (image: string | null) => void>();
    if (pickBridgeRef.current)
      pickBridgeRef.current.current = {
        shot: (target) =>
          new Promise((resolve) => {
            const win = frame.current?.contentWindow;
            if (!win) return resolve(null);
            const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
            const timer = setTimeout(() => {
              shots.delete(id);
              resolve(null);
            }, 8000);
            shots.set(id, (image) => {
              clearTimeout(timer);
              resolve(image);
            });
            win.postMessage({ type: "shuzi:shot", id, ...target }, "*");
          }),
        notes: (notes) => {
          notesRef.current = notes;
          frame.current?.contentWindow?.postMessage({ type: "shuzi:notes", notes }, "*");
        },
      };
    async function onMessage(event: MessageEvent) {

      if (frame.current && !frame.current.isConnected) return stop();

      if (event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === "shuzi:shot-result") {
        const id = typeof event.data.id === "string" ? event.data.id : "";
        const done = shots.get(id);
        if (done) {
          shots.delete(id);
          done(parseShot(event.data.image));
        }
        return;
      }
      if (event.data?.type === "shuzi:ready") {
        generation.current += 1;
        hold.reset();

        if (frame.current) frame.current.dataset.generation = String(generation.current);
        shown.current = frame.current;
        onReadyRef.current?.();
        if (editRef.current && frame.current?.contentWindow)
          connectEdit(frame.current.contentWindow);
        sendLocale();

        if (pickingRef.current)
          frame.current?.contentWindow?.postMessage(
            { type: "shuzi:pick", mode: pickingRef.current, gen: pickGen.current },
            "*",
          );
        frame.current?.contentWindow?.postMessage(
          { type: "shuzi:permissions", export: canExport },
          "*",
        );

        if (notesRef.current.length)
          frame.current?.contentWindow?.postMessage(
            { type: "shuzi:notes", notes: notesRef.current },
            "*",
          );
        return;
      }
      const picked = parsePickMessage(event.data);
      if (picked) {

        if (pickingRef.current && pickGenOf(event.data) === pickGen.current)
          onPickedRef.current?.(picked);
        return;
      }
      if (isPickEndMessage(event.data)) {
        if (pickingRef.current && pickGenOf(event.data) === pickGen.current)
          onPickEndRef.current?.();
        return;
      }
      const status = parseStatusMessage(event.data);
      if (status) {
        onStatusRef.current?.(status);
        return;
      }
      const download = parseDownloadMessage(event.data);
      if (download) {

        const answer = (body: object) =>
          frame.current?.contentWindow?.postMessage(
            { type: "shuzi:result", id: download.id, ...body },
            "*",
          );
        if (!canExport)
          return answer({ error: translate("common:settings.switches.exportBlocked") });
        if (!allowDownload()) return answer({ error: translate("host:m_16bcfe196119") });
        const blob =
          typeof download.content === "string"
            ? new Blob([download.content], { type: `${download.type};charset=utf-8` })
            : new Blob([download.content as Uint8Array<ArrayBuffer>], { type: download.type });
        saveFile(blob, download.name);
        return answer({ result: { name: download.name } });
      }
      const email = parseEmailMessage(event.data);
      if (email) {

        const answer = (body: object) =>
          frame.current?.contentWindow?.postMessage(
            { type: "shuzi:result", id: email.id, ...body },
            "*",
          );
        if (!canExport)
          return answer({ error: translate("common:settings.switches.exportBlocked") });
        if ("error" in email) return answer({ error: email.error });
        if (!allowDownload()) return answer({ error: translate("host:m_16bcfe196119") });
        const name = safeFileName(email.draft.name, "message/rfc822");
        saveFile(new Blob([buildEml(email.draft)], { type: "message/rfc822" }), name);
        return answer({ result: { name } });
      }
      const message = parseQueryMessage(event.data);
      if (message && !hold.take(message)) await answer([message]);
    }

    async function answer(messages: PageQuery[]) {
      const request = messages[0].request;
      const reply = (body: object) =>
        messages.forEach(({ id }) =>
          frame.current?.contentWindow?.postMessage({ type: "shuzi:result", id, ...body }, "*"),
        );
      const inThisPage = generation.current;
      const report = (body: { result?: NativeQueryResult; error?: string; gone?: boolean }) => {
        if (generation.current !== inThisPage) return;

        for (const card of new Set(messages.flatMap((m) => m.cards ?? [m.card])))
          onQueryRef.current?.({ request, card, ...body });
      };
      if (!allow()) {
        const error = translate("host:m_16bcfe196119");
        report({ error });
        return reply({ error });
      }
      setBusy(1);
      try {
        const result = runQuery
          ? await runQuery(request)
          : await api.request<NativeQueryResult>("/query", {
              method: "POST",
              body: request,

              headers: perfHeaders("dataapp", reportId),
            });
        report({ result });
        reply({ result });
      } catch (e) {
        const gone = isModelGone(e);

        const error = gone
          ? goneMessage(e, t.modelGone())
          : e instanceof Error
            ? e.message
            : translate("host:m_bf4cedf76a4e");
        report({ error, gone });
        reply({ error });
      } finally {
        setBusy(-1);
      }
    }


    function connectEdit(target: Window) {
      connection.current?.destroy();
      remote.current = null;
      const hooks = () => editRef.current;
      const made = connect<FrameMethods>({
        messenger: new WindowMessenger({ remoteWindow: target, allowedOrigins: ["*"] }),
        methods: {
          selected: (raw: unknown) => {
            const item = parseEditItem(raw);
            if (item && hooks()?.active) hooks()!.onSelect(item);
          },
          text: (src: unknown, before: unknown, after: unknown) => {
            if (typeof src !== "string" || typeof before !== "string" || typeof after !== "string")
              return;
            if (before.length > TEXT_LIMIT || after.length > TEXT_LIMIT) return;
            if (hooks()?.active) hooks()!.onText(src, before, after);
          },
          exit: () => hooks()?.onExit(),
          remove: (src: unknown) => {
            if (typeof src === "string" && /^n\d{1,6}$/.test(src) && hooks()?.active)
              hooks()!.onRemove(src);
          },
          moved: (src: unknown, where: unknown, target: unknown) => {
            const ok = (value: unknown): value is string =>
              typeof value === "string" && /^n\d{1,6}$/.test(value);
            if (
              ok(src) &&
              ok(target) &&
              (where === "before" || where === "after") &&
              hooks()?.active
            )
              hooks()!.onMove(src, where, target);
          },
          undo: (redo: unknown) => {
            if (hooks()?.active) hooks()!.onUndo(redo === true);
          },
        },
      });
      connection.current = made;
      void made.promise
        .then((methods) => {
          if (connection.current !== made) return;
          remote.current = methods as unknown as FrameMethods;
          void safely(() => remote.current?.mode(hooks()?.active ?? false, hooks()?.labels), false);
          const bridge = hooks()?.bridge;
          if (bridge)
            bridge.current = {
              apply: async (src, change) =>
                connection.current === made &&
                Boolean((await safely(() => remote.current?.apply(src, change), { ok: false })).ok),
              select: async (src) =>
                connection.current === made
                  ? parseEditItem(await safely(() => remote.current?.select(src), null))
                  : null,
              computed: async (src) =>
                connection.current === made
                  ? parseComputedReport(await safely(() => remote.current?.computed(src), null))
                  : null,
            };
        })

        .catch(() => {});
    }
    window.addEventListener("message", onMessage);
    function stop() {
      unsubscribe();
      window.removeEventListener("message", onMessage);
    }
    stopListening.current = stop;
    hold.show().forEach((messages) => void answer(messages));


    return () => {
      shownInPage(false);
      hold.hide();
      setTimeout(() => {
        if (!frame.current?.isConnected) stop();
      }, 0);
    };
  }, [reportId, runQuery, canExport, hold]);

  const missing = canEdit
    ? missingStyle(
        html,
        (statics?.styles ?? []).map((style) => style.id),
      )
    : null;

  if (srcDoc === null) return null;
  return (
    <>
      <iframe
        ref={setFrame}
        title="Data App"

        key={canExport ? "export" : "no-export"}
        sandbox={canExport ? SANDBOX : SANDBOX_NO_EXPORT}
        srcDoc={srcDoc}
        className="min-h-0 w-full flex-1 border-0"
      />

      {missing ? (
        <p
          role="status"
          className="text-muted-foreground bg-muted w-full shrink-0 border-t px-3 py-1.5 text-xs"
          data-slot="page-style-missing"
        >
          {gt.styleMissing(missing)}
        </p>
      ) : null}
    </>
  );
}
