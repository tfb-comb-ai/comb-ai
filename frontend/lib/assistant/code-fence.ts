
const EXTENSIONS: Record<string, string> = {
  python: "py",
  py: "py",
  sql: "sql",
  javascript: "js",
  js: "js",
  typescript: "ts",
  ts: "ts",
  bash: "sh",
  sh: "sh",
  shell: "sh",
  json: "json",
  yaml: "yml",
  yml: "yml",
  html: "html",
  markdown: "md",
  md: "md",
  mermaid: "mmd",
  svg: "svg",
};

export const COLLAPSE_LINES = 40;

export function codeFenceMeta(
  lang: string,
  code: string,
): { label: string; extension: string; collapsed: boolean } {
  const label = lang.trim().toLowerCase() || "text";
  const lines = code.replace(/\n$/, "").split("\n").length;
  return {
    label,
    extension: EXTENSIONS[label] ?? "txt",
    collapsed: lines > COLLAPSE_LINES,
  };
}
