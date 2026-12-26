











import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(root, "lib/color-schemes.src.json");

const WEEK_SRC = join(root, "lib/comb-week.json");
const CSS_OUT = join(root, "app/color-schemes.css");
const TS_OUT = join(root, "lib/color-schemes.gen.ts");


const lin = (hex) =>
  [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
export const luminance = (hex) => {
  const [r, g, b] = lin(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const bestOn = (bg, candidates) =>
  candidates.reduce((best, c) => (contrast(bg, c) > contrast(bg, best) ? c : best));
const mix = (a, b, pct) => {
  const [x, y] = [a, b].map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
  const m = x.map((v, i) => Math.round(v * (pct / 100) + y[i] * (1 - pct / 100)));
  return `#${m.map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
};




export function tokens(s, mode) {
  const t = s[mode];
  const dark = mode === "dark";
  const v = {};
  const set = (k, val) => (v[k] = val);
  const fam = s.family;

  const bg = t.bg;
  const primary = t.primary;
  const sbBase = fam === "vivid" ? t.sb1 : t.sb;
  const sbfg = fam === "simple" ? t.fg : t.sbfg;
  const sbmfg = fam === "simple" ? t.mfg : t.sbmfg;
  const pfg = fam === "vivid" ? bestOn(primary, ["#FFFFFF", t.gfg, t.fg, t.bg]) : t.pfg;
  const mark = fam === "simple" ? primary : t.mark;
  const bad = t.bad;

  set("--background", bg);
  set("--foreground", t.fg);
  set("--card", t.card);
  set("--card-foreground", "var(--foreground)");
  set("--popover", t.card);
  set("--popover-foreground", "var(--foreground)");
  set("--primary", primary);
  set("--primary-foreground", pfg);
  set("--secondary", t.muted);
  set("--secondary-foreground", t.fg);
  set("--muted", t.muted);
  set("--muted-foreground", t.mfg);
  set("--accent", t.accent);
  set("--accent-foreground", t.afg);
  set("--border", t.border);
  set("--input", "color-mix(in srgb, var(--border) 55%, var(--foreground))");
  set("--ring", fam === "vivid" ? t.g1 : primary);
  set("--destructive", bad);

  set("--warning", t.warn);
  set("--warning-foreground", dark ? mix(t.warn, "#FFFFFF", 35) : mix(t.warn, "#000000", 45));
  set("--success", t.ok);
  set("--success-foreground", dark ? mix(t.ok, "#FFFFFF", 35) : mix(t.ok, "#000000", 45));


  set("--sidebar", sbBase);
  set("--sidebar-foreground", sbfg);
  if (fam === "flat") {
    set("--sidebar-accent", t.sbact);
    set("--sidebar-accent-foreground", t.sbactfg);
  } else if (fam === "simple") {
    set("--sidebar-accent", t.sbaccent);
    set("--sidebar-accent-foreground", t.afg);
  } else {
    set("--sidebar-accent", "color-mix(in srgb, var(--sidebar-foreground) 12%, transparent)");
    set("--sidebar-accent-foreground", "var(--sidebar-foreground)");
  }
  set("--sidebar-primary", mark);
  set("--sidebar-primary-foreground", bestOn(mark, ["#FFFFFF", sbBase, t.fg, "#000000"]));
  set("--sidebar-border", "color-mix(in srgb, var(--sidebar-foreground) 12%, transparent)");
  set("--sidebar-ring", mark);
  set("--sch-sbmfg", sbmfg);
  set("--chrome", sbBase);
  set(
    "--tabbar",
    fam === "vivid"
      ? "color-mix(in srgb, var(--card) 70%, var(--background))"
      : fam === "simple"
        ? t.card
        : t.muted,
  );

  const chart = fam === "simple" ? t.c : [t.c1, t.c2, t.c3, t.c4, t.c5];
  chart.forEach((c, i) => set(`--chart-${i + 1}`, c));
  set("--signal", mark);
  set("--signal-foreground", bestOn(mark, ["#FFFFFF", sbBase, t.fg, "#000000"]));


  if (fam === "simple") {
    set("--paper", t.paper);
    set("--dots", t.dots);
    set("--rule", t.rule);
    set("--ink-2", t.ink2);
    set("--pink", t.cta);
    set("--cta-fill", t.cta);
    set("--cta-fg", t.ctafg);
    set("--cta-border", t.ctab);
  } else {
    set("--paper", bg);
    set("--dots", "color-mix(in srgb, var(--foreground) 10%, transparent)");
    set("--rule", t.border);
    set("--ink-2", t.fg);
    set("--pink", fam === "vivid" ? t.bmfg : t.accent);
    set("--cta-fill", fam === "vivid" ? t.g1 : primary);
    set("--cta-fg", fam === "vivid" ? t.gfg : pfg);
    set("--cta-border", fam === "vivid" ? t.g1 : primary);
  }

  if (fam === "vivid") {
    set(
      "--sch-wash",
      `radial-gradient(900px 440px at 0% 0%, ${t.wa}, transparent 62%), radial-gradient(820px 440px at 100% 0%, ${t.wb}, transparent 62%)`,
    );
    for (const k of [
      "g1",
      "g2",
      "gfg",
      "glow",
      "b1",
      "b2",
      "bfg",
      "bmfg",
      "sb1",
      "sb2",
      "act1",
      "act2",
      "sbactfg",
    ])
      set(`--sch-${k}`, t[k]);
    set("--sch-bghost", luminance(t.bfg) < 0.4 ? "rgb(0 0 0 / 12%)" : "rgb(255 255 255 / 18%)");

    const flat = s.flags?.flat;
    set(
      "--sch-cardsh",
      flat
        ? "0 1px 3px rgb(0 0 0 / 8%), 0 0 0 1px rgb(0 0 0 / 3%)"
        : "0 1px 2px color-mix(in srgb, var(--foreground) 6%, transparent), 0 8px 24px -18px color-mix(in srgb, var(--sch-g1) 55%, transparent)",
    );
    set(
      "--sch-btnsh",
      flat
        ? "0 2px 8px var(--sch-glow)"
        : "0 8px 18px -8px var(--sch-glow), inset 0 1px 0 rgb(255 255 255 / 35%)",
    );
    set("--surface-shadow", "var(--sch-cardsh)");
    set("--elevation-1", "var(--sch-cardsh)");
  }
  return v;
}

const decls = (v, indent = "  ") =>
  Object.entries(v)
    .map(([k, val]) => `${indent}${k}: ${val};`)
    .join("\n");

const modeSel = (id, mode) =>
  mode === "dark"
    ? `html:root.dark[data-scheme="${id}"][data-theme]`
    : `html:root[data-scheme="${id}"][data-theme]`;




function sidebarScope(s, mode) {
  const t = s[mode];
  const sbBase = s.family === "vivid" ? t.sb1 : t.sb;
  const dark = luminance(sbBase) < 0.35;
  const sel = modeSel(s.id, mode);


  const own = decls(
    Object.fromEntries(Object.entries(tokens(s, mode)).filter(([k]) => k.startsWith("--sidebar-"))),
  );
  return `${sel} :is([data-slot="sidebar-inner"], [data-slot="sidebar"][data-mobile="true"]) {
${own}
  --foreground: var(--sidebar-foreground);
  --muted-foreground: var(--sch-sbmfg);
  --muted: color-mix(in srgb, var(--sidebar-foreground) 9%, transparent);
  --accent: var(--sidebar-accent);
  --accent-foreground: var(--sidebar-accent-foreground);
  --border: var(--sidebar-border);
  color-scheme: ${dark ? "dark" : "light"};
}`;
}


function vividEffects(ids, specials) {
  const S = `html:root:is(${ids.map((i) => `[data-scheme="${i}"]`).join(", ")})[data-theme]`;
  const spec = `html:root:is(${specials.map((i) => `[data-scheme="${i}"]`).join(", ")})[data-theme]`;
  return `
/* ═════ 鲜明家族（${ids.length} 套）的结构效果 ═════ */
/* 画布色调：两团淡色从左上、右上洗下来。首页的纸色容器不再另铺底，让它透出来 */
${S} [data-slot="sidebar-inset"] {
  background: var(--sch-wash), var(--background);
}
${S} :is(.minimal-paper, .minimal-dots) {
  background: none;
  --cell-cut: var(--background);
}
/* 标签栏：实色卡片调，不用各主题自己的毛玻璃 */
${S} .app-chrome {
  background: var(--tabbar);
  backdrop-filter: none;
}
/* 主按钮：渐变 + 光晕。ring 变量并在最前面，不然键盘聚焦时焦点环被整个盖掉 */
${S} [data-slot="button"][data-variant="default"] {
  background-color: var(--sch-g1);
  background-image: linear-gradient(135deg, var(--sch-g1), var(--sch-g2));
  color: var(--sch-gfg);
  box-shadow:
    var(--tw-ring-offset-shadow, 0 0 #0000),
    var(--tw-ring-shadow, 0 0 #0000),
    var(--sch-btnsh);
}
${S} [data-slot="button"][data-variant="default"]:hover:not(:disabled) {
  filter: saturate(1.08) brightness(1.05);
}
${S} [data-slot="button"][data-variant="default"]:disabled {
  box-shadow: none;
  filter: saturate(0.7);
}
/* 侧栏：渐变底；悬停只给淡底，当前项画渐变药丸 + 光晕，不再用黄铜竖标 */
${S} :is([data-slot="sidebar-inner"], [data-slot="sidebar"][data-mobile="true"]) {
  background: linear-gradient(180deg, var(--sch-sb1), var(--sch-sb2));
  backdrop-filter: none;
}
${S} [data-slot="sidebar-menu-sub-button"][data-active="true"],
${S} [data-collapsible="icon"] [data-sidebar="menu-button"][data-active="true"] {
  background: linear-gradient(90deg, var(--sch-act1), var(--sch-act2));
  color: var(--sch-sbactfg);
  font-weight: 600;
  box-shadow: 0 6px 14px -6px var(--sch-glow);
}
${S} [data-collapsible="icon"] [data-sidebar="menu-button"][data-active="true"] > svg:first-child {
  color: var(--sch-sbactfg);
}
${S} [data-slot="sidebar-menu-sub-item"]:has(> [data-active="true"])::before,
${S} [data-collapsible="icon"] [data-sidebar="menu-item"]:has(> [data-sidebar="menu-button"][data-active="true"])::before {
  display: none;
}
/* 选中的页签：顶上一条渐变线 */
${S} .page-tab-active::before {
  content: "";
  position: absolute;
  left: 10px;
  right: 10px;
  top: -1px;
  height: 3px;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--sch-g1), var(--sch-g2));
}
${S} [data-slot="card"] {
  box-shadow: var(--sch-cardsh);
}
/* 圆角只在「跟随风格」时由方案给：用户自己选过圆角就听用户的 */
${S}[data-radius="default"] {
  --radius: 0.625rem;
  --surface-radius: 1rem;
}
/* 首页横幅：整页最有冲击力的一块，承载问候、摘要和主操作（page.tsx 的 header.home-hero） */
${S} .home-hero {
  position: relative;
  overflow: hidden;
  padding: clamp(1.25rem, 3vw, 2rem);
  border-radius: 1.125rem;
  background: linear-gradient(118deg, var(--sch-b1), var(--sch-b2));
  color: var(--sch-bfg);
  box-shadow: 0 18px 38px -18px var(--sch-glow);
}
${S} .home-hero::before,
${S} .home-hero::after {
  content: "";
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
}
${S} .home-hero::before {
  width: 360px;
  height: 360px;
  right: -80px;
  top: -190px;
  background: radial-gradient(closest-side, rgb(255 255 255 / 28%), transparent);
}
${S} .home-hero::after {
  width: 280px;
  height: 280px;
  left: 36%;
  bottom: -170px;
  background: radial-gradient(closest-side, rgb(255 255 255 / 16%), transparent);
}
${S} .home-hero > * {
  position: relative;
  z-index: 1;
}
${S} .home-hero .minimal-label,
${S} .home-hero p {
  color: var(--sch-bmfg);
}
${S}[data-font="default"] .home-hero :is(.home-title-serif, .home-title-sans) {
  color: var(--sch-bfg);
  font-family: var(--font-sans);
  font-size: clamp(1.75rem, 1.25rem + 1.5vw, 2.5rem);
  font-style: normal;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.025em;
}
${S} .home-hero :is(.home-title-serif, .home-title-sans) {
  color: var(--sch-bfg);
}
${S} .home-hero a:not(.minimal-cta) {
  color: var(--sch-bfg);
}
${S} .home-hero .minimal-cta {
  border-color: transparent;
  border-radius: 0.5625rem;
  background: var(--sch-bfg);
  color: var(--sch-b1);
  box-shadow: 0 8px 18px -10px rgb(0 0 0 / 50%);
}
${S} .home-hero .minimal-cta--plain {
  background: var(--sch-bghost);
  color: var(--sch-bfg);
  box-shadow: none;
}
${S} .home-hero .minimal-cta:focus-visible {
  outline-color: var(--sch-bfg);
}
${S} .home-hero .minimal-handles::after,
${S} .home-hero .home-spark {
  display: none;
}
/* 搜索条的渐变描边跟着方案的两端色走 */
${S} .minimal-prompt {
  background:
    linear-gradient(var(--card), var(--card)) padding-box,
    linear-gradient(90deg, var(--sch-g1), var(--sch-g2)) border-box;
}
/* 规范绿的标志：徽章用等宽大写小字（和规范里的 Tag 一致）；字体 Inter，没装就落回系统字体 */
${spec} [data-slot="badge"] {
  font-family: var(--font-mono);
  font-size: 0.6875rem;
  font-weight: 500;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
`;
}



export function weekTokens(t) {
  const v = {
    "--background": t.page,
    "--foreground": t.ink,
    "--card": t.paper,
    "--card-foreground": "var(--foreground)",
    "--popover": t.paper,
    "--popover-foreground": "var(--foreground)",
    "--primary": t.action,
    "--primary-foreground": t.on,
    "--secondary": t.soft,
    "--secondary-foreground": t.ink,
    "--muted": t.soft,
    "--muted-foreground": t.muted,
    "--accent": t.soft,
    "--accent-foreground": t.primary,
    "--border": t.line,
    "--input": "color-mix(in srgb, var(--border) 55%, var(--foreground))",
    "--ring": t.primary,
    "--destructive": t.error,
    "--warning": t.warn,
    "--warning-foreground": t.warn,
    "--success": t.ok,
    "--success-foreground": t.ok,
    "--sidebar": t.paper,
    "--sidebar-foreground": t.ink,
    "--sidebar-accent": t.soft,
    "--sidebar-accent-foreground": t.primary,
    "--sidebar-primary": t.logo,
    "--sidebar-primary-foreground": bestOn(t.logo, [t.paper, t.ink, "#FFFFFF", "#000000"]),
    "--sidebar-border": t.line,
    "--sidebar-ring": t.primary,
    "--sch-sbmfg": t.muted,
    "--chrome": t.paper,
    "--tabbar": t.wash,
    "--signal": t.logo,
    "--signal-foreground": bestOn(t.logo, [t.paper, t.ink, "#FFFFFF", "#000000"]),
    "--paper": t.hero,
    "--dots": "color-mix(in srgb, var(--foreground) 10%, transparent)",
    "--rule": t.line,
    "--ink-2": t.ink,
    "--pink": t.soft,
    "--cta-fill": t.action,
    "--cta-fg": t.on,
    "--cta-border": t.action,
    "--comb-press": t.press,
    "--comb-pane": t.pane,
    "--comb-layer": t.layer,
    "--comb-shadow": t.shadow,
    "--comb-rim": t.rim,
    "--comb-thin": t.thin,
    "--comb-shine": t.panelshine,
    "--comb-frost": t.frost,
    "--comb-alpha": t["sheet-alpha"],
    "--comb-mix": t.mix,
    "--comb-sky": t.sky,
    "--comb-warn": t.warn,
    "--comb-ok": t.ok,
    "--comb-error": t.error,
    "--comb-info": t.info,
  };
  for (let i = 1; i <= 8; i++) v[`--chart-${i}`] = t[`c${i}`];
  for (let i = 0; i < 4; i++) {
    v[`--comb-m${i}`] = t[`m${i}`];
    v[`--comb-pt${i}`] = t[`pt${i}`];
  }
  return v;
}

const weekId = (day) => `week-${day.weekday}`;

const weekSel = (day, mode) => {
  const dark = mode === "dark" ? ".dark" : "";
  return `html:root${dark}[data-scheme="week"][data-comb-day="${day.weekday}"][data-theme],\nhtml:root${dark}[data-scheme="${weekId(day)}"][data-theme]`;
};




const STATUS_TEXT = [
  ["amber-500", "var(--comb-warn)"],
  ["amber-600", "var(--comb-warn)"],
  ["amber-700", "var(--comb-warn)"],
  ["yellow-600", "var(--comb-warn)"],
  ["emerald-600", "var(--comb-ok)"],
  ["emerald-700", "var(--comb-ok)"],
  ["green-600", "var(--comb-ok)"],
  ["red-600", "var(--comb-error)"],
  ["sky-600", "var(--comb-info)"],
  ["blue-600", "oklch(48.8% 0.243 264.376) /* blue-700 */"],
  ["cyan-600", "oklch(45% 0.085 224.283) /* cyan-800 */"],
  ["orange-600", "oklch(47% 0.157 37.304) /* orange-800 */"],
  ["fuchsia-600", "oklch(51.8% 0.253 323.949) /* fuchsia-700 */"],
];

function weekEffects() {
  const S = `html:root[data-scheme^="week"][data-theme]`;



  const glow = [
    ["40% 45%", 0, 0, 100],
    ["39% 54%", 1, 2, 99],
    ["46% 45%", 2, 1, 100],
    ["38% 53%", 3, 0, 100],
  ]
    .map(
      ([size, i, from, to]) =>
        `radial-gradient(ellipse ${size} at var(--comb-pt${i}), color-mix(in srgb, var(--comb-m${i}) calc(100% * var(--comb-mix)), transparent) ${from}%, transparent ${to}%)`,
    )
    .join(",\n    ");
  const pane = (a) => `rgb(var(--comb-pane) / ${a})`;
  const frost = `-webkit-backdrop-filter: blur(var(--comb-frost)) saturate(109%);
      backdrop-filter: blur(var(--comb-frost)) saturate(109%);`;
  return `
/* ═════ 每周配色的结构效果（渐变、磨砂、透明度照接入包 HTML） ═════ */
${S} body {
  background:
    radial-gradient(ellipse 55% 38% at 47% 42%, #ffffff99 0%, transparent 90%),
    linear-gradient(155deg, #ffffff77, transparent 44%, #ffffff33),
    ${glow},
    var(--comb-sky);
  background-attachment: fixed;
}
html:root.dark[data-scheme^="week"][data-theme] body {
  background:
    radial-gradient(ellipse 60% 55% at 50% 40%, #09172269, transparent),
    ${glow},
    var(--comb-sky);
  background-attachment: fixed;
}
/* 代码里浅色用的 Tailwind 状态色阶在七天的浅底（muted）上不到 4.5（默认主题的白卡片上不少本来也不到）。
   不改类名，只在每周配色的浅色下改这几个文字类的颜色：表示状态的指向接入包的状态色（整周固定）；
   拿来区分种类的蓝、青、橙、紫红换成同色系刚好达标的更深一级（指向 info / warn 会和天蓝、琥珀撞色）。
   只在带这个文字类的元素上重设它用的颜色变量：不写 color，所以 hover: 等变体照常盖过它（它们用的是别的变量），
   别处同一色阶的底色、边框不受影响。图标（svg：收藏星标、插画）不是文字、不归 4.5 管，保持原色。
   深色的 dark: 色阶都达标，不改 */
${STATUS_TEXT.map(([cls, color]) => `html:root:not(.dark)[data-scheme^="week"][data-theme] .text-${cls}:not(svg) {\n  --color-${cls}: ${color};\n}`).join("\n")}
/* 报表层的坐标轴标题用 Mantine 的 gray-6，明暗都是 #71717a：深色图块上不到 4，浅色带底色的页面上也差一点。
   换成次要文字色跟着明暗走；导出副本（data-comb-export）上按它自己重设的令牌取 */
${S} :is(.lightdash-root, [data-comb-export]) {
  --mantine-color-gray-6: var(--muted-foreground);
}
${S} [data-slot="sidebar-inset"] {
  background: transparent;
}
${S} :is(.minimal-paper, .minimal-dots) {
  background: none;
}
${S} [data-slot="button"][data-variant="default"]:hover:not(:disabled) {
  background-color: var(--comb-press);
}
${S} [data-sidebar="menu-button"][data-active="true"] {
  background: linear-gradient(105deg, var(--sidebar-accent), color-mix(in srgb, var(--sidebar-accent) 66%, transparent));
  box-shadow: inset 0 1px var(--comb-shine), inset 0 0 0 1px var(--comb-thin);
}
@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  @media not ((prefers-reduced-transparency: reduce) or (prefers-contrast: more)) {
    ${S} :is([data-slot="sidebar-inner"], [data-slot="sidebar"][data-mobile="true"]) {
      background: linear-gradient(150deg, ${pane("calc(var(--comb-alpha) + 0.06)")}, rgb(var(--comb-layer) / calc(var(--comb-alpha) * 0.44)));
      ${frost}
      box-shadow: inset 0 1px var(--comb-shine), 0 7px 32px -14px rgb(var(--comb-shadow) / 13%);
    }
    /* 浮层比 HTML 的 sheet（0.75→0.52）更实：它下面是什么事先不知道（登录页左半是深色插画），
       底下全黑 / 全白时正文、次要文字、链接色都过 4.5 要 0.84 以上 */
    ${S} :is(
        [data-slot="dialog-content"],
        [data-slot="alert-dialog-content"],
        [data-slot="popover-content"],
        [data-slot="dropdown-menu-content"],
        [data-slot="select-content"],
        [data-slot="sheet-content"]
      ) {
      background: linear-gradient(130deg, ${pane("calc(var(--comb-alpha) + 0.28)")}, ${pane("calc(var(--comb-alpha) + 0.22)")});
      ${frost}
      border-color: var(--comb-rim);
      box-shadow: inset 0 1px var(--comb-shine), 0 7px 32px -14px rgb(var(--comb-shadow) / 13%);
    }
  }
}
`;
}

export function render() {
  const src = JSON.parse(readFileSync(SRC, "utf8"));
  const { groups, schemes } = src;

  const out = [
    "/* 由 scripts/gen-color-schemes.mjs 从 lib/color-schemes.src.json 生成，请勿手改。重新生成：node scripts/gen-color-schemes.mjs */",
    '/* 配色方案：<html data-scheme="…">。data-scheme="default" 时本文件的规则一条都不命中。 */',
  ];
  for (const s of schemes) {
    for (const mode of ["light", "dark"]) {
      out.push(`${modeSel(s.id, mode)} {\n${decls(tokens(s, mode))}\n}`);
      out.push(sidebarScope(s, mode));
    }
    if (s.flags?.inter) {
      out.push(
        `${modeSel(s.id, "light")} {\n  --font-sans: var(--font-inter, Inter), -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;\n}`,
      );
    }
  }
  const vivid = schemes.filter((s) => s.family === "vivid");
  out.push(
    vividEffects(
      vivid.map((s) => s.id),
      vivid.filter((s) => s.flags?.mono).map((s) => s.id),
    ),
  );
  const week = JSON.parse(readFileSync(WEEK_SRC, "utf8"));
  for (const day of week)
    for (const mode of ["light", "dark"]) {
      const v = weekTokens(day[mode]);
      out.push(`${weekSel(day, mode)} {\n${decls(v)}\n}`);

      const side = weekSel(day, mode)
        .split(",\n")
        .map(
          (sel) =>
            `${sel} :is([data-slot="sidebar-inner"], [data-slot="sidebar"][data-mobile="true"])`,
        )
        .join(",\n");
      const own = Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith("--sidebar-")));
      out.push(`${side} {
${decls(own)}
  --foreground: var(--sidebar-foreground);
  --muted-foreground: var(--sch-sbmfg);
  --muted: color-mix(in srgb, var(--sidebar-foreground) 9%, transparent);
  --accent: var(--sidebar-accent);
  --accent-foreground: var(--sidebar-accent-foreground);
  --border: var(--sidebar-border);
  color-scheme: ${mode};
}`);
    }


  for (const mode of ["light", "dark"])
    out.push(
      `html:root${mode === "dark" ? ".dark" : ""}[data-scheme="week"][data-theme] [data-comb-export] {\n${decls(weekTokens(week[0][mode]))}\n}`,
    );
  out.push(weekEffects());
  const css = `${out.join("\n")}\n`;

  const swatches = (s) => {
    const t = s.light;
    return s.family === "vivid"
      ? [t.g1, t.g2]
      : s.family === "simple"
        ? [t.primary, t.cta]
        : [t.primary, t.sb];
  };
  const list = [
    ...schemes.map((s) => ({
      id: s.id,
      name: s.name,
      group: s.group,
      theme: s.theme,
      swatches: swatches(s),
    })),
    ...week.map((day) => ({
      id: weekId(day),
      name: day.name,
      group: "week",
      theme: "minimal",
      swatches: [day.light.action, day.light.soft],
    })),
  ];
  const allGroups = [...groups, { id: "week", name: "每周配色" }];
  const pick = (t) => ({
    chart: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => t[`c${i}`]),
    page: t.page,
    paper: t.paper,
  });
  const charts = week.map((day) => ({ light: pick(day.light), dark: pick(day.dark) }));
  const ts = `/* 由 scripts/gen-color-schemes.mjs 从 lib/color-schemes.src.json 生成，请勿手改。重新生成：node scripts/gen-color-schemes.mjs */
export type ColorSchemeId = ${list.map((s) => JSON.stringify(s.id)).join(" | ")};

export const COLOR_SCHEME_GROUPS: ReadonlyArray<{ id: string; name: string }> = ${JSON.stringify(allGroups, null, 2)};

export const COLOR_SCHEMES: ReadonlyArray<{
  id: ColorSchemeId;
  name: string;
  group: string;
  /** 选中方案时一并切到的设计风格（方案本身对任意风格都成立，用户之后可以再改） */
  theme: "minimal" | "apple" | "classic";
  /** 色块预览用的两端色（浅色模式） */
  swatches: readonly [string, string];
}> = ${JSON.stringify(list, null, 2)};

type WeekColors = { chart: readonly string[]; page: string; paper: string };
/** 每周配色的图表色（c1–c8）和底色，下标 0 = 星期一。报表图表在每周配色下从这里取，导出固定用下标 0。 */
export const WEEK_COLORS: ReadonlyArray<{ light: WeekColors; dark: WeekColors }> = ${JSON.stringify(charts, null, 2)};
`;
  return { css, ts };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { css, ts } = render();
  writeFileSync(CSS_OUT, css);
  writeFileSync(TS_OUT, ts);
  console.log(`color schemes: ${css.split("\n").length} css lines`);
}
