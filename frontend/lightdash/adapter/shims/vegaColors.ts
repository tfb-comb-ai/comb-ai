






const VAR = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*?))?\s*\)/g;

export function resolveCssVars<T>(config: T, root: Element = defaultRoot()): T {
  const style = getComputedStyle(root);
  const resolve = (text: string) =>
    text.replace(VAR, (whole, name: string, fallback?: string) => {
      const value = style.getPropertyValue(name).trim();
      return value || fallback?.trim() || whole;
    });
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return resolve(node);
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object")
      return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
    return node;
  };
  return walk(config) as T;
}


function defaultRoot(): Element {
  return (
    document.querySelector(".lightdash-root[data-mantine-color-scheme]") ??
    document.querySelector(".lightdash-root") ??
    document.documentElement
  );
}
