import type { DocDocument } from "./vendor/what-iff/docx/univer-doc-types";





const PRIVATE_USE_BULLETS: Record<string, string> = {
  "": "•",
  "": "▪",
  "": "■",
  "": "❑",
  "": "❖",
  "": "➢",
  "": "✓",
  "": "◆",
  "": "●",
};

export function displayBullet(symbol: string): string {
  if (!/[-]/.test(symbol)) return symbol;
  return [...symbol].map((ch) => PRIVATE_USE_BULLETS[ch] ?? (/[-]/.test(ch) ? "•" : ch)).join("");
}

export function fixDocxDocument(doc: DocDocument): DocDocument {
  if (!doc.lists) return doc;
  const lists = Object.fromEntries(
    Object.entries(doc.lists).map(([id, list]) => [
      id,
      {
        ...list,
        nestingLevel: list.nestingLevel.map((level) =>
          level.glyphSymbol ? { ...level, glyphSymbol: displayBullet(level.glyphSymbol) } : level,
        ),
      },
    ]),
  );
  return { ...doc, lists };
}
