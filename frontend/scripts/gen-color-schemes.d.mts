export function render(): { css: string; ts: string };
export function luminance(hex: string): number;
export function contrast(a: string, b: string): number;
export function tokens(
  scheme: { id: string; family: string; flags?: Record<string, boolean> } & Record<string, unknown>,
  mode: "light" | "dark",
): Record<string, string>;
export function weekTokens(palette: object): Record<string, string>;
