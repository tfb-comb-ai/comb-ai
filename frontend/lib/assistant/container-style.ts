







import { parseStyle } from "./page-source";

export type BoxFieldName =
  | "display"
  | "col"
  | "width-px"
  | "padding"
  | "margin"
  | "position"
  | "background"
  | "radius"
  | "border-width"
  | "border-color"
  | "shadow"
  | "opacity"
  | "height-px"
  | "font-size"
  | "font-weight"
  | "color"
  | "line-height"
  | "text-align";

export type BoxField =
  | {
      name: BoxFieldName;
      type: "number";
      min: number;
      max: number;
      step: number;
      unit?: string;

      units?: string[];
    }
  | { name: BoxFieldName; type: "enum"; options: string[] }
  | { name: BoxFieldName; type: "color" };


export const BOX_FIELDS: BoxField[] = [
  { name: "display", type: "enum", options: ["block", "flex", "grid", "inline-block", "none"] },
  { name: "col", type: "number", min: 1, max: 12, step: 1 },
  {
    name: "width-px",
    type: "number",
    min: 120,
    max: 2400,
    step: 1,
    unit: "px",
    units: ["px", "%"],
  },
  { name: "padding", type: "number", min: 0, max: 96, step: 1, unit: "px" },
  { name: "margin", type: "number", min: 0, max: 96, step: 1, unit: "px" },
  { name: "position", type: "enum", options: ["static", "relative", "sticky"] },
  { name: "background", type: "color" },
  { name: "radius", type: "number", min: 0, max: 48, step: 1, unit: "px" },
  { name: "border-width", type: "number", min: 0, max: 8, step: 1, unit: "px" },
  { name: "border-color", type: "color" },
  { name: "shadow", type: "enum", options: ["none", "sm", "md", "lg"] },
  { name: "opacity", type: "number", min: 0, max: 1, step: 0.05 },
  { name: "height-px", type: "number", min: 24, max: 2400, step: 1, unit: "px" },

  {
    name: "font-size",
    type: "number",
    min: 8,
    max: 96,
    step: 1,
    unit: "px",
    units: ["px", "rem", "em"],
  },
  { name: "font-weight", type: "enum", options: ["300", "400", "500", "600", "700", "800"] },
  { name: "color", type: "color" },
  { name: "line-height", type: "number", min: 1, max: 3, step: 0.05 },
  { name: "text-align", type: "enum", options: ["left", "center", "right", "justify"] },
];

export type BoxValues = Partial<Record<BoxFieldName, string>>;


export const COLOR = /^(?:#[0-9a-fA-F]{6}|var\(--sz-[a-z0-9-]+\))$/;


export function clampBox(
  name: BoxFieldName,
  raw: string,
): { value: string | null; clamped: boolean } {
  const field = BOX_FIELDS.find((item) => item.name === name)!;
  const text = raw.trim();
  if (text === "") return { value: "", clamped: false };
  if (field.type === "color")
    return COLOR.test(text) ? { value: text, clamped: false } : { value: null, clamped: true };
  if (field.type === "enum")
    return field.options.includes(text)
      ? { value: text, clamped: false }
      : { value: null, clamped: true };
  const { number: raw2, unit } = splitUnit(text);
  const number = Number(raw2);
  if (!Number.isFinite(number) || raw2 === "") return { value: null, clamped: true };
  const units = field.units ?? (field.unit ? [field.unit] : [""]);
  if (unit !== "" && !units.includes(unit)) return { value: null, clamped: true };

  const own = unit && unit !== units[0] ? UNIT_BOUNDS[unit] : undefined;
  const [min, max, step] = own ?? [field.min, field.max, field.step];
  let value = Math.min(max, Math.max(min, number));
  value = min + Math.round((value - min) / step) * step;
  value = Number(value.toFixed(6));
  const suffix = unit && unit !== units[0] ? unit : "";
  return { value: `${value}${suffix}`, clamped: value !== number };
}


export const UNIT_BOUNDS: Record<string, [number, number, number]> = {
  "%": [1, 100, 1],
  rem: [0.25, 8, 0.05],
  em: [0.25, 8, 0.05],
};


export function splitUnit(text: string): { number: string; unit: string } {
  const match = /^(-?\d*(?:\.\d+)?)\s*([a-z%]*)$/i.exec(text.trim());
  if (!match) return { number: "", unit: "" };
  return {
    number: match[1]!,
    unit: match[2]!.toLowerCase() === "px" ? "" : match[2]!.toLowerCase(),
  };
}


const len = (value: string) => (/^-?\d+(?:\.\d+)?$/.test(value) ? `${value}px` : value);


const COLOR_TOKEN =
  "(?:\\[(?:#|var\\(|rgb|hsl|oklch)[^\\]]*\\]|\\(--[^)]*\\)|white|black|transparent|current|inherit|[a-z]+-\\d{2,3})(?:\\/\\d{1,3})?";
const GROUPS: Record<Exclude<BoxFieldName, "col">, RegExp> = {
  display: /^(?:block|flex|grid|inline-block|inline-flex|inline|hidden|contents)$/,
  "width-px": /^w-\S+$/,
  padding: /^p[xytrblse]?-\S+$/,
  margin: /^-?m[xytrblse]?-\S+$/,
  position: /^(?:static|relative|sticky|absolute|fixed)$/,
  background: new RegExp(`^bg-${COLOR_TOKEN}$`),
  radius: /^rounded(?:-(?:none|xs|sm|md|lg|xl|2xl|3xl|4xl|full|\[[^\]]+\]))?$/,
  "border-width": /^border(?:-\d+|-\[\d+px\])?$/,
  "border-color": new RegExp(`^border-${COLOR_TOKEN}$`),
  shadow: /^shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|none))?$/,
  opacity: /^opacity-\d+$/,
  "height-px": /^h-\S+$/,
  "font-size": /^text-(?:xs|sm|base|lg|xl|[2-9]xl|\[\d+(?:\.\d+)?(?:px|rem|em)\])$/,
  "font-weight": /^font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/,
  color: new RegExp(`^text-${COLOR_TOKEN}$`),
  "line-height": /^leading-(?:none|tight|snug|normal|relaxed|loose|\[\d+(?:\.\d+)?\])$/,
  "text-align": /^text-(?:left|center|right|justify)$/,
};

const FONT_SIZE: Record<string, number> = {
  xs: 12,
  sm: 14,
  base: 16,
  lg: 18,
  xl: 20,
  "2xl": 24,
  "3xl": 30,
  "4xl": 36,
  "5xl": 48,
  "6xl": 60,
  "7xl": 72,
  "8xl": 96,
  "9xl": 128,
};
const FONT_WEIGHT: Record<string, string> = {
  thin: "100",
  extralight: "200",
  light: "300",
  normal: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
  extrabold: "800",
  black: "900",
};
const LEADING: Record<string, number> = {
  none: 1,
  tight: 1.25,
  snug: 1.375,
  normal: 1.5,
  relaxed: 1.625,
  loose: 2,
};
const COL = /^sz-col-(\d{1,2})$/;
const RADIUS: Record<string, number> = {
  "rounded-none": 0,
  "rounded-xs": 2,
  "rounded-sm": 4,
  rounded: 4,
  "rounded-md": 6,
  "rounded-lg": 8,
  "rounded-xl": 12,
  "rounded-2xl": 16,
  "rounded-3xl": 24,
  "rounded-4xl": 32,
};

const UTILITY = [
  ...Object.values(GROUPS),
  /^(?:text|font|gap|space-[xy]|items|justify|h|min-h|max-w|leading|tracking)-\S+$/,
];


export function tailwindMode(page: string, className: string): boolean {
  if (!/\/page-libs\/tailwind@|cdn\.tailwindcss\.com|@tailwindcss\/browser/.test(page))
    return false;
  return className.split(/\s+/).some((name) => UTILITY.some((pattern) => pattern.test(name)));
}

const spacing = (prefix: string, px: number) => {
  const steps = px / 4;
  return Number.isInteger(steps * 2) ? `${prefix}-${steps}` : `${prefix}-[${px}px]`;
};
const colorClass = (prefix: string, value: string) => `${prefix}-[${value}]`;

function twClass(name: Exclude<BoxFieldName, "col">, value: string): string {
  const number = Number(value);
  switch (name) {
    case "display":
      return value === "none" ? "hidden" : value;
    case "position":
      return value;
    case "width-px":
      return `w-[${len(value)}]`;
    case "padding":
      return spacing("p", number);
    case "margin":
      return spacing("m", number);
    case "background":
      return colorClass("bg", value);
    case "border-color":
      return colorClass("border", value);
    case "radius": {
      const named = Object.entries(RADIUS).find(([key, px]) => px === number && key !== "rounded");
      return named ? named[0] : `rounded-[${number}px]`;
    }
    case "border-width":
      return number === 1 ? "border" : `border-${number}`;
    case "shadow":
      return value === "none" ? "shadow-none" : `shadow-${value}`;
    case "opacity":
      return `opacity-${Math.round(number * 100)}`;
    case "height-px":
      return `h-[${number}px]`;
    case "font-size":
      return `text-[${len(value)}]`;
    case "font-weight":
      return `font-${Object.entries(FONT_WEIGHT).find(([, w]) => w === value)?.[0] ?? "normal"}`;
    case "color":
      return colorClass("text", value);
    case "line-height": {
      const named = Object.entries(LEADING).find(([, n]) => n === number);
      return named ? `leading-${named[0]}` : `leading-[${number}]`;
    }
    case "text-align":
      return `text-${value}`;
  }
}

const SHADOWS: Record<string, string> = {
  none: "none",
  sm: "0 1px 2px rgba(16, 24, 40, 0.06)",
  md: "0 4px 12px rgba(16, 24, 40, 0.1)",
  lg: "0 12px 32px rgba(16, 24, 40, 0.14)",
};
const px = (value: string) => (value === "" ? null : len(value));

function inlineStyle(
  name: Exclude<BoxFieldName, "col">,
  value: string,
): Record<string, string | null> {
  const empty = value === "";
  switch (name) {
    case "display":
    case "position":
    case "opacity":
      return { [name]: empty ? null : value };
    case "width-px":
      return { width: px(value) };
    case "padding":
    case "margin":
      return { [name]: px(value) };
    case "background":
      return { "background-color": empty ? null : value };
    case "radius":
      return { "border-radius": px(value) };
    case "border-width":
      return empty
        ? { "border-width": null, "border-style": null }
        : { "border-width": `${value}px`, "border-style": "solid" };
    case "border-color":
      return { "border-color": empty ? null : value };
    case "shadow":
      return { "box-shadow": empty ? null : SHADOWS[value]! };
    case "height-px":
      return { height: px(value) };
    case "font-size":
      return { "font-size": px(value) };
    case "font-weight":
    case "color":
    case "line-height":
    case "text-align":
      return { [name]: empty ? null : value };
  }
}

const withClasses = (names: string[]) => names.filter(Boolean).join(" ");




export function boxChange(
  attrs: { class?: string; style?: string },
  name: BoxFieldName,
  value: string,
  tailwind: boolean,
): { attrs?: Record<string, string | null>; style?: Record<string, string | null> } {
  const classes = (attrs.class ?? "").split(/\s+/).filter(Boolean);
  if (name === "col") {
    const kept = classes.filter((item) => !COL.test(item));
    return { attrs: { class: withClasses([...kept, value ? `sz-col-${value}` : ""]) } };
  }
  if (!tailwind) return { style: inlineStyle(name, value) };
  const kept = classes.filter((item) => !GROUPS[name].test(item));
  return { attrs: { class: withClasses([...kept, value ? twClass(name, value) : ""]) } };
}

function fromClass(name: Exclude<BoxFieldName, "col">, item: string): string | null {
  const arbitrary = /\[(.+)\]$/.exec(item)?.[1];
  switch (name) {
    case "display":
      return item === "hidden" ? "none" : item;
    case "position":
      return item;
    case "padding":
    case "margin": {
      if (!/^-?[pm]-/.test(item)) return null;
      if (arbitrary) return arbitrary.replace(/px$/, "");
      const steps = Number(item.split("-").pop());
      return Number.isFinite(steps) ? String(steps * 4) : null;
    }
    case "width-px":
      return arbitrary?.endsWith("px")
        ? arbitrary.slice(0, -2)
        : arbitrary?.endsWith("%")
          ? arbitrary
          : null;
    case "background":
    case "border-color":
      return arbitrary ?? item.replace(/^(?:bg|border)-/, "");
    case "radius":
      return item in RADIUS ? String(RADIUS[item]) : (arbitrary?.replace(/px$/, "") ?? null);
    case "border-width":
      return item === "border" ? "1" : (arbitrary?.replace(/px$/, "") ?? item.split("-").pop()!);
    case "shadow":
      return item === "shadow" ? "sm" : item.replace(/^shadow-/, "");
    case "opacity":
      return String(Number(item.split("-").pop()) / 100);
    case "height-px":
      return arbitrary?.endsWith("px") ? arbitrary.slice(0, -2) : null;
    case "font-size": {
      if (arbitrary) return /^\d/.test(arbitrary) ? arbitrary.replace(/px$/, "") : null;
      const size = FONT_SIZE[item.slice(5)];
      return size ? String(size) : null;
    }
    case "font-weight":
      return FONT_WEIGHT[item.slice(5)] ?? null;
    case "color":
      return arbitrary ?? item.replace(/^text-/, "");
    case "line-height":
      return arbitrary ?? String(LEADING[item.slice(8)] ?? "");
    case "text-align":
      return item.slice(5);
  }
}

const STYLE_OF: Partial<Record<BoxFieldName, string>> = {
  display: "display",
  position: "position",
  opacity: "opacity",
  "width-px": "width",
  padding: "padding",
  margin: "margin",
  background: "background-color",
  radius: "border-radius",
  "border-width": "border-width",
  "border-color": "border-color",
  "height-px": "height",
  "font-size": "font-size",
  "font-weight": "font-weight",
  color: "color",
  "line-height": "line-height",
  "text-align": "text-align",
};


export function readBox(attrs: { class?: string; style?: string }): BoxValues {
  const out: BoxValues = {};
  const classes = (attrs.class ?? "").split(/\s+/).filter(Boolean);
  for (const item of classes) {
    const col = COL.exec(item);
    if (col) out.col = col[1];
    for (const [name, pattern] of Object.entries(GROUPS) as [
      Exclude<BoxFieldName, "col">,
      RegExp,
    ][])
      if (pattern.test(item)) {
        const value = fromClass(name, item);
        if (value !== null) out[name] = value;
      }
  }
  for (const [prop, value] of parseStyle(attrs.style ?? "")) {
    const name = (Object.keys(STYLE_OF) as BoxFieldName[]).find((key) => STYLE_OF[key] === prop);
    if (!name) continue;
    out[name] = /^-?\d+(\.\d+)?px$/.test(value) ? value.slice(0, -2) : value;
  }
  return out;
}




export function cssColor(value: string): string {
  const text = value.trim();
  const match =
    /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d*(?:\.\d+)?%?))?\s*\)$/.exec(
      text,
    );
  if (!match) return text;
  const alpha =
    match[4] === undefined || match[4] === ""
      ? 1
      : parseFloat(match[4]) / (match[4].endsWith("%") ? 100 : 1);
  if (alpha === 0) return "transparent";
  if (alpha < 1) return text;
  const hex = (n: string) =>
    Math.max(0, Math.min(255, Math.round(Number(n))))
      .toString(16)
      .padStart(2, "0");
  return `#${hex(match[1]!)}${hex(match[2]!)}${hex(match[3]!)}`;
}


const pxNumber = (value: string, round = false): string | null => {
  const match = /^(-?\d+(?:\.\d+)?)px$/.exec(value.trim());
  if (!match) return null;
  const number = Number(match[1]);
  return String(round ? Math.round(number) : Number(number.toFixed(2)));
};


function sides(value: string): string | null {
  const parts = value
    .trim()
    .split(/\s+/)
    .map((part) => pxNumber(part));
  if (!parts.length || parts.some((part) => part === null)) return null;
  const unique = [...new Set(parts)];
  return unique.length === 1 ? unique[0]! : parts.join(" / ");
}


function shadowOf(value: string): string {
  const text = value.trim();
  if (!text || text === "none") return "none";
  const lengths = text.replace(/rgba?\([^)]*\)/g, "").match(/-?\d+(?:\.\d+)?px/g) ?? [];
  const blur = lengths.length >= 3 ? parseFloat(lengths[2]!) : NaN;
  return ({ 2: "sm", 12: "md", 32: "lg" } as Record<number, string>)[blur] ?? text;
}





export function computedBox(computed: Record<string, string> | undefined): BoxValues {
  if (!computed) return {};
  const out: BoxValues = {};
  const get = (name: string) => computed[name]?.trim() ?? "";
  const set = (name: BoxFieldName, value: string | null | undefined) => {
    if (value !== null && value !== undefined && value !== "") out[name] = value;
  };
  set("display", get("display"));
  set("position", get("position"));
  set("width-px", pxNumber(get("width"), true));
  set("height-px", pxNumber(get("height"), true));
  set("padding", sides(get("padding")));
  set("margin", sides(get("margin")));
  if (get("background-color")) set("background", cssColor(get("background-color")));
  set("radius", sides(get("border-radius")));
  const borderStyle = get("border-top-style");
  if (borderStyle === "none" || borderStyle === "hidden") set("border-width", "0");
  else {
    set("border-width", pxNumber(get("border-top-width")));
    if (get("border-top-color")) set("border-color", cssColor(get("border-top-color")));
  }
  if (get("box-shadow")) set("shadow", shadowOf(get("box-shadow")));
  set("opacity", get("opacity"));
  const fontSize = pxNumber(get("font-size"));
  set("font-size", fontSize);
  set("font-weight", get("font-weight"));
  if (get("color")) set("color", cssColor(get("color")));
  const lineHeight = pxNumber(get("line-height"));
  if (lineHeight !== null && fontSize !== null && Number(fontSize) > 0)
    set("line-height", String(Number((Number(lineHeight) / Number(fontSize)).toFixed(2))));
  else if (/^\d+(?:\.\d+)?$/.test(get("line-height"))) set("line-height", get("line-height"));
  else if (get("line-height") === "normal") set("line-height", "1.2");
  const align = get("text-align");
  set(
    "text-align",
    (
      {
        start: "left",
        end: "right",
        "-webkit-center": "center",
        "-webkit-left": "left",
        "-webkit-right": "right",
      } as Record<string, string>
    )[align] ?? align,
  );
  return out;
}



export type BoxGroup = "type" | "layout" | "spacing" | "size" | "background" | "border" | "effects";


export const BOX_GROUPS: { group: BoxGroup; fields: BoxFieldName[] }[] = [
  { group: "type", fields: ["font-size", "font-weight", "line-height", "color", "text-align"] },
  { group: "layout", fields: ["display", "position", "col"] },
  { group: "spacing", fields: ["padding", "margin"] },
  { group: "size", fields: ["width-px", "height-px"] },
  { group: "background", fields: ["background"] },
  { group: "border", fields: ["border-width", "border-color", "radius"] },
  { group: "effects", fields: ["shadow", "opacity"] },
];


export const INHERITED_FIELDS: BoxFieldName[] = [
  "font-size",
  "font-weight",
  "line-height",
  "color",
  "text-align",
];

export const FIELD_PROP: Partial<Record<BoxFieldName, string>> = {
  "font-size": "font-size",
  "font-weight": "font-weight",
  "line-height": "line-height",
  color: "color",
  "text-align": "text-align",
};


export type FieldOrigin = "set" | "inherited" | "computed" | "none";


export type LockReason = "script" | "component" | "shadow" | "readonly";

export type FieldView = {

  value: string;
  origin: FieldOrigin;

  locked?: LockReason;
};





export function fieldView(
  name: BoxFieldName,
  written: BoxValues,
  computed: BoxValues,
  inherited: readonly string[],
  lock?: LockReason,
): FieldView {
  const set = written[name];
  const base: FieldView =
    set !== undefined && set !== ""
      ? { value: set, origin: "set" }
      : computed[name] !== undefined
        ? {
            value: computed[name]!,
            origin:
              INHERITED_FIELDS.includes(name) && inherited.includes(FIELD_PROP[name]!)
                ? "inherited"
                : "computed",
          }
        : { value: "", origin: "none" };
  return lock ? { ...base, locked: lock } : base;
}
