import { describe, expect, it } from "vitest";
import { fitWithin, MAX_IMAGE_BYTES, planImage } from "./image";

describe("fitWithin", () => {
  it("长边缩到上限，保持比例，不放大", () => {
    expect(fitWithin(4096, 2048, 2048)).toEqual({ width: 2048, height: 1024 });
    expect(fitWithin(1000, 3000, 2048)).toEqual({ width: 683, height: 2048 });
    expect(fitWithin(100, 50, 2048)).toEqual({ width: 100, height: 50 });
    expect(fitWithin(5000, 1, 2048)).toEqual({ width: 2048, height: 1 });
  });
});

describe("planImage", () => {
  const ok = { mediaType: "image/png", size: 1000, width: 800, height: 600 };

  it("png / jpeg / gif / webp 不超限原样保留", () => {
    for (const t of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
      expect(planImage({ ...ok, mediaType: t })).toEqual({ action: "keep" });
    }
  });

  it("长边正好 2048、正好 5MB 也保留", () => {
    expect(planImage({ ...ok, width: 2048, height: 10, size: MAX_IMAGE_BYTES })).toEqual({
      action: "keep",
    });
  });

  it("长边超 2048 → 重编码并缩小", () => {
    expect(planImage({ ...ok, width: 4000, height: 2000 })).toEqual({
      action: "reencode",
      width: 2048,
      height: 1024,
    });
  });

  it("超 5MB 但尺寸不大 → 重编码、尺寸不变", () => {
    expect(planImage({ ...ok, size: MAX_IMAGE_BYTES + 1 })).toEqual({
      action: "reencode",
      width: 800,
      height: 600,
    });
  });

  it("bmp / tiff / avif 等其他图片一律重编码", () => {
    for (const t of ["image/bmp", "image/tiff", "image/avif"]) {
      expect(planImage({ ...ok, mediaType: t })).toEqual({
        action: "reencode",
        width: 800,
        height: 600,
      });
    }
  });
});
