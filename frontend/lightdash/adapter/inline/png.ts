

import { exportColorMap, recolor } from "@/lib/comb-week";
import { resolveCssVars } from "../shims/vegaColors";

type EchartsInstance = {
  getDataURL: (options: Record<string, unknown>) => string;
  getOption: () => object;
  setOption: (option: object) => void;
};
type EchartsHandle = { getEchartsInstance?: () => EchartsInstance };


const exportMap = () =>
  exportColorMap(document.documentElement.classList.contains("dark") ? "dark" : "light");

export function backgroundOf(container: Element): string {
  const value = getComputedStyle(container).getPropertyValue("--mantine-color-body").trim();
  return (value && (exportMap()?.get(value.toLowerCase()) ?? value)) || "#ffffff";
}




function dataUrlOf(
  instance: EchartsInstance,
  container: Element,
  options: Record<string, unknown>,
): string {
  const map = exportMap();
  const original = instance.getOption();
  const resolved = resolveCssVars(original, container);
  try {
    instance.setOption({ ...(map ? recolor(resolved, map) : resolved), animation: false });
    return instance.getDataURL(options);
  } finally {
    instance.setOption(original);
  }
}

function canvasBlob(canvas: HTMLCanvasElement, background: string): Promise<Blob> {
  const flat = document.createElement("canvas");
  flat.width = canvas.width;
  flat.height = canvas.height;
  const context = flat.getContext("2d");
  if (!context) return Promise.reject(new Error("无法生成图片"));
  context.fillStyle = background;
  context.fillRect(0, 0, flat.width, flat.height);
  context.drawImage(canvas, 0, 0);
  return new Promise((resolve, reject) =>
    flat.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("无法生成图片"))), "image/png"),
  );
}


async function rasterize(blob: Blob, background: string, scale = 2): Promise<Blob> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("无法生成图片"));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round((image.naturalWidth || 800) * scale);
    canvas.height = Math.round((image.naturalHeight || 600) * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法生成图片");
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((png) => (png ? resolve(png) : reject(new Error("无法生成图片"))), "image/png"),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function chartToPng(
  container: HTMLElement,
  echarts: EchartsHandle | null | undefined,
): Promise<Blob> {
  const background = backgroundOf(container);
  const instance = echarts?.getEchartsInstance?.();
  if (instance) {
    const blob = await (
      await fetch(
        dataUrlOf(instance, container, { type: "png", pixelRatio: 2, backgroundColor: background }),
      )
    ).blob();
    return blob.type.includes("svg") ? rasterize(blob, background) : blob;
  }
  const canvas = container.querySelector("canvas");
  if (canvas) return canvasBlob(canvas, background);
  const blob = await domBlob(container, background);
  if (!blob) throw new Error("无法生成图片");
  return blob;
}



async function domBlob(container: HTMLElement, background: string): Promise<Blob | null> {
  const { toBlob } = await import("html-to-image");
  const options = { pixelRatio: 2, backgroundColor: background };
  if (!exportMap()) return toBlob(container, options);
  const host = document.createElement("div");
  host.setAttribute("data-comb-export", "");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-100000px;top:0;width:${container.offsetWidth}px;pointer-events:none`;
  const copy = container.cloneNode(true) as HTMLElement;
  host.append(copy);
  (container.parentElement ?? document.body).append(host);
  try {
    return await toBlob(copy, options);
  } finally {
    host.remove();
  }
}
