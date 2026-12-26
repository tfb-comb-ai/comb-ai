/**
 * GitHub 提示块（`> [!NOTE]` / TIP / IMPORTANT / WARNING / CAUTION）：标记要独占一行，插件排在 breaks 之前。
 *
 * 改编自 Orca（MIT，Copyright (c) 2026 Lovecast Inc.）`src/shared/github/markdown/github-callouts.ts`
 * 与 `src/renderer/src/lib/markdown/remark-github-callouts.ts`：去掉 mdast 类型依赖，逻辑不变。
 */

export const CALLOUT_KINDS = ["note", "tip", "important", "warning", "caution"] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];


export const CALLOUT_SANITIZE_ATTRIBUTE: [string, ...string[]] = ["dataCallout", ...CALLOUT_KINDS];

const MARKER = /^\[!([a-z]+)\](?:\r?\n|$)/i;

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hProperties?: Record<string, unknown> } & Record<string, unknown>;
};

export function readCalloutKind(value: unknown): CalloutKind | null {
  return CALLOUT_KINDS.find((kind) => kind === value) ?? null;
}

function takeMarker(node: MdNode): CalloutKind | null {
  const paragraph = node.children?.[0];
  if (paragraph?.type !== "paragraph" || !paragraph.children) return null;
  const text = paragraph.children[0];
  if (text?.type !== "text" || typeof text.value !== "string") return null;
  const match = MARKER.exec(text.value);
  const kind = readCalloutKind(match?.[1]?.toLowerCase());
  if (!match || !kind) return null;
  const remainder = text.value.slice(match[0].length);
  if (remainder) text.value = remainder;
  else if (match[0].endsWith("\n") || paragraph.children.length === 1) {
    paragraph.children.shift();
    if (paragraph.children.length === 0) node.children!.shift();
  } else return null;
  return kind;
}

function visit(node: MdNode, mark: (quote: MdNode, kind: CalloutKind) => void) {
  node.children?.forEach((child) => visit(child, mark));
  const kind = node.type === "blockquote" ? takeMarker(node) : null;
  if (kind) mark(node, kind);
}

export function remarkGitHubCallouts() {
  return (tree: MdNode) =>
    visit(tree, (quote, kind) => {
      quote.data = {
        ...quote.data,
        hProperties: { ...quote.data?.hProperties, dataCallout: kind },
      };
    });
}
