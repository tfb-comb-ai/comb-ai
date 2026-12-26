






import {
  addElement,
  addSlide,
  darken,
  deleteSlide,
  duplicateElement,
  duplicateSlide,
  moveSlide,
  newImage,
  newLine,
  newShape,
  newTextBox,
  reorderElement,
  styleParagraphs,
  styleRuns,
  updateElement,
  type Order,
} from "../vendor/what-iff/slides/deck-commands";
import {
  emptyTextBody,
  newId,
  plainText,
  type Border,
  type Deck,
  type Paragraph,
  type Run,
  type SlideElement,
  type TableCell,
  type TableElement,
} from "../vendor/what-iff/pptx/deck-model";

export type RunStyle = Partial<
  Pick<Run, "bold" | "italic" | "underline" | "strike" | "color" | "fontSize" | "fontFace">
>;
export type ParagraphStyle = Partial<Pick<Paragraph, "align" | "bullet">> & {

  bullet?: Paragraph["bullet"] | null;
};


export type NewElement =
  | { kind: "text"; text?: string; fontSize?: number; box?: Box }
  | { kind: "shape"; shape: ShapeKind; text?: string; fill?: string; box?: Box }
  | { kind: "line"; arrow?: boolean; color?: string; box?: Box }
  | { kind: "image"; src: string; width: number; height: number; box?: Box }
  | { kind: "table"; rows: number; cols: number; cells?: string[][]; box?: Box };

export type Box = { left: number; top: number; width: number; height: number };


export const SHAPE_KINDS = [
  "rect",
  "roundRect",
  "ellipse",
  "triangle",
  "diamond",
  "rightArrow",
  "chevron",
  "star5",
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

export type DeckOp =
  | {
      op: "set_text";
      slide: string;
      element: string;

      text?: string;
      paragraphs?: Paragraph[];

      cell?: [number, number];
    }
  | { op: "style_text"; slide: string; element: string; run?: RunStyle; paragraph?: ParagraphStyle }
  | {
      op: "set_geometry";
      slide: string;
      element: string;
      left?: number;
      top?: number;
      width?: number;
      height?: number;
    }
  | {
      op: "set_shape_style";
      slide: string;
      element: string;

      fill?: string | null;
      border?: Pick<Border, "color" | "width"> | null;
    }
  | { op: "add_element"; slide: string; element: NewElement }
  | { op: "duplicate_element"; slide: string; element: string }
  | { op: "delete_element"; slide: string; element: string }
  | { op: "reorder_element"; slide: string; element: string; order: Order }
  | { op: "add_slide"; after?: string }
  | { op: "duplicate_slide"; slide: string }
  | { op: "delete_slide"; slide: string }
  | { op: "move_slide"; slide: string; to: number };

export type DeckOpResult =
  | { ok: true; deck: Deck;  created?: string }
  | { ok: false; error: string };

const fail = (error: string): DeckOpResult => ({ ok: false, error });
const MAX_TEXT = 20_000;
const MAX_TABLE = 30;

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const HEX = /^#[0-9a-fA-F]{6}$/;

function findElement(deck: Deck, slideId: string, elementId: string) {
  const slide = deck.slides.find((s) => s.id === slideId);
  if (!slide) return { error: `no such slide: ${slideId}` } as const;
  const element = slide.elements.find((e) => e.id === elementId);
  if (!element) return { error: `no such element on this slide: ${elementId}` } as const;
  return { slide, element } as const;
}


export function textToParagraphs(text: string, like: Paragraph[] | undefined): Paragraph[] {
  const first = like?.[0];
  const { text: _ignored, ...style } = first?.runs[0] ?? { text: "" };
  void _ignored;
  return text.split(/\r?\n/).map((line) => ({
    align: first?.align ?? "left",
    ...(first?.bullet ? { bullet: { ...first.bullet } } : {}),
    runs: line ? [{ ...style, text: line }] : [],
  }));
}

function defaultBox(deck: Deck, width: number, height: number): Box {
  return {
    left: Math.round((deck.size.width - width) / 2),
    top: Math.round((deck.size.height - height) / 2),
    width,
    height,
  };
}

function newTable(
  rows: number,
  cols: number,
  cells: string[][] | undefined,
  box: Box,
): TableElement {
  const cell = (text: string, header: boolean): TableCell => ({
    text: {
      ...emptyTextBody([
        { align: "left", runs: text ? [{ text, fontSize: 12, bold: header || undefined }] : [] },
      ]),
      vAlign: "middle",
    },
    fill: { type: "color", color: header ? "#D9E2F3" : "#FFFFFF" },
    borders: Object.fromEntries(
      (["top", "bottom", "left", "right"] as const).map((side) => [
        side,
        { color: "#8EA9DB", width: 1, style: "solid" as const },
      ]),
    ),
    rowSpan: 1,
    colSpan: 1,
    covered: false,
  });
  return {
    id: newId("el"),
    name: "Table",
    ...box,
    rotate: 0,
    flipH: false,
    flipV: false,
    kind: "table",
    rows: Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => cell(cells?.[r]?.[c] ?? "", r === 0)),
    ),
    colWidths: Array.from({ length: cols }, () => Math.round((box.width / cols) * 100) / 100),
    rowHeights: Array.from({ length: rows }, () => Math.round((box.height / rows) * 100) / 100),
  };
}

function buildElement(deck: Deck, spec: NewElement): SlideElement | string {
  const box = spec.box;
  if (box && ![box.left, box.top, box.width, box.height].every(finite))
    return "position and size must be numbers";
  switch (spec.kind) {
    case "text": {
      const b = box ?? defaultBox(deck, Math.round(deck.size.width * 0.5), 60);
      const el = newTextBox(b.left, b.top, b.width, b.height, (spec.text ?? "").slice(0, MAX_TEXT));
      return spec.fontSize ? styleRuns(el, { fontSize: spec.fontSize }) : el;
    }
    case "shape": {
      if (!(SHAPE_KINDS as readonly string[]).includes(spec.shape))
        return `unknown shape: ${spec.shape}`;
      if (spec.fill && !HEX.test(spec.fill)) return "colour must be #RRGGBB";
      const b = box ?? defaultBox(deck, 160, 100);
      const el = newShape(spec.shape, b.left, b.top, b.width, b.height, spec.fill ?? "#4472C4");
      if (!spec.text) return el;
      return {
        ...el,
        text: {
          ...el.text!,
          paragraphs: [
            { align: "center", runs: [{ text: spec.text.slice(0, MAX_TEXT), color: "#FFFFFF" }] },
          ],
        },
      };
    }
    case "line": {
      if (spec.color && !HEX.test(spec.color)) return "colour must be #RRGGBB";
      const b = box ?? defaultBox(deck, 200, 0);
      const el = newLine(b.left, b.top, b.width, b.height, spec.color ?? "#404040");
      return spec.arrow ? { ...el, tailEnd: { type: "triangle" } } : el;
    }
    case "image": {
      if (!/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/.test(spec.src))
        return "image must be a data: URL";
      const el = newImage(spec.src, spec.width, spec.height, deck.size);
      return box ? { ...el, ...box } : el;
    }
    case "table": {
      const { rows, cols } = spec;
      if (
        !Number.isInteger(rows) ||
        !Number.isInteger(cols) ||
        rows < 1 ||
        cols < 1 ||
        rows > MAX_TABLE ||
        cols > MAX_TABLE
      )
        return `table rows and columns must be 1 to ${MAX_TABLE}`;
      return newTable(
        rows,
        cols,
        spec.cells,
        box ?? defaultBox(deck, Math.min(deck.size.width * 0.8, cols * 110), rows * 28),
      );
    }
    default:
      return "unknown element kind";
  }
}

function applyRunStyle(run: RunStyle): RunStyle | string {
  if (run.color !== undefined && !HEX.test(run.color)) return "colour must be #RRGGBB";
  if (
    run.fontSize !== undefined &&
    !(finite(run.fontSize) && run.fontSize >= 1 && run.fontSize <= 400)
  )
    return "font size must be 1 to 400 pt";
  if (run.fontFace !== undefined && !/^[\p{L}\p{N} _.,-]{1,60}$/u.test(run.fontFace))
    return "invalid font name";
  return run;
}


export function applyDeckOp(deck: Deck, op: DeckOp): DeckOpResult {
  switch (op.op) {
    case "set_text": {
      const found = findElement(deck, op.slide, op.element);
      if ("error" in found) return fail(found.error!);
      const el = found.element;
      const text = op.text ?? null;
      if (text !== null && text.length > MAX_TEXT) return fail("text too long");
      if (op.cell) {
        if (el.kind !== "table") return fail("only tables have cells");
        const [r, c] = op.cell;
        const cell = el.rows[r]?.[c];
        if (!cell || cell.covered) return fail(`no such table cell: ${r},${c}`);
        const paragraphs = op.paragraphs ?? textToParagraphs(text ?? "", cell.text.paragraphs);
        const rows = el.rows.map((row, ri) =>
          ri !== r
            ? row
            : row.map((x, ci) => (ci !== c ? x : { ...x, text: { ...x.text, paragraphs } })),
        );
        return {
          ok: true,
          deck: updateElement(deck, op.slide, op.element, { rows } as Partial<SlideElement>),
        };
      }
      if (el.kind !== "shape") return fail("this element has no text");
      const paragraphs = op.paragraphs ?? textToParagraphs(text ?? "", el.text?.paragraphs);
      return {
        ok: true,
        deck: updateElement(deck, op.slide, op.element, {
          text: { ...(el.text ?? emptyTextBody([])), paragraphs },
        } as Partial<SlideElement>),
      };
    }
    case "style_text": {
      const found = findElement(deck, op.slide, op.element);
      if ("error" in found) return fail(found.error!);
      const el = found.element;
      if (el.kind !== "shape" && el.kind !== "table") return fail("this element has no text");
      const run = op.run ? applyRunStyle(op.run) : null;
      if (typeof run === "string") return fail(run);
      const style = (e: SlideElement) => {
        let next = run ? styleRuns(e, run) : e;
        if (op.paragraph) {
          const { bullet, ...rest } = op.paragraph;
          next = styleParagraphs(next, rest);
          if (bullet !== undefined && next.kind === "shape" && next.text)
            next = {
              ...next,
              text: {
                ...next.text,
                paragraphs: next.text.paragraphs.map((p) => {
                  const { bullet: _old, ...plain } = p;
                  void _old;
                  return bullet ? { ...plain, bullet: { ...bullet } } : plain;
                }),
              },
            };
        }
        return next;
      };
      if (el.kind === "table") {

        const rows = el.rows.map((row) =>
          row.map((cell) => {
            const box = style({ ...newTextBox(0, 0, 1, 1), text: cell.text });
            return box.kind === "shape" && box.text ? { ...cell, text: box.text } : cell;
          }),
        );
        return {
          ok: true,
          deck: updateElement(deck, op.slide, op.element, { rows } as Partial<SlideElement>),
        };
      }
      if (!el.text) return fail("this element has no text");
      return { ok: true, deck: updateElement(deck, op.slide, op.element, style) };
    }
    case "set_geometry": {
      const found = findElement(deck, op.slide, op.element);
      if ("error" in found) return fail(found.error!);
      const patch: Partial<Box> = {};
      for (const key of ["left", "top", "width", "height"] as const) {
        const v = op[key];
        if (v === undefined) continue;
        if (!finite(v)) return fail("position and size must be numbers");
        if ((key === "width" || key === "height") && v < 0)
          return fail("width and height cannot be negative");
        patch[key] = Math.round(v * 100) / 100;
      }
      const el = found.element;

      if (el.kind === "table" && (patch.width !== undefined || patch.height !== undefined)) {
        const kx = (patch.width ?? el.width) / Math.max(1, el.width);
        const ky = (patch.height ?? el.height) / Math.max(1, el.height);
        return {
          ok: true,
          deck: updateElement(deck, op.slide, op.element, {
            ...patch,
            colWidths: el.colWidths.map((w) => Math.round(w * kx * 100) / 100),
            rowHeights: el.rowHeights.map((h) => Math.round(h * ky * 100) / 100),
          } as Partial<SlideElement>),
        };
      }
      return {
        ok: true,
        deck: updateElement(deck, op.slide, op.element, patch as Partial<SlideElement>),
      };
    }
    case "set_shape_style": {
      const found = findElement(deck, op.slide, op.element);
      if ("error" in found) return fail(found.error!);
      const el = found.element;
      if (el.kind !== "shape" && el.kind !== "line")
        return fail("only shapes and lines have fill and border");
      if (op.fill && !HEX.test(op.fill)) return fail("colour must be #RRGGBB");
      if (
        op.border &&
        (!HEX.test(op.border.color) ||
          !finite(op.border.width) ||
          op.border.width < 0 ||
          op.border.width > 100)
      )
        return fail("border must be #RRGGBB and 0 to 100 pt");
      return {
        ok: true,
        deck: updateElement(deck, op.slide, op.element, (e) => {
          if (e.kind === "line")
            return op.border ? { ...e, border: { ...e.border, ...op.border } } : e;
          if (e.kind !== "shape") return e;
          const next = { ...e };
          if (op.fill !== undefined) next.fill = op.fill ? { type: "color", color: op.fill } : null;
          if (op.border !== undefined)
            next.border = op.border ? { style: e.border?.style ?? "solid", ...op.border } : null;
          return next;
        }),
      };
    }
    case "add_element": {
      if (!deck.slides.some((s) => s.id === op.slide)) return fail(`no such slide: ${op.slide}`);
      const el = buildElement(deck, op.element);
      if (typeof el === "string") return fail(el);
      return { ok: true, deck: addElement(deck, op.slide, el), created: el.id };
    }
    case "duplicate_element": {
      const found = findElement(deck, op.slide, op.element);
      if ("error" in found) return fail(found.error!);

      if (found.element.kind === "chart" || found.element.kind === "group")
        return fail("charts and groups cannot be duplicated (duplicate the slide instead)");
      const out = duplicateElement(deck, op.slide, op.element);
      return out.element
        ? { ok: true, deck: out.deck, created: out.element.id }
        : fail("duplicate failed");
    }
    case "delete_element": {
      const found = findElement(deck, op.slide, op.element);
      if ("error" in found) return fail(found.error!);
      return {
        ok: true,
        deck: {
          ...deck,
          slides: deck.slides.map((s) =>
            s.id === op.slide
              ? { ...s, elements: s.elements.filter((e) => e.id !== op.element) }
              : s,
          ),
        },
      };
    }
    case "reorder_element": {
      const found = findElement(deck, op.slide, op.element);
      if ("error" in found) return fail(found.error!);
      if (!["forward", "backward", "front", "back"].includes(op.order))
        return fail("unknown order");
      return { ok: true, deck: reorderElement(deck, op.slide, op.element, op.order) };
    }
    case "add_slide": {
      const index =
        op.after === undefined
          ? deck.slides.length - 1
          : deck.slides.findIndex((s) => s.id === op.after);
      if (index < 0 && op.after !== undefined) return fail(`no such slide: ${op.after}`);
      const out = addSlide(deck, index);
      return { ok: true, deck: out.deck, created: out.slide.id };
    }
    case "duplicate_slide": {
      if (!deck.slides.some((s) => s.id === op.slide)) return fail(`no such slide: ${op.slide}`);
      const out = duplicateSlide(deck, op.slide);
      return { ok: true, deck: out.deck, created: out.slide.id };
    }
    case "delete_slide": {
      if (!deck.slides.some((s) => s.id === op.slide)) return fail(`no such slide: ${op.slide}`);
      if (deck.slides.length === 1) return fail("a deck keeps at least one slide");
      return { ok: true, deck: deleteSlide(deck, op.slide) };
    }
    case "move_slide": {
      if (!deck.slides.some((s) => s.id === op.slide)) return fail(`no such slide: ${op.slide}`);
      if (!Number.isInteger(op.to)) return fail("position must be an integer");
      return { ok: true, deck: moveSlide(deck, op.slide, op.to) };
    }
    default:
      return fail(`unknown op: ${String((op as { op?: unknown }).op)}`);
  }
}


export interface DeckSelection {

  page: number;
  slide: string;
  elements: { id: string; kind: SlideElement["kind"]; name: string; text: string }[];
}

const SUMMARY = 80;

export function elementText(el: SlideElement): string {
  if (el.kind === "shape") return plainText(el.text);
  if (el.kind === "table")
    return el.rows
      .map((row) =>
        row
          .filter((c) => !c.covered)
          .map((c) => plainText(c.text))
          .join("\t"),
      )
      .join("\n");
  if (el.kind === "group") return el.children.map(elementText).filter(Boolean).join("\n");
  if (el.kind === "chart") return el.series.map((s) => s.name).join("、");
  return "";
}

export function describeSelection(
  deck: Deck,
  slideId: string,
  elementIds: readonly string[],
): DeckSelection | null {
  const index = deck.slides.findIndex((s) => s.id === slideId);
  if (index < 0) return null;
  const slide = deck.slides[index]!;
  return {
    page: index + 1,
    slide: slideId,
    elements: elementIds
      .map((id) => slide.elements.find((e) => e.id === id))
      .filter((e): e is SlideElement => !!e)
      .map((e) => {
        const text = elementText(e).replace(/\s+/g, " ").trim();
        return {
          id: e.id,
          kind: e.kind,
          name: e.name,
          text: text.length > SUMMARY ? `${text.slice(0, SUMMARY)}…` : text,
        };
      }),
  };
}

export { darken };
