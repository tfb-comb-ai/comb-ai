



import { DASHBOARD_GRID_CLASS, SCREENSHOT_READY_INDICATOR_ID } from "@lightdash/common";
import { toBlob } from "html-to-image";
import { useSyncExternalStore } from "react";
import { exportColorMap, recolor } from "@/lib/comb-week";
import { resolveCssVars } from "../shims/vegaColors";

export type ScreenshotRequest = {

  path: string;

  width: number;

  storage: Record<string, unknown>;

  tiles?: boolean;
};


export type TileShot = { title: string; blob: Blob; width: number; height: number };
export type ScreenshotResult = { blob: Blob; failures: number; tiles?: TileShot[] };

type Job = ScreenshotRequest & {
  host: string;
  resolve: (r: ScreenshotResult) => void;
  reject: (e: Error) => void;
};


const READY_TIMEOUT_MS = 3 * 60_000;


const hosts: string[] = [];
let current: Job | null = null;
let tail: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function registerScreenshotHost(id: string): () => void {
  hosts.push(id);
  return () => {
    hosts.splice(hosts.lastIndexOf(id), 1);
    if (current?.host === id) current.reject(new Error("报表页已关闭，导出中断"));
  };
}


export function captureDashboard(request: ScreenshotRequest) {
  const run = () =>
    new Promise<ScreenshotResult>((resolve, reject) => {
      const host = hosts.at(-1);
      if (!host) return reject(new Error("报表页没有打开，无法导出图片"));
      for (const [key, value] of Object.entries(request.storage))
        if (value !== undefined) sessionStorage.setItem(key, JSON.stringify(value));
      const done = () => {
        for (const key of Object.keys(request.storage)) sessionStorage.removeItem(key);
        current = null;
        emit();
      };
      current = {
        ...request,
        host,
        resolve: (r) => (done(), resolve(r)),
        reject: (e) => (done(), reject(e)),
      };
      emit();
    });
  const result = tail.then(run, run);
  tail = result.catch(() => undefined);
  return result;
}

const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));
export const useScreenshotJob = (host: string) =>
  useSyncExternalStore(
    subscribe,
    () => (current?.host === host ? current : null),
    () => null,
  );

const frame = () => new Promise((r) => requestAnimationFrame(r));

const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";


export async function captureWhenReady(container: HTMLElement, job: Job) {
  try {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    let ready: Element | null = null;
    while (!(ready = container.querySelector(`#${SCREENSHOT_READY_INDICATOR_ID}`))) {
      if (current !== job) return;
      if (Date.now() > deadline) throw new Error("看板图块加载超时，未能生成图片");
      await new Promise((r) => setTimeout(r, 250));
    }
    await document.fonts.ready;
    await recolorCharts(container);
    await frame();
    await frame();
    const target = container.querySelector<HTMLElement>(`.${DASHBOARD_GRID_CLASS}`);
    if (!target) throw new Error("看板没有可导出的内容");
    inlineSvgVars(target);
    const height = target.scrollHeight;

    const pixelRatio = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 2, 16_000 / height));
    const blob = await toBlob(target, {
      pixelRatio,
      backgroundColor: getComputedStyle(container).backgroundColor,
      imagePlaceholder: BLANK,
    });
    if (!blob) throw new Error("图片生成失败");
    const tiles = job.tiles ? await captureTiles(target, blob, pixelRatio) : undefined;
    job.resolve({
      blob,
      failures: Number(ready.getAttribute("data-tiles-errored")) || 0,
      ...(tiles ? { tiles } : {}),
    });
  } catch (e) {
    job.reject(e instanceof Error ? e : new Error(String(e)));
  }
}



export async function recolorCharts(container: HTMLElement) {
  const map = exportColorMap(
    document.documentElement.classList.contains("dark") ? "dark" : "light",
  );
  if (!map) return;
  const { getInstanceByDom } = await import("echarts");
  for (const node of container.querySelectorAll<HTMLElement>("[_echarts_instance_]")) {
    const chart = getInstanceByDom(node);
    if (chart) chart.setOption({ ...recolor(chart.getOption(), map), animation: false });
  }
}




export function inlineSvgVars(root: Element) {
  for (const el of root.querySelectorAll("svg [fill], svg [stroke]"))
    for (const name of ["fill", "stroke"]) {
      const value = el.getAttribute(name);
      if (value?.includes("var(")) el.setAttribute(name, resolveCssVars(value, el));
    }
}






async function captureTiles(
  grid: HTMLElement,
  whole: Blob,
  pixelRatio: number,
): Promise<TileShot[]> {
  const origin = grid.getBoundingClientRect();
  const items = [...grid.querySelectorAll<HTMLElement>(".react-grid-item")]
    .map((node) => ({ node, box: node.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0 && box.height > 0)
    .sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left);
  const image = await createImageBitmap(whole);
  const out: TileShot[] = [];
  for (const { node, box } of items) {
    const x = (box.left - origin.left + grid.scrollLeft) * pixelRatio;
    const y = (box.top - origin.top + grid.scrollTop) * pixelRatio;
    const w = Math.min(box.width * pixelRatio, image.width - x);
    const h = Math.min(box.height * pixelRatio, image.height - y);
    if (w <= 0 || h <= 0) continue;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w);
    canvas.height = Math.round(h);
    canvas.getContext("2d")!.drawImage(image, x, y, w, h, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) continue;
    const title =
      node.querySelector<HTMLElement>('[class*="tileTitle"]')?.textContent?.trim() ?? "";
    out.push({ title, blob, width: box.width, height: box.height });
  }
  image.close();
  return out;
}
