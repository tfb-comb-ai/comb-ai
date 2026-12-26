import { WEEK_COLORS } from "@/lib/color-schemes.gen";


export const combDay = (date: Date): number => ((date.getDay() + 6) % 7) + 1;






export function watchCombDay(
  onChange: (day: number) => void,
  doc: EventTarget = document,
  win: EventTarget = window,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = "";
  let closed = false;
  const update = () => {
    if (closed) return;
    clearTimeout(timer);
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = setTimeout(update, Math.max(50, midnight.getTime() - now.getTime() + 40));
    const key = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
    if (key !== last) {
      last = key;
      onChange(combDay(now));
    }
  };
  doc.addEventListener("visibilitychange", update);
  win.addEventListener("pageshow", update);
  win.addEventListener("focus", update);
  update();
  return () => {
    closed = true;
    clearTimeout(timer);
    doc.removeEventListener("visibilitychange", update);
    win.removeEventListener("pageshow", update);
    win.removeEventListener("focus", update);
  };
}


export function weekDayOf(root: { dataset: DOMStringMap }): number | null {
  const scheme = root.dataset.scheme ?? "";
  const day = Number(scheme === "week" ? root.dataset.combDay : scheme.replace(/^week-/, ""));
  return /^week(-[1-7])?$/.test(scheme) && day >= 1 && day <= 7 ? day : null;
}


export function weekChartColors(): { light: string[]; dark: string[] } | null {
  if (typeof document === "undefined") return null;
  const day = weekDayOf(document.documentElement);
  if (day === null) return null;
  const { light, dark } = WEEK_COLORS[day - 1]!;
  return { light: [...light.chart], dark: [...dark.chart] };
}





export function exportColorMap(mode: "light" | "dark"): Map<string, string> | null {
  if (typeof document === "undefined") return null;
  const root = document.documentElement;
  if (root.dataset.scheme !== "week") return null;
  const day = weekDayOf(root);
  if (day === null || day === 1) return null;
  const from = WEEK_COLORS[day - 1]![mode];
  const to = WEEK_COLORS[0]![mode];
  return new Map<string, string>([
    ...from.chart.map((c, i): [string, string] => [c.toLowerCase(), to.chart[i]!]),
    [from.page.toLowerCase(), to.page],
    [from.paper.toLowerCase(), to.paper],
  ]);
}


export function recolor<T>(value: T, map: Map<string, string>): T {
  if (typeof value === "string") return (map.get(value.toLowerCase()) ?? value) as T;
  if (Array.isArray(value)) return value.map((v) => recolor(v, map)) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, recolor(v, map)])) as T;
  return value;
}
