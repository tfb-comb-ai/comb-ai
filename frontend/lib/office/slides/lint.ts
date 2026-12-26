










import type { Deck, Paragraph, SlideElement, TextBody } from "../vendor/what-iff/pptx/deck-model";

export type LintKind = "off_slide" | "text_overflow" | "overlap";

export interface LintIssue {
  kind: LintKind;

  page: number;
  slide: string;
  elements: string[];

  amount: number;
}

const TOLERANCE = 1;
const OVERLAP_RATIO = 0.15;
const DEFAULT_FONT = 18;
const LINE_HEIGHT = 1.2;

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;

function charWidth(ch: string, size: number): number {
  if (WIDE.test(ch)) return size;
  if (ch === " ") return size * 0.3;
  return size * 0.55;
}


export function paragraphHeight(p: Paragraph, width: number): number {
  const runs = p.runs.length ? p.runs : [{ text: "" }];
  const size = Math.max(...runs.map((r) => r.fontSize ?? DEFAULT_FONT));
  const lineHeight = size * (p.lineSpacing ?? LINE_HEIGHT);
  let lines = 1;
  let x = p.indent ?? 0;
  const avail = Math.max(1, width);
  for (const run of runs) {
    const s = run.fontSize ?? DEFAULT_FONT;
    for (const ch of run.text) {
      if (ch === "\n") {
        lines++;
        x = 0;
        continue;
      }
      const w = charWidth(ch, s);
      if (x + w > avail && x > 0) {
        lines++;
        x = 0;
      }
      x += w;
    }
  }
  return lines * lineHeight + (p.spaceBefore ?? 0) + (p.spaceAfter ?? 0);
}

export function textHeight(body: TextBody, boxWidth: number): number {
  const width = body.wrap ? boxWidth - body.inset[0] - body.inset[2] : Number.POSITIVE_INFINITY;
  return body.paragraphs.reduce((sum, p) => sum + paragraphHeight(p, width), 0);
}

const hasText = (body: TextBody | null | undefined) =>
  !!body?.paragraphs.some((p) => p.runs.some((r) => r.text.trim()));


function isContent(el: SlideElement): boolean {
  switch (el.kind) {
    case "shape":
      return hasText(el.text);
    case "image":
    case "chart":
    case "table":
      return true;
    case "group":
      return el.children.some(isContent);
    default:
      return false;
  }
}

function area(a: { width: number; height: number }) {
  return Math.max(0, a.width) * Math.max(0, a.height);
}

function intersection(a: SlideElement, b: SlideElement): number {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

export function lintDeck(deck: Deck): LintIssue[] {
  const out: LintIssue[] = [];
  const { width: W, height: H } = deck.size;
  deck.slides.forEach((slide, index) => {
    const page = index + 1;
    const els = slide.elements;
    for (const el of els) {
      const beyond = Math.max(-el.left, -el.top, el.left + el.width - W, el.top + el.height - H);
      if (beyond > TOLERANCE)
        out.push({
          kind: "off_slide",
          page,
          slide: slide.id,
          elements: [el.id],
          amount: round(beyond),
        });
      if (el.kind === "shape" && el.text && hasText(el.text) && el.text.autoFit !== "resize") {
        const need = textHeight(el.text, el.width) + el.text.inset[1] + el.text.inset[3];
        if (need - el.height > TOLERANCE)
          out.push({
            kind: "text_overflow",
            page,
            slide: slide.id,
            elements: [el.id],
            amount: round(need - el.height),
          });
      }
    }
    const content = els.filter(isContent);
    for (let i = 0; i < content.length; i++)
      for (let j = i + 1; j < content.length; j++) {
        const a = content[i]!;
        const b = content[j]!;
        const smaller = Math.min(area(a), area(b));
        if (!smaller) continue;
        const ratio = intersection(a, b) / smaller;
        if (ratio > OVERLAP_RATIO)
          out.push({
            kind: "overlap",
            page,
            slide: slide.id,
            elements: [a.id, b.id],
            amount: round(ratio),
          });
      }
  });
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;
