/**
 * 目录：按源码解析出 h1–h5，编号用 github-slugger（同名标题加 `-1`、`-2`，和预览里 rehype-slug 给的 id 一致）。
 *
 * 改编自 Orca（MIT，Copyright (c) 2026 Lovecast Inc.）
 * `src/renderer/src/components/editor/markdown/navigation/markdown-table-of-contents.ts`：
 * 用解析器而不是正则（setext 标题、行内标记、实体都和渲染出来的一样）；frontmatter 由调用处先换成空行。
 */
import GithubSlugger from "github-slugger";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

export type TocItem = { id: string; level: number; title: string; children: TocItem[] };

type MdNode = {
  type?: string;
  depth?: number;
  value?: string;
  alt?: string | null;
  children?: MdNode[];
};

const textOf = (node: MdNode): string =>
  typeof node.value === "string"
    ? node.value
    : typeof node.alt === "string"
      ? node.alt
      : (node.children ?? []).map(textOf).join("");

const normalize = (value: string) => value.replace(/\s+/g, " ").trim();

export function buildToc(markdown: string, maxLevel = 5): TocItem[] {
  const slugger = new GithubSlugger();
  const root: TocItem = { id: "", level: 0, title: "", children: [] };
  const stack: TocItem[] = [root];
  const tree = unified().use(remarkParse).use(remarkGfm).use(remarkCjkFriendly).parse(markdown);
  const visit = (node: MdNode) => {
    if (node.type === "heading" && typeof node.depth === "number" && node.depth <= maxLevel) {
      const title = normalize(textOf(node));
      if (title) {
        const item: TocItem = { id: slugger.slug(title), level: node.depth, title, children: [] };
        while (stack.length > 1 && stack[stack.length - 1]!.level >= item.level) stack.pop();
        stack[stack.length - 1]!.children.push(item);
        stack.push(item);
      }
    }
    node.children?.forEach(visit);
  };
  visit(tree as MdNode);
  return root.children;
}


export const flattenToc = (items: TocItem[]): TocItem[] =>
  items.flatMap((item) => [item, ...flattenToc(item.children)]);
