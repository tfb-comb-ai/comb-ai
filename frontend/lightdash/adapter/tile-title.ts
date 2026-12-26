import type { CSSProperties } from "react";











export const TITLE_TOKEN = "{title}";
export const FONT_SIZE = { min: 10, max: 64, default: 14 } as const;

export const FONT_KEYS = ["sans", "serif", "mono"] as const;
export type FontKey = (typeof FONT_KEYS)[number];
export const FONT_STACKS: Record<FontKey, string> = {
  sans: 'system-ui, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
  serif: '"Songti SC", "SimSun", "Noto Serif CJK SC", Georgia, serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, "Courier New", monospace',
};


export const WEIGHTS = [400, 600, 700] as const;
export type Weight = (typeof WEIGHTS)[number];
export const DEFAULT_WEIGHT: Weight = 600;

export const ALIGNS = ["left", "center", "right"] as const;
export type Align = (typeof ALIGNS)[number];


export type TitleStyle = {
  fontSize?: number;
  fontFamily?: FontKey;
  fontWeight?: Weight;
  italic?: true;
  underline?: true;
  color?: string;
  align?: "center" | "right";
};

const LEGACY_SIZES: Record<string, number> = { sm: 14, lg: 20, xl: 24 };
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export const isHexColor = (value: string): boolean => COLOR.test(value);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);


export function sanitizeTitleStyle(raw: unknown): TitleStyle {
  if (!isObject(raw)) return {};
  const style: TitleStyle = {};
  const size = raw.fontSize;
  if (typeof size === "number" && Number.isFinite(size)) {
    const clamped = Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, Math.round(size)));
    if (clamped !== FONT_SIZE.default) style.fontSize = clamped;
  }
  if ((FONT_KEYS as readonly unknown[]).includes(raw.fontFamily))
    style.fontFamily = raw.fontFamily as FontKey;
  if ((WEIGHTS as readonly unknown[]).includes(raw.fontWeight) && raw.fontWeight !== DEFAULT_WEIGHT)
    style.fontWeight = raw.fontWeight as Weight;
  if (raw.italic === true) style.italic = true;
  if (raw.underline === true) style.underline = true;
  if (typeof raw.color === "string" && isHexColor(raw.color)) style.color = raw.color.toLowerCase();
  if (raw.align === "center" || raw.align === "right") style.align = raw.align;
  return style;
}


export function readTitleStyle(properties: unknown): TitleStyle {
  if (!isObject(properties)) return {};
  const style = sanitizeTitleStyle(properties.titleStyle);
  const legacy =
    typeof properties.titleSize === "string" ? LEGACY_SIZES[properties.titleSize] : undefined;
  const rawSize = isObject(properties.titleStyle) ? properties.titleStyle.fontSize : undefined;
  const hasExplicitSize = typeof rawSize === "number" && Number.isFinite(rawSize);
  if (!hasExplicitSize && legacy !== undefined) style.fontSize = legacy;
  return style;
}


export function storedTitleStyle(style: unknown): TitleStyle | undefined {
  const clean = sanitizeTitleStyle(style);
  return Object.keys(clean).length ? clean : undefined;
}


export function titleStyleCss(style: TitleStyle): CSSProperties {
  const css: CSSProperties = {};
  if (style.fontSize !== undefined) css.fontSize = `${style.fontSize}px`;
  if (style.fontFamily) css.fontFamily = FONT_STACKS[style.fontFamily];
  if (style.fontWeight) css.fontWeight = style.fontWeight;
  if (style.italic) css.fontStyle = "italic";
  if (style.underline) css.textDecoration = "underline";
  if (style.color) css.color = style.color;
  if (style.align) css.textAlign = style.align;
  return css;
}


export const headerFontSize = (style: TitleStyle): string =>
  `${style.fontSize ?? FONT_SIZE.default}px`;


export const resolveTitle = (title: string, original: string | undefined): string =>
  original === undefined ? title : title.split(TITLE_TOKEN).join(original);
