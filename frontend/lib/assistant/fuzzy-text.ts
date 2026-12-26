/**
 * `replace_text` 的“近似匹配”：精确匹配找不到时，容忍行尾空白、CRLF、弯引号、各种破折号和特殊空格的写法差异。
 *
 * 流程和规整规则取自 pi（https://github.com/badlogic/pi-mono ，
 * `packages/coding-agent/src/core/tools/edit-diff.ts` 的 `normalizeForFuzzyMatch` / `fuzzyFindText`，
 * MIT，Copyright (c) 2025 Mario Zechner；许可全文见仓库根的 THIRD_PARTY_NOTICES.md）：
 * 先精确、后近似，近似里也必须恰好出现一次。和 pi 不同的地方（都是为了中文定义）：
 * - **不做 NFKC**：NFKC 会把全角标点（`，` `（` `）`）折成半角，模型写了半角就“匹配”上了中文原文；
 * - **只替换匹配到的那一段**：pi 近似命中之后用规整后的文本改写“被碰到的那几行”，对我们等于把整行里的
 *   全角标点悄悄改掉。这里规整只用来找位置（逐字符记下规整后下标 → 原文下标），写入时原文里匹配之外的字节一个都不动。
 */
export type TextMatch =
  | { kind: "one"; start: number; end: number; fuzzy: boolean }
  | { kind: "none" }
  | { kind: "many"; count: number };


type Normalized = { text: string; map: number[] };

const fold = (ch: string): string => {
  if (/[‘’‚‛]/.test(ch)) return "'";
  if (/[“”„‟]/.test(ch)) return '"';
  if (/[‐‑‒–—―−]/.test(ch)) return "-";
  if (/[  -   　]/.test(ch)) return " ";
  return ch;
};


function normalize(text: string): Normalized {
  const out: string[] = [];
  const map: number[] = [];
  let lineStart = 0;
  while (lineStart <= text.length) {
    let lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd === -1) lineEnd = text.length;
    let end = lineEnd;
    while (end > lineStart && /\s/.test(text[end - 1]!)) end -= 1;
    for (let i = lineStart; i < end; i += 1) {
      out.push(fold(text[i]!));
      map.push(i);
    }
    if (lineEnd < text.length) {
      out.push("\n");
      map.push(lineEnd);
    }
    lineStart = lineEnd + 1;
  }
  return { text: out.join(""), map };
}


function occurrences(text: string, needle: string): number[] {
  const found: number[] = [];
  for (
    let at = text.indexOf(needle);
    at !== -1 && found.length < 2;
    at = text.indexOf(needle, at + 1)
  ) {
    found.push(at);
  }
  return found;
}


export function findUnique(haystack: string, needle: string): TextMatch {
  if (needle === "") return { kind: "none" };
  const exact = occurrences(haystack, needle);
  if (exact.length === 1) {
    return { kind: "one", start: exact[0]!, end: exact[0]! + needle.length, fuzzy: false };
  }
  if (exact.length > 1) return { kind: "many", count: exact.length };

  const wanted = normalize(needle).text;
  if (wanted === "") return { kind: "none" };
  const hay = normalize(haystack);
  const near = occurrences(hay.text, wanted);
  if (near.length === 0) return { kind: "none" };
  if (near.length > 1) return { kind: "many", count: near.length };
  const first = near[0]!;
  return {
    kind: "one",
    start: hay.map[first]!,
    end: hay.map[first + wanted.length - 1]! + 1,
    fuzzy: true,
  };
}


export function insertionFor(
  haystack: string,
  match: { start: number; end: number },
  text: string,
): string {
  return haystack.slice(match.start, match.end).includes("\r\n")
    ? text.replace(/\r?\n/g, "\r\n")
    : text;
}
