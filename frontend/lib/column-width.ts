











const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/;

export function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += WIDE.test(ch) ? 2 : 1;
  return width;
}

export interface FitOptions {

  min?: number;

  max?: number;

  sample?: number;
}

export function fitColumnWidth(
  header: string,
  values: unknown[],
  { min = 8, max = 40, sample = 50 }: FitOptions = {},
): number {

  let widest = displayWidth(header) + 5;
  for (const value of values.slice(0, sample)) {
    const text = value == null ? "" : String(value);
    const width = displayWidth(text);
    if (width > widest) widest = width;
    if (widest >= max) break;
  }
  return Math.min(max, Math.max(min, widest + 1));
}
