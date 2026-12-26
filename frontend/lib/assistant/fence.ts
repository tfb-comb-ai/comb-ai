







export type FenceKind = "mermaid" | "svg" | "html" | "vega" | "markdown" | "json" | "code";

const ALIASES: Record<string, FenceKind> = {
  mermaid: "mermaid",
  mmd: "mermaid",
  svg: "svg",
  html: "html",
  htm: "html",
  markdown: "markdown",
  md: "markdown",
  "vega-lite": "vega",
  vegalite: "vega",
  vega: "vega",
  echarts: "vega",
};


function isVegaSpec(code: string): boolean {
  try {
    const value: unknown = JSON.parse(code);
    const schema =
      value && typeof value === "object" ? (value as Record<string, unknown>).$schema : null;
    return typeof schema === "string" && /vega/i.test(schema);
  } catch {
    return false;
  }
}

export function classifyFence(language: string | undefined, code: string): FenceKind {
  const lang = (language ?? "").trim().toLowerCase();
  const known = ALIASES[lang];
  if (known) return known;
  if (lang === "" || lang === "json") {
    if (isVegaSpec(code)) return "vega";
    return lang === "json" ? "json" : "code";
  }
  return "code";
}
