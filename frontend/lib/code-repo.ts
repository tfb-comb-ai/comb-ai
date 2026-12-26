import type { CodeRepoSummary, CodeTreeEntry } from "./contracts.gen";



export type CodeLanguage =
  | "sql"
  | "python"
  | "html"
  | "javascript"
  | "typescript"
  | "css"
  | "yaml"
  | "json"
  | "markdown"
  | "text";

const BY_EXTENSION: Record<string, CodeLanguage> = {
  sql: "sql",
  py: "python",
  html: "html",
  htm: "html",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  css: "css",
  yaml: "yaml",
  yml: "yaml",
  json: "json",
  md: "markdown",
  markdown: "markdown",

  mdx: "markdown",
  hql: "sql",
  ddl: "sql",
  pyi: "python",
  xhtml: "html",
  vue: "html",
  svelte: "html",
  svg: "html",
  xml: "html",
  scss: "css",
  less: "css",
  jsonc: "json",
  json5: "json",
  ipynb: "json",
  geojson: "json",
  mts: "typescript",
  cts: "typescript",
};

export function languageFor(path: string): CodeLanguage {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? (BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? "text") : "text";
}

export type CodeTreeNode = {
  name: string;
  path: string;
  children?: CodeTreeNode[];
  entry?: CodeTreeEntry;

  changed?: boolean;
};


export function buildCodeTree(entries: CodeTreeEntry[]): CodeTreeNode[] {
  const root: CodeTreeNode = { name: "", path: "", children: [] };
  for (const entry of entries) {
    const parts = entry.path.split("/");
    let node = root;
    parts.forEach((name, index) => {
      const path = parts.slice(0, index + 1).join("/");
      if (index === parts.length - 1) {
        node.children!.push({ name, path, entry });
        return;
      }
      let next = node.children!.find((child) => child.children && child.name === name);
      if (!next) node.children!.push((next = { name, path, children: [] }));
      if (entry.status) next.changed = true;
      node = next;
    });
  }
  const sort = (nodes: CodeTreeNode[]): CodeTreeNode[] =>
    nodes
      .map((node) => (node.children ? { ...node, children: sort(node.children) } : node))
      .sort(
        (a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name, "en"),
      );
  return sort(root.children!);
}

export function statusMark(status: CodeTreeEntry["status"]): "A" | "M" | "D" | "" {
  return status === "added" ? "A" : status === "modified" ? "M" : status === "deleted" ? "D" : "";
}

export function codeApi(
  spaceId: string,
  suffix = "",
  params: Record<string, string | null | undefined> = {},
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  return `/spaces/${encodeURIComponent(spaceId)}/code${suffix}` + (query.size ? `?${query}` : "");
}

export type CodeLevel = CodeRepoSummary["level"];
const LEVELS: CodeLevel[] = ["none", "view", "edit", "review", "admin"];


export function atLeast(level: CodeLevel | undefined, need: CodeLevel): boolean {
  return LEVELS.indexOf(level ?? "none") >= LEVELS.indexOf(need);
}






export function publishMode(repo: CodeRepoSummary | undefined): "publish" | "request" {
  if (!repo) return "request";
  if (!repo.protected) return "publish";
  const { required_approvals: needed = 1, allow_self_approval: self = true } = repo.protection;
  return atLeast(repo.level, "review") && self && needed <= 1 ? "publish" : "request";
}
