/**
 * 代码选区的“带位置”写法：`路径:起-止` + 代码块，复制带位置和「加进对话」的预览共用。
 *
 * 改编自 Orca（MIT，Copyright (c) 2026 Lovecast Inc.）
 * `src/renderer/src/components/editor/contextual-copy/selection-copy.ts`：
 * 去掉了 Monaco 的 `IRange`，换成 CodeMirror 选区算出来的 `{startLine, endLine, endColumn}`（行、列都从 1 数）。
 */

export type LineSelection = {
  startLine: number;
  endLine: number;

  endColumn: number;
};


export function fencedCode(text: string, language = ""): string {
  let longest = 0;
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${text.replace(/\n$/, "")}\n${fence}`;
}


export function inclusiveEndLine(selection: LineSelection): number {
  if (selection.startLine === selection.endLine) return selection.endLine;
  if (selection.endColumn === 1) return selection.endLine - 1;
  return selection.endLine;
}

export function lineRange(selection: LineSelection): [number, number] {
  const end = Math.max(selection.startLine, inclusiveEndLine(selection));
  return [selection.startLine, end];
}


export function locationLabel(path: string, [start, end]: [number, number]): string {
  return start === end ? `${path}:${start}` : `${path}:${start}-${end}`;
}

const FENCE_LANGUAGE: Record<string, string> = {
  text: "",
  plaintext: "",
  typescript: "ts",
  javascript: "js",
};


export function formatSelectionReference(input: {
  path: string;
  language: string;
  selection: LineSelection;
  text: string;
}): string {
  const range = lineRange(input.selection);
  const fence = FENCE_LANGUAGE[input.language] ?? input.language;
  return `${locationLabel(input.path, range)}\n${fencedCode(input.text, fence)}`;
}


export function sliceLines(text: string, [start, end]: [number, number]): string {
  const lines = text.split("\n");
  const from = Math.max(1, Math.min(start, lines.length));
  const to = Math.max(from, Math.min(end, lines.length));
  return lines.slice(from - 1, to).join("\n");
}
