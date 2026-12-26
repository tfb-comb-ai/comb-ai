






import type { CSSProperties } from "react";

export type FontSize = "small" | "medium" | "large";

export const FONT_SIZES: FontSize[] = ["small", "medium", "large"];
const KEY = "assistant.fontsize.v1";

const SCALE: Record<FontSize, number> = { small: 0.857, medium: 0.929, large: 1 };

const BASE: [string, number, number][] = [
  ["--text-xs", 0.75, 1],
  ["--text-sm", 0.875, 1.25],
  ["--text-base", 1, 1.5],
];

type Store = Pick<Storage, "getItem" | "setItem">;

const browserStore = (): Store | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

export function readFontSize(store: Store | null = browserStore()): FontSize {
  try {
    const value = store?.getItem(KEY);
    return value === "small" || value === "medium" || value === "large" ? value : "medium";
  } catch {
    return "medium";
  }
}

export function saveFontSize(size: FontSize, store: Store | null = browserStore()): void {
  try {
    store?.setItem(KEY, size);
  } catch {

  }
}

const rem = (value: number) => `${Math.round(value * 1000) / 1000}rem`;


export function fontVars(size: FontSize): CSSProperties & Record<string, string> {
  const scale = SCALE[size];
  const out: Record<string, string> = {};
  for (const [name, font, line] of BASE) {
    out[name] = rem(font * scale);
    out[`${name}--line-height`] = rem(line * scale);
  }
  return out;
}
