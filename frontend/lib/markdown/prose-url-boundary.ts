/**
 * 裸链接遇到中文标点就停：`见 https://a.com/x）。` 的链接不带上 `）。`。
 *
 * 改编自 Orca（MIT，Copyright (c) 2026 Lovecast Inc.）`src/shared/prose-url-boundary.ts` 与
 * `src/renderer/src/lib/markdown/remark-autolink-literal-prose-boundary.ts`：只留 remark 插件要用的部分。
 */

// 只有括号、引号、空白和句读算结尾：标题里的 `・` `–` `·` 在地址里常常不编码
const TERMINATOR = String.raw`(?![\0-\x7f])[\p{Ps}\p{Pe}\p{Pi}\p{Pf}\p{Z}、。，．！？：；｡､…‥—]`;
const TERMINATOR_RUN = new RegExp(`((?:${TERMINATOR})+)`, "u");


export function splitAtProseUrlTerminators(text: string): string[] {
  return text.split(TERMINATOR_RUN);
}

type MdNode = {
  type: string;
  value?: string;
  url?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: MdNode[];
};


function literalText(node: MdNode): string | null {
  const [child, ...rest] = node.children ?? [];
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (node.type !== "link" || child?.type !== "text" || rest.length > 0) return null;
  if (child.value === undefined || start === undefined || end === undefined) return null;
  return end - start === child.value.length ? child.value : null;
}

function removePositions(node: MdNode) {
  delete node.position;
  node.children?.forEach(removePositions);
}

export function remarkAutolinkLiteralProseBoundary(this: {
  parse: (text: string) => MdNode;
}): (tree: MdNode) => void {
  const parseInline = (text: string): MdNode[] => {
    const tree = this.parse(text);
    const [paragraph] = tree.children ?? [];
    if (paragraph?.type !== "paragraph" || !paragraph.children)
      return [{ type: "text", value: text }];
    paragraph.children.forEach(removePositions);
    return paragraph.children;
  };
  const split = (node: MdNode) => {
    if (!node.children) return;
    node.children = node.children.flatMap((child) => {
      const literal = literalText(child);
      const pieces = literal === null ? [] : splitAtProseUrlTerminators(literal);
      if (pieces.length < 2) {
        split(child);
        return [child];
      }
      return pieces.flatMap((piece, index) =>
        index % 2 === 1 ? [{ type: "text", value: piece }] : piece ? parseInline(piece) : [],
      );
    });
  };
  return split;
}
