

import type { ParsedAttachment } from "./parse";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_LONG_SIDE = 2048;
export const THUMB_SIDE = 160;
export const THUMB_MAX_CHARS = 50_000;
const KEEP_AS_IS = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function fitWithin(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export type ImagePlan = { action: "keep" } | { action: "reencode"; width: number; height: number };

export function planImage(i: {
  mediaType: string;
  size: number;
  width: number;
  height: number;
}): ImagePlan {
  if (
    KEEP_AS_IS.has(i.mediaType) &&
    i.size <= MAX_IMAGE_BYTES &&
    Math.max(i.width, i.height) <= MAX_LONG_SIDE
  ) {
    return { action: "keep" };
  }
  return { action: "reencode", ...fitWithin(i.width, i.height, MAX_LONG_SIDE) };
}

function draw(bitmap: ImageBitmap, width: number, height: number, background?: string) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  return canvas;
}

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => c.toBlob(resolve, type, quality));


async function encode(bitmap: ImageBitmap, width: number, height: number): Promise<Blob | null> {
  const png = await toBlob(draw(bitmap, width, height), "image/png");
  if (png && png.size <= MAX_IMAGE_BYTES) return png;
  const jpg = await toBlob(draw(bitmap, width, height, "#fff"), "image/jpeg", 0.9);
  return jpg && jpg.size <= MAX_IMAGE_BYTES ? jpg : null;
}


function thumbnailOf(bitmap: ImageBitmap): string {
  const { width, height } = fitWithin(bitmap.width, bitmap.height, THUMB_SIDE);
  const png = draw(bitmap, width, height).toDataURL("image/png");
  if (png.length <= THUMB_MAX_CHARS) return png;
  return draw(bitmap, width, height, "#fff").toDataURL("image/jpeg", 0.7);
}





export async function parseImage(file: File, mediaType: string): Promise<ParsedAttachment> {
  const binary: ParsedAttachment = { kind: "binary", mediaType, images: [] };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return binary;
  }
  try {
    const plan = planImage({
      mediaType,
      size: file.size,
      width: bitmap.width,
      height: bitmap.height,
    });
    const thumbnail = thumbnailOf(bitmap);
    if (plan.action === "keep") return { kind: "image", mediaType, thumbnail, images: [] };
    const normalized = await encode(bitmap, plan.width, plan.height);
    if (!normalized) return binary;
    return { kind: "image", mediaType: normalized.type, thumbnail, normalized, images: [] };
  } catch {
    return binary;
  } finally {
    bitmap.close();
  }
}
