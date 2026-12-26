



export const STYLE_VARS = [
  "--sz-accent",
  "--sz-series-1",
  "--sz-series-2",
  "--sz-series-3",
  "--sz-series-4",
  "--sz-series-5",
  "--sz-series-6",
  "--sz-series-7",
  "--sz-series-8",
  "--sz-text",
  "--sz-muted",
  "--sz-surface",
  "--sz-bg",
  "--sz-border",
  "--sz-positive",
  "--sz-negative",
] as const;

export function styleVars(css: string): { name: string; color: string }[] {
  const defined = new Map<string, string>();
  for (const match of css.matchAll(/(--sz-[a-z0-9-]+)\s*:\s*([^;}]+)[;}]/g))
    if (!defined.has(match[1]!)) defined.set(match[1]!, match[2]!.trim());
  const resolve = (value: string, depth = 0): string => {
    const ref = /^var\((--sz-[a-z0-9-]+)\)$/.exec(value)?.[1];
    return ref && depth < 5 ? resolve(defined.get(ref) ?? "", depth + 1) : value;
  };
  return STYLE_VARS.map((name) => ({ name, color: resolve(defined.get(name) ?? "") })).filter(
    (item) => item.color,
  );
}
