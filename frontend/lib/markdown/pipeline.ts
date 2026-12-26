/**
 * 文件预览和 /docs 共用的 Markdown 管线（设计 §5.2）：remark gfm → 裸链接中文标点边界 → cjk-friendly → 提示块 → math；
 * rehype **raw → sanitize → slug → 源码行号 → katex**——先清洗再加标题编号和公式，生成的标记不被删。
 *
 * 白名单改编自 Orca（MIT，Copyright (c) 2026 Lovecast Inc.）
 * `src/renderer/src/components/editor/markdown-preview/render-tree/markdown-preview-plugins.ts`：
 * 去掉了 `file:` 协议和 `[[文档]]` 插件；`img src` 额外放行 `data:`（组件里再只认四种位图），外部图片由组件决定加不加载。
 */
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkGfm from "remark-gfm";
import type { PluggableList } from "unified";

import { CALLOUT_SANITIZE_ATTRIBUTE, remarkGitHubCallouts } from "./github-callouts";
import { remarkAutolinkLiteralProseBoundary } from "./prose-url-boundary";

type Attr = NonNullable<typeof defaultSchema.attributes>[string];
const base = (tag: string): Attr => defaultSchema.attributes?.[tag] ?? [];

export const SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), "details", "summary", "kbd", "sub", "sup", "ins"],
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src ?? []), "data"],
  },
  attributes: {
    ...defaultSchema.attributes,
    "*": [...base("*"), "id"],
    a: [...base("a"), "href", "title"],
    blockquote: [...base("blockquote"), CALLOUT_SANITIZE_ATTRIBUTE],
    code: [...base("code"), ["className", /^language-[\w-]+$/, "math-inline", "math-display"]],
    div: [...base("div"), ["className", /^language-[\w-]+$/], "align"],
    details: [...base("details"), "open"],
    img: [...base("img"), "src", "alt", "title", "width", "height"],
    input: [...base("input"), "type", "checked", "disabled"],
    pre: [...base("pre"), ["className", /^language-[\w-]+$/]],
    td: [...base("td"), "align"],
    th: [...base("th"), "align"],
  },
} as typeof defaultSchema;

type HastNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  position?: { start: { line: number }; end: { line: number } };
  children?: HastNode[];
};

const BLOCKS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "pre",
  "blockquote",
  "table",
  "tr",
  "hr",
  "details",
  "dl",
]);





export function rehypeSourceLines() {
  return (tree: HastNode) => {
    const walk = (node: HastNode) => {
      if (node.type === "element" && node.tagName && BLOCKS.has(node.tagName) && node.position) {
        node.properties = {
          ...node.properties,
          dataSourceLine: node.position.start.line,
          dataSourceEnd: node.position.end.line,
        };
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}

export const REMARK_PLUGINS: PluggableList = [
  remarkGfm,
  remarkAutolinkLiteralProseBoundary as never,
  remarkCjkFriendly,
  remarkGitHubCallouts,
];

export const REHYPE_PLUGINS: PluggableList = [
  rehypeRaw,
  [rehypeSanitize, SANITIZE_SCHEMA],
  rehypeSlug,
  rehypeSourceLines,
];


export const hasMath = (text: string) => /\$\$|\$[^\s$][^$\n]*\$/.test(text);





export function splitFrontmatter(text: string): { meta: string | null; body: string } {
  const match = /^(---|\+\+\+)\r?\n([\s\S]*?)\r?\n\1[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { meta: null, body: text };
  const lines = match[0].split("\n").length - (match[0].endsWith("\n") ? 1 : 0);
  return { meta: match[2]!, body: "\n".repeat(lines) + text.slice(match[0].length) };
}






export type LinkTarget =
  | { kind: "anchor"; id: string }
  | { kind: "external"; href: string }
  | { kind: "repo"; path: string; line?: number; anchor?: string }
  | { kind: "none" };

export function resolveLink(href: string, currentPath: string | null): LinkTarget {
  const raw = href.trim();
  if (!raw) return { kind: "none" };
  if (raw.startsWith("#")) return { kind: "anchor", id: decodeURIComponent(raw.slice(1)) };
  if (/^(https?:|mailto:)/i.test(raw)) return { kind: "external", href: raw };
  if (/^[a-z][a-z\d+.-]*:/i.test(raw) || raw.startsWith("//")) return { kind: "none" };
  if (currentPath === null) return { kind: "none" };
  const [pathPart, hash = ""] = raw.split("#", 2) as [string, string?];
  const clean = pathPart.split("?")[0]!;
  const dir = raw.startsWith("/") ? [] : currentPath.split("/").slice(0, -1);
  const parts = [...dir];
  for (const piece of clean.split("/")) {
    if (piece === "" || piece === ".") continue;
    if (piece === "..") {
      if (parts.length === 0) return { kind: "none" };
      parts.pop();
      continue;
    }
    parts.push(decodeURIComponent(piece));
  }
  if (!parts.length) return { kind: "none" };
  const target: LinkTarget = { kind: "repo", path: parts.join("/") };
  const line = /^L(\d+)$/.exec(hash);
  if (line) target.line = Number(line[1]);
  else if (hash) target.anchor = decodeURIComponent(hash);
  return target;
}


export type ImageSource =
  | { kind: "data"; src: string }
  | { kind: "external"; src: string }
  | { kind: "repo"; path: string }
  | { kind: "none" };

export function imageSource(src: string, currentPath: string | null): ImageSource {
  const raw = src.trim();
  if (/^data:image\/(png|jpeg|gif|webp);/i.test(raw)) return { kind: "data", src: raw };
  if (/^https?:\/\//i.test(raw)) return { kind: "external", src: raw };
  const link = resolveLink(raw, currentPath);
  return link.kind === "repo" ? { kind: "repo", path: link.path } : { kind: "none" };
}
