"use client";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { queryColumnLabel } from "@/i18n/record-text";
import type { QueryResult } from "@/lib/contracts.gen";
import type { HTMLPerspectiveViewerElement } from "@perspective-dev/viewer";
import type { Table, Client } from "@perspective-dev/client";
import { toExplorerData } from "@/lib/explorer-data";
import type { ExplorerControls } from "./config-toolbar";
import "@perspective-dev/viewer/themes/pro.css";
type Runtime = { worker: () => Promise<Client> };
declare global {
  interface Window {
    shuziPerspective?: Runtime;
  }
}
let runtime: Promise<Runtime> | undefined;
function loadRuntime() {
  if (window.shuziPerspective) return Promise.resolve(window.shuziPerspective);
  return (runtime ??= new Promise<Runtime>((resolve, reject) => {
    const script = document.createElement("script");
    script.type = "module";
    script.src = "/vendor/perspective/bootstrap.js";
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("shuzi-perspective-ready", ready);
      window.removeEventListener("shuzi-perspective-error", failed);
    };
    const failed = () => {
      cleanup();
      runtime = undefined;
      script.remove();
      reject(new Error(translate("lightdash:perspective_resources_error")));
    };
    const ready = () => {
      cleanup();
      resolve(window.shuziPerspective!);
    };
    const timer = setTimeout(failed, 45000);
    window.addEventListener("shuzi-perspective-ready", ready);
    window.addEventListener("shuzi-perspective-error", failed);
    script.onerror = failed;
    document.head.append(script);
  }));
}
export default function PerspectiveEditor({
  result,
  onReady,
  onError,
}: {
  result: QueryResult;
  onReady: (c: ExplorerControls | null) => void;
  onError: (e: string) => void;
}) {
  const { t, locale } = useLocale();
  const host = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLPerspectiveViewerElement | null>(null);

  const left = useRef<{ result: QueryResult; config: Promise<Record<string, unknown>> } | null>(
    null,
  );
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [config, setConfig] = useState<{
    group_by: string[];
    split_by: string[];
    columns: string[];
    sort: [string, "asc" | "desc"][];
    settings: boolean;
  }>({ group_by: [], split_by: [], columns: [], sort: [], settings: false });
  const [filterField, setFilterField] = useState("");
  const [filterValue, setFilterValue] = useState("");
  async function patch(value: Record<string, unknown>) {
    const viewer = viewerRef.current;
    if (!viewer) return;
    setBusy(true);
    try {
      await viewer.restore(value);
    } catch (e) {
      onError(e instanceof Error ? e.message : translate("lightdash:perspective_load_error"));
    } finally {
      setBusy(false);
    }
  }
  const selected = (select: HTMLSelectElement) =>
    Array.from(select.selectedOptions, (option) => option.value);
  const fields = result.columns.map((column) => (
    <option key={column.name} value={column.name}>
      {queryColumnLabel(column, locale)}
    </option>
  ));
  useEffect(() => {
    let cancelled = false;
    let settled = false;
    let viewer: HTMLPerspectiveViewerElement | undefined,
      table: Table | undefined,
      client: Client | undefined;
    const syncConfig = async () => {
      if (!viewer || cancelled) return;
      const current = await viewer.save();
      if (!cancelled)
        setConfig({
          group_by: current.group_by ?? [],
          split_by: current.split_by ?? [],
          columns: (current.columns ?? []).filter((column): column is string => column !== null),
          sort: (current.sort ?? []).filter(
            (sort): sort is [string, "asc" | "desc"] => sort[1] === "asc" || sort[1] === "desc",
          ),
          settings: current.settings ?? false,
        });
    };
    const changed = () => {
      void syncConfig().catch(() => {});
    };
    async function dispose() {
      if (viewer) {
        viewer.removeEventListener("perspective-config-update", changed);
        if (viewerRef.current === viewer) viewerRef.current = null;
        await viewer.delete();
        viewer.remove();
        viewer = undefined;
      }
      if (table) {
        await table.delete();
        table = undefined;
      }
      if (client) {
        client.terminate();
        client = undefined;
      }
    }
    void (async () => {
      try {
        const p = await loadRuntime();
        if (cancelled) return;
        client = await p.worker();
        const data = toExplorerData(result);


        const schema: Record<string, "float" | "string" | "boolean"> = Object.fromEntries(
          Object.entries(data.types).map(([name, type]) => [
            name,
            type === "integer" ? "float" : type,
          ]),
        );
        table = await client.table(schema);
        await table.update(data.rows);
        if (cancelled) {
          await dispose();
          return;
        }
        viewer = document.createElement("perspective-viewer");
        viewerRef.current = viewer;
        viewer.addEventListener("perspective-config-update", changed);
        viewer.style.cssText = "display:block;width:100%;height:100%;min-height:0";
        host.current?.append(viewer);
        await viewer.load(table);

        await viewer.restore({ plugin: "Datagrid", settings: false, theme: "Pro Light" });
        const resume =
          left.current?.result === result ? await left.current.config.catch(() => null) : null;
        if (resume) await viewer.restore(resume);
        if (cancelled) {
          await dispose();
          return;
        }
        await syncConfig();
        setAvailable(true);
        onReady({
          resumed: !!resume,
          settled: () => {
            settled = true;
          },
          save: async () => {
            const { table: _table, ...config } = await viewer!.save();
            return config;
          },
          restore: async (c) => {
            if (!c || typeof c !== "object" || Array.isArray(c))
              throw new Error(translate("lightdash:perspective_config_error"));
            const layout = { ...c } as Record<string, unknown>;
            delete layout.table;
            await viewer!.restore(layout);
            await syncConfig();
          },
          reset: async () => {
            await viewer!.reset();
            await viewer!.restore({ plugin: "Datagrid", settings: false });
            await syncConfig();
          },
        });
      } catch (e) {
        if (!cancelled)
          onError(e instanceof Error ? e.message : translate("lightdash:perspective_load_error"));
        await dispose();
      }
    })();
    return () => {
      cancelled = true;
      setAvailable(false);
      onReady(null);
      const config =
        viewer && settled
          ? viewer.save().then(({ table: _table, ...rest }) => rest as Record<string, unknown>)
          : null;
      if (config) left.current = { result, config };
      void Promise.resolve(config)
        .catch(() => {})
        .then(dispose)
        .catch(() => {});
    };
  }, [result, onReady, onError]);
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <details className="bg-background shrink-0 border-b text-xs">
        <summary className="cursor-pointer px-3 py-2">
          {t("lightdash:perspective_controls")}
        </summary>
        <fieldset
          disabled={!available || busy}
          className="flex flex-wrap items-start gap-3 px-3 pb-3 disabled:opacity-50"
        >
          <label className="flex min-w-32 flex-col gap-1">
            {t("lightdash:perspective_group")}
            <select
              multiple
              size={3}
              className="bg-background rounded border p-1"
              value={config.group_by}
              onChange={(event) => void patch({ group_by: selected(event.currentTarget) })}
            >
              {fields}
            </select>
          </label>
          <label className="flex min-w-32 flex-col gap-1">
            {t("lightdash:perspective_split")}
            <select
              multiple
              size={3}
              className="bg-background rounded border p-1"
              value={config.split_by}
              onChange={(event) => void patch({ split_by: selected(event.currentTarget) })}
            >
              {fields}
            </select>
          </label>
          <label className="flex min-w-32 flex-col gap-1">
            {t("lightdash:perspective_columns")}
            <select
              multiple
              size={3}
              className="bg-background rounded border p-1"
              value={config.columns}
              onChange={(event) => void patch({ columns: selected(event.currentTarget) })}
            >
              {fields}
            </select>
          </label>
          <div className="flex flex-col gap-2">
            <label className="flex flex-col gap-1">
              {t("lightdash:perspective_sort")}
              <select
                className="bg-background rounded border p-1"
                value={config.sort[0]?.[0] ?? ""}
                onChange={(event) =>
                  void patch({
                    sort: event.currentTarget.value
                      ? [[event.currentTarget.value, config.sort[0]?.[1] ?? "asc"]]
                      : [],
                  })
                }
              >
                <option value="">{t("lightdash:perspective_none")}</option>
                {fields}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              {t("lightdash:perspective_sort_direction")}
              <select
                className="bg-background rounded border p-1"
                value={config.sort[0]?.[1] ?? "asc"}
                disabled={!config.sort.length}
                onChange={(event) =>
                  void patch({ sort: [[config.sort[0][0], event.currentTarget.value]] })
                }
              >
                <option value="asc">{t("lightdash:perspective_ascending")}</option>
                <option value="desc">{t("lightdash:perspective_descending")}</option>
              </select>
            </label>
          </div>
          <div className="flex flex-col gap-2">
            <label className="flex flex-col gap-1">
              {t("lightdash:perspective_filter")}
              <select
                className="bg-background rounded border p-1"
                value={filterField}
                onChange={(event) => setFilterField(event.currentTarget.value)}
              >
                <option value="">{t("lightdash:perspective_none")}</option>
                {fields}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              {t("lightdash:perspective_filter_value")}
              <input
                className="bg-background rounded border p-1"
                value={filterValue}
                onChange={(event) => setFilterValue(event.currentTarget.value)}
              />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                className="rounded border px-2 py-1"
                disabled={!filterField}
                onClick={() => {
                  const type = toExplorerData(result).types[filterField];
                  const value =
                    type === "integer" &&
                    /^-?\d+$/.test(filterValue) &&
                    Number.isSafeInteger(Number(filterValue))
                      ? Number(filterValue)
                      : type === "boolean" && ["true", "false"].includes(filterValue)
                        ? filterValue === "true"
                        : filterValue;
                  void patch({ filter: [[filterField, "==", value]] });
                }}
              >
                {t("lightdash:perspective_apply")}
              </button>
              <button
                type="button"
                className="rounded border px-2 py-1"
                onClick={() => void patch({ filter: [] })}
              >
                {t("lightdash:perspective_clear")}
              </button>
            </div>
          </div>
          <button
            type="button"
            aria-pressed={config.settings}
            className="rounded border px-2 py-1"
            onClick={() => void patch({ settings: !config.settings })}
          >
            {t("lightdash:perspective_advanced")}
          </button>
          <p className="text-muted-foreground basis-full">
            {t("lightdash:perspective_advanced_note")}
          </p>
        </fieldset>
      </details>
      <div ref={host} className="min-h-0 min-w-0 flex-1 overflow-hidden bg-white text-black" />
    </div>
  );
}
