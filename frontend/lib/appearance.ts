import { COLOR_SCHEMES, type ColorSchemeId } from "@/lib/color-schemes.gen";
import { DEFAULT_SCHEME } from "@/lib/default-scheme";

export type ThemeId = "minimal" | "apple" | "classic";
export type ColorMode = "light" | "dark" | "system";




export type ThemePreset = "default" | "azure" | "jade" | "amber" | "plum" | "crimson";
export type ThemeRadius = "default" | "none" | "sm" | "md" | "lg" | "xl";
export type ThemeScale = "default" | "sm" | "lg" | "xl";
export type ThemeFont = "default" | "serif";
export type ContentLayout = "full" | "centered";



export type ThemeScheme = "default" | "week" | ColorSchemeId;

export { DEFAULT_SCHEME };

const EMBED_SCHEME = DEFAULT_SCHEME === "week" ? "week-1" : null;

export const THEME_KEY = "shuzi.design-theme";
export const MODE_KEY = "shuzi.color-mode";
export const PRESET_KEY = "shuzi.appearance-preset";
export const RADIUS_KEY = "shuzi.appearance-radius";
export const SCALE_KEY = "shuzi.appearance-scale";
export const FONT_KEY = "shuzi.appearance-font";
export const LAYOUT_KEY = "shuzi.appearance-layout";
export const SCHEME_KEY = "shuzi.appearance-scheme";



export const THEME_PRESETS: ReadonlyArray<{
  value: ThemePreset;
  name: string;
  swatches: readonly [string, string];
}> = [
  { value: "default", name: "默认", swatches: ["#473982", "#f5c0c0"] },
  { value: "azure", name: "碧海", swatches: ["#1f5bb8", "#8abbff"] },
  { value: "jade", name: "翡翠", swatches: ["#17775f", "#43d59d"] },
  { value: "amber", name: "琥珀", swatches: ["#965800", "#f0b54a"] },
  { value: "plum", name: "紫棠", swatches: ["#5b3fd0", "#b9a8ff"] },
  { value: "crimson", name: "绛红", swatches: ["#b3262f", "#f5a0a8"] },
];

export const THEME_RADII: ReadonlyArray<{ value: ThemeRadius; name: string }> = [
  { value: "default", name: "跟随风格" },
  { value: "none", name: "直角" },
  { value: "sm", name: "小" },
  { value: "md", name: "中" },
  { value: "lg", name: "大" },
  { value: "xl", name: "超大" },
];

export const THEME_SCALES: ReadonlyArray<{ value: ThemeScale; name: string }> = [
  { value: "sm", name: "紧凑" },
  { value: "default", name: "默认" },
  { value: "lg", name: "宽松" },
  { value: "xl", name: "超宽松" },
];

export const THEME_FONTS: ReadonlyArray<{ value: ThemeFont; name: string }> = [
  { value: "default", name: "无衬线" },
  { value: "serif", name: "衬线" },
];

export const CONTENT_LAYOUTS: ReadonlyArray<{ value: ContentLayout; name: string }> = [
  { value: "full", name: "通栏" },
  { value: "centered", name: "居中" },
];

const PRESET_VALUES = THEME_PRESETS.map((p) => p.value);
const RADIUS_VALUES = THEME_RADII.map((r) => r.value);
const SCALE_VALUES = THEME_SCALES.map((s) => s.value);
const FONT_VALUES = THEME_FONTS.map((f) => f.value);
const LAYOUT_VALUES = CONTENT_LAYOUTS.map((l) => l.value);
const SCHEME_VALUES: readonly ThemeScheme[] = [
  "default",
  "week",
  ...COLOR_SCHEMES.map((c) => c.id),
];

const includes = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);




export const parseTheme = (value: unknown): ThemeId =>
  value === "classic" || value === "apple" ? value : "minimal";

export const parseMode = (value: unknown): ColorMode =>
  value === "dark" || value === "light" ? value : "system";
export const parsePreset = (value: unknown): ThemePreset =>
  includes(PRESET_VALUES, value) ? value : "default";
export const parseRadius = (value: unknown): ThemeRadius =>
  includes(RADIUS_VALUES, value) ? value : "default";
export const parseScale = (value: unknown): ThemeScale =>
  includes(SCALE_VALUES, value) ? value : "default";
export const parseFont = (value: unknown): ThemeFont =>
  includes(FONT_VALUES, value) ? value : "default";
export const parseLayout = (value: unknown): ContentLayout =>
  value === "centered" ? "centered" : "full";
export const parseScheme = (value: unknown): ThemeScheme =>
  includes(SCHEME_VALUES, value) ? value : "default";






export const appearanceScript = `(()=>{
const root=document.documentElement;
const read=(key,allowed,fallback)=>{try{const v=localStorage.getItem(key);return v&&allowed.indexOf(v)>-1?v:fallback}catch{return fallback}};
const theme=read('${THEME_KEY}',['minimal','hex','apple','classic'],'minimal');
root.dataset.theme=theme==='hex'?'minimal':theme;
if(theme==='hex'){try{localStorage.setItem('${THEME_KEY}','minimal')}catch{}}
root.dataset.preset=read('${PRESET_KEY}',${JSON.stringify(PRESET_VALUES)},'default');
root.dataset.radius=read('${RADIUS_KEY}',${JSON.stringify(RADIUS_VALUES)},'default');
root.dataset.scale=read('${SCALE_KEY}',${JSON.stringify(SCALE_VALUES)},'default');
root.dataset.font=read('${FONT_KEY}',${JSON.stringify(FONT_VALUES)},'default');
root.dataset.layout=read('${LAYOUT_KEY}',${JSON.stringify(LAYOUT_VALUES)},'full');
const has=(key)=>{try{return localStorage.getItem(key)!=null}catch{return false}};
let scheme='${DEFAULT_SCHEME}';
if(has('${SCHEME_KEY}')||has('${THEME_KEY}')||has('${PRESET_KEY}')){scheme=read('${SCHEME_KEY}',${JSON.stringify(SCHEME_VALUES)},'default');if(!has('${SCHEME_KEY}')){try{localStorage.setItem('${SCHEME_KEY}','default')}catch{}}}
if(${JSON.stringify(EMBED_SCHEME)}&&typeof location!=='undefined'&&['/embed','/embed/','/embed.html','/embed/index.html'].indexOf(location.pathname)>-1)scheme=${JSON.stringify(EMBED_SCHEME)};
root.dataset.scheme=scheme;
root.dataset.combDay=String((new Date().getDay()+6)%7+1);
try{const m=localStorage.getItem('${MODE_KEY}');if(m&&!['light','dark','system'].includes(m))localStorage.removeItem('${MODE_KEY}')}catch{}
})()`;
