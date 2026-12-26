



import { DEFAULT_PALETTE } from "../api/handlers/context";

export function hostPalette(): string[] {
  if (typeof document === "undefined") return DEFAULT_PALETTE;
  const style = getComputedStyle(document.documentElement);
  const base = [1, 2, 3, 4, 5, 6, 7, 8]
    .map((i) => style.getPropertyValue(`--chart-${i}`).trim())
    .filter(Boolean);
  if (!base.length) return DEFAULT_PALETTE;
  return Array.from({ length: 10 }, (_, i) => base[i % base.length]!);
}
