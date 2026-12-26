"use client";










import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowUpToLine,
  Bold,
  Circle,
  Image as ImageIcon,
  Italic,
  LayoutTemplate,
  List,
  ListOrdered,
  Minus,
  MoveRight,
  Palette,
  PaintBucket,
  MoreHorizontal,
  Play,
  Redo2,
  Shapes,
  Square,
  Table2,
  Type,
  Underline,
  Undo2,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";

import { Copy, Plus, Trash2 } from "@/components/icons/animated";
import type { OfficeEditorHandle, OfficeEditorProps } from "@/components/office/editor-types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { fromClip, toClip, useEditorShortcuts } from "@/lib/editor-shortcuts";
import {
  importPptx,
  readLayouts,
  savePptx,
  slideLayoutsOf,
  type SlideLayout,
} from "@/lib/office/slides/deck";
import { DeckHistory } from "@/lib/office/slides/history";
import { lintDeck, type LintIssue } from "@/lib/office/slides/lint";
import {
  applyDeckOp,
  describeSelection,
  type DeckOp,
  type NewElement,
  type ShapeKind,
} from "@/lib/office/slides/ops";
import { sl } from "@/lib/office/slides/text";
import type {
  Deck,
  Paragraph,
  Slide,
  SlideElement,
} from "@/lib/office/vendor/what-iff/pptx/deck-model";
import { newId } from "@/lib/office/vendor/what-iff/pptx/deck-model";
import { domToParagraphs, paragraphsToHtml } from "@/lib/office/vendor/what-iff/slides/text-dom";
import { cn } from "@/lib/utils";

import { Present } from "./slides/present";
import {
  ElementView,
  PX_PER_PT,
  ScaledSlide,
  SLIDE_CSS,
  SlideStatic,
  slideBackground,
  type Editing,
} from "./slides/slide-view";

const FONTS = [
  "微软雅黑",
  "宋体",
  "黑体",
  "楷体",
  "Arial",
  "Calibri",
  "Times New Roman",
  "Georgia",
];
const SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 60, 72];
const PALETTE = [
  "#000000",
  "#404040",
  "#7F7F7F",
  "#BFBFBF",
  "#FFFFFF",
  "#C00000",
  "#FF0000",
  "#FFC000",
  "#FFFF00",
  "#92D050",
  "#00B050",
  "#00B0F0",
  "#0070C0",
  "#002060",
  "#7030A0",
];
const MAX_IMAGE = 10 * 1024 * 1024;
const THUMB = 152;

const TEXT_COMMIT_MS = 600;


type DevHook = {
  deck: () => Deck;
  selection: () => ReturnType<typeof describeSelection>;
  apply: (op: DeckOp) => boolean;
  lint: () => LintIssue[];
};
function expose(hook: DevHook | null) {
  if (process.env.NODE_ENV !== "production")
    (window as unknown as { __shuziSlides?: DevHook | null }).__shuziSlides = hook;
}

type Drag =
  | {
      kind: "move";
      pointer: number;
      start: { x: number; y: number };
      before: Deck;
      boxes: Map<string, { left: number; top: number }>;
      moved: boolean;
    }
  | {
      kind: "resize";
      pointer: number;
      handle: string;
      start: { x: number; y: number };
      before: Deck;
      el: SlideElement;
      moved: boolean;
    };

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;





export default function SlidesEditor(props: OfficeEditorProps) {
  if (!props.bytes) return <div className="h-full w-full" data-slot="office-editor" />;
  return <DeckEditor {...props} bytes={props.bytes} />;
}

function DeckEditor(props: OfficeEditorProps & { bytes: Uint8Array }) {
  const [deck, setDeckState] = useState<Deck | null>(null);
  const deckRef = useRef<Deck | null>(null);
  const imported = useRef<Deck | null>(null);
  const history = useRef(new DeckHistory());
  const [current, setCurrent] = useState<string>("");
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const editingRef = useRef<Editing | null>(null);
  editingRef.current = editing;
  const editorNode = useRef<HTMLDivElement | null>(null);

  const setEditorNode = useCallback((node: HTMLDivElement | null) => {
    editorNode.current = node;
  }, []);
  const lastHtml = useRef("");
  const textTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedRange = useRef<Range | null>(null);
  const [presenting, setPresenting] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const readOnly = props.readOnly;

  const [layouts, setLayouts] = useState<SlideLayout[]>([]);
  const [layoutOf, setLayoutOf] = useState<Record<string, string>>({});
  const relayout = useRef<Record<string, string>>({});
  const [relayouted, setRelayouted] = useState(false);

  const setDeck = useCallback((next: Deck) => {
    deckRef.current = next;
    setDeckState(next);
  }, []);


  useEffect(() => {
    let disposed = false;
    (async () => {
      try {
        const out = await importPptx(props.bytes, props.name);
        if (disposed) return;
        imported.current = out.deck;
        setDeck(out.deck);
        setCurrent(out.deck.slides[0]?.id ?? "");
        props.onReady(out.report);
        const [all, used] = await Promise.all([
          readLayouts(props.bytes),
          slideLayoutsOf(props.bytes),
        ]);
        if (disposed) return;
        setLayouts(all);
        setLayoutOf(used);
      } catch (error) {
        if (!disposed) props.onError(error instanceof Error ? error : new Error(String(error)));
      }
    })();
    return () => {
      disposed = true;
      if (textTimer.current) clearTimeout(textTimer.current);
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const commit = useCallback(
    (next: Deck, opts: { before?: Deck; key?: string } = {}) => {
      const before = opts.before ?? deckRef.current;
      if (!before || next === before) return;
      history.current.push(before, opts.key);
      setDeck(next);
      setTick((n) => n + 1);
      latest.current.onChange();
    },
    [setDeck],
  );

  const run = useCallback(
    (op: DeckOp, key?: string): string | null | false => {
      const now = deckRef.current;
      if (!now || latest.current.readOnly) return false;
      const out = applyDeckOp(now, op);
      if (!out.ok) {
        console.warn("[slides] op rejected", op.op, out.error);
        return false;
      }
      commit(out.deck, { before: now, key });
      return out.created ?? null;
    },
    [commit],
  );


  const readEditor = (): Paragraph[] | null => {
    const node = editorNode.current;
    if (!node || node.innerHTML === lastHtml.current) return null;
    lastHtml.current = node.innerHTML;
    return domToParagraphs(node);
  };

  const flushText = useCallback(() => {
    if (textTimer.current) clearTimeout(textTimer.current);
    textTimer.current = null;
    const edit = editingRef.current;
    const slide = currentRef.current;
    if (!edit) return;
    const paragraphs = readEditor();
    if (!paragraphs) return;
    run(
      { op: "set_text", slide, element: edit.id, paragraphs, cell: edit.cell },
      `text:${edit.id}:${edit.cell?.join() ?? ""}`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);
  const endEdit = useCallback(() => {
    if (!editingRef.current) return;
    flushText();
    editorNode.current = null;
    setEditing(null);
  }, [flushText]);

  const currentRef = useRef(current);
  currentRef.current = current;

  const startEdit = (el: SlideElement, cell?: [number, number]) => {
    if (readOnly) return;
    let paragraphs: Paragraph[] | null = null;
    if (el.kind === "shape") paragraphs = el.text?.paragraphs ?? [];
    else if (el.kind === "table" && cell) {
      const c = el.rows[cell[0]]?.[cell[1]];
      if (!c || c.covered) return;
      paragraphs = c.text.paragraphs;
    }
    if (paragraphs === null) return;
    if (el.kind === "shape" && !el.text) {

      run({ op: "set_text", slide: current, element: el.id, text: "" });
    }
    const html = paragraphsToHtml(paragraphs);
    lastHtml.current = "";
    setSelected([el.id]);
    setEditing({ id: el.id, cell, html });
  };


  useEffect(() => {
    if (!editing) return;
    const node = editorNode.current;
    if (!node) return;
    lastHtml.current = node.innerHTML;
    node.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [editing]);


  useEffect(() => {
    const onSelection = () => {
      const sel = window.getSelection();
      const node = editorNode.current;
      if (node && sel?.rangeCount && node.contains(sel.anchorNode))
        savedRange.current = sel.getRangeAt(0).cloneRange();
    };
    document.addEventListener("selectionchange", onSelection);
    return () => document.removeEventListener("selectionchange", onSelection);
  }, []);

  const restoreRange = () => {
    const node = editorNode.current;
    if (!node) return false;
    node.focus();
    const range = savedRange.current;
    if (range && node.contains(range.startContainer)) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    return true;
  };


  const execText = (command: string, value?: string) => {
    if (!restoreRange()) return false;
    document.execCommand("styleWithCSS", false, "true");
    document.execCommand(command, false, value);
    flushText();
    return true;
  };
  const execFontSize = (pt: number) => {
    if (!restoreRange()) return false;
    document.execCommand("styleWithCSS", false, "true");
    document.execCommand("fontSize", false, "7");

    for (const node of Array.from(
      editorNode.current!.querySelectorAll<HTMLElement>("[style*='xxx-large'], font[size='7']"),
    )) {
      if (node.tagName === "FONT") {
        const span = document.createElement("span");
        span.style.fontSize = `${pt}pt`;
        span.append(...Array.from(node.childNodes));
        node.replaceWith(span);
      } else node.style.fontSize = `${pt}pt`;
    }
    flushText();
    return true;
  };


  const slide = useMemo(
    () => deck?.slides.find((s) => s.id === current) ?? deck?.slides[0] ?? null,
    [deck, current],
  );
  const index = deck && slide ? deck.slides.indexOf(slide) : 0;
  const selectedEls = useMemo(
    () =>
      slide
        ? selected
            .map((id) => slide.elements.find((e) => e.id === id))
            .filter((e): e is SlideElement => !!e)
        : [],
    [slide, selected],
  );
  const single = selectedEls.length === 1 ? selectedEls[0]! : null;


  useEffect(() => {
    if (!deck) return;
    if (!deck.slides.some((s) => s.id === current)) {
      setCurrent(deck.slides[Math.min(index, deck.slides.length - 1)]?.id ?? deck.slides[0]!.id);
      setSelected([]);
      setEditing(null);
      return;
    }
    if (slide && selected.some((id) => !slide.elements.some((e) => e.id === id)))
      setSelected((ids) => ids.filter((id) => slide.elements.some((e) => e.id === id)));
  }, [deck, current, slide, selected, index]);

  const goto = (id: string) => {
    endEdit();
    setCurrent(id);
    setSelected([]);
  };


  const undo = () => {
    endEdit();
    const now = deckRef.current;
    const prev = now && history.current.undo(now);
    if (prev) {
      setDeck(prev);
      latest.current.onChange();
    }
  };
  const redo = () => {
    endEdit();
    const now = deckRef.current;
    const next = now && history.current.redo(now);
    if (next) {
      setDeck(next);
      latest.current.onChange();
    }
  };
  useEditorShortcuts(root, {
    undo: readOnly ? undefined : undo,
    redo: readOnly ? undefined : redo,
    copy: () => (selectedEls.length && !editing ? toClip("slide-elements", selectedEls) : null),
    paste: (text) => {
      const els = fromClip<SlideElement[]>(text, "slide-elements");
      if (!els || readOnly || !deckRef.current || !slide) return false;
      let next = deckRef.current;
      const ids: string[] = [];
      for (const el of els) {
        if (el.kind === "chart" || el.kind === "group") continue;

        const { sourceId: _s, ...rest } = el as SlideElement & { sourceId?: string };
        void _s;
        const copy = {
          ...rest,
          id: newId("el"),
          left: el.left + 12,
          top: el.top + 12,
        } as SlideElement;
        next = {
          ...next,
          slides: next.slides.map((s) =>
            s.id === slide.id ? { ...s, elements: [...s.elements, copy] } : s,
          ),
        };
        ids.push(copy.id);
      }
      if (!ids.length) return false;
      commit(next);
      setSelected(ids);
      return true;
    },
  });


  const viewport = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const measure = () => setBox({ w: node.clientWidth, h: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [deck === null]); // eslint-disable-line react-hooks/exhaustive-deps
  const scale = deck
    ? Math.max(
        0.05,
        Math.min(
          (box.w - 48) / (deck.size.width * PX_PER_PT),
          (box.h - 48) / (deck.size.height * PX_PER_PT),
        ),
      )
    : 1;
  const ptOf = (clientX: number, clientY: number) => {
    const rect = stage.current!.getBoundingClientRect();
    const k = scale * PX_PER_PT;
    return { x: (clientX - rect.left) / k, y: (clientY - rect.top) / k };
  };


  const drag = useRef<Drag | null>(null);
  const onElementDown = (event: ReactPointerEvent, el: SlideElement) => {
    if (event.button !== 0) return;
    if (editing?.id === el.id) return;
    event.stopPropagation();
    endEdit();
    let ids = selected;
    if (event.shiftKey)
      ids = selected.includes(el.id) ? selected.filter((id) => id !== el.id) : [...selected, el.id];
    else if (!selected.includes(el.id)) ids = [el.id];
    setSelected(ids);
    root.current?.focus({ preventScroll: true });
    if (readOnly || !slide || !deckRef.current || !ids.includes(el.id)) return;
    const boxes = new Map<string, { left: number; top: number }>();
    for (const id of ids) {
      const e = slide.elements.find((x) => x.id === id);
      if (e) boxes.set(id, { left: e.left, top: e.top });
    }
    drag.current = {
      kind: "move",
      pointer: event.pointerId,
      start: ptOf(event.clientX, event.clientY),
      before: deckRef.current,
      boxes,
      moved: false,
    };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  };
  const onHandleDown = (event: ReactPointerEvent, handle: string) => {
    if (event.button !== 0 || !single || !deckRef.current) return;
    event.stopPropagation();
    endEdit();
    drag.current = {
      kind: "resize",
      pointer: event.pointerId,
      handle,
      start: ptOf(event.clientX, event.clientY),
      before: deckRef.current,
      el: single,
      moved: false,
    };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId || !slide) return;
    const p = ptOf(event.clientX, event.clientY);
    const dx = p.x - d.start.x;
    const dy = p.y - d.start.y;
    if (!d.moved && Math.hypot(dx, dy) * scale * PX_PER_PT < 3) return;
    d.moved = true;
    let next = d.before;
    if (d.kind === "move") {
      for (const [id, b] of d.boxes) {
        const out = applyDeckOp(next, {
          op: "set_geometry",
          slide: slide.id,
          element: id,
          left: b.left + dx,
          top: b.top + dy,
        });
        if (out.ok) next = out.deck;
      }
    } else {
      const g = resized(d.el, d.handle, dx, dy, event.shiftKey);
      const out = applyDeckOp(next, {
        op: "set_geometry",
        slide: slide.id,
        element: d.el.id,
        ...g,
      });
      if (out.ok) next = out.deck;
    }
    setDeck(next);
  };
  const onPointerUp = (event: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    drag.current = null;
    if (d.moved && deckRef.current && deckRef.current !== d.before) {
      history.current.push(d.before);
      setTick((n) => n + 1);
      latest.current.onChange();
    }
  };


  const actions = useRef<Actions>(null!);
  actions.current = {
    down: onElementDown,
    doubleClick: (event, el) => {
      if (readOnly) return;
      if (el.kind === "table") {
        const cell = (event.target as HTMLElement)
          .closest("[data-cell]")
          ?.getAttribute("data-cell");
        const [r, c] = (cell ?? "0,0").split(",").map(Number);
        startEdit(el, [r!, c!]);
      } else startEdit(el);
    },
    editorRef: setEditorNode,
    input: () => {
      if (textTimer.current) clearTimeout(textTimer.current);
      textTimer.current = setTimeout(flushText, TEXT_COMMIT_MS);
      latest.current.onChange();
    },
  };


  const onKeyDown = (event: React.KeyboardEvent) => {

    if (!root.current?.contains(event.target as Node)) return;
    if (editing) {
      if (event.key === "Escape") {
        event.preventDefault();
        endEdit();
        root.current?.focus({ preventScroll: true });
      }
      return;
    }
    if ((event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]"))
      return;
    if (!slide) return;
    const mod = event.metaKey || event.ctrlKey;
    if (event.key === "Escape") {
      setSelected([]);
      return;
    }
    if (readOnly) return;
    if ((event.key === "Delete" || event.key === "Backspace") && selectedEls.length) {
      event.preventDefault();
      let next = deckRef.current!;
      for (const el of selectedEls) {
        const out = applyDeckOp(next, { op: "delete_element", slide: slide.id, element: el.id });
        if (out.ok) next = out.deck;
      }
      commit(next);
      setSelected([]);
      return;
    }
    if (event.key.startsWith("Arrow") && selectedEls.length) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
      const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      let next = deckRef.current!;
      for (const el of selectedEls) {
        const out = applyDeckOp(next, {
          op: "set_geometry",
          slide: slide.id,
          element: el.id,
          left: el.left + dx,
          top: el.top + dy,
        });
        if (out.ok) next = out.deck;
      }
      commit(next, { key: `nudge:${selected.join()}` });
      return;
    }
    if ((event.key === "Enter" || event.key === "F2") && single) {
      event.preventDefault();
      startEdit(single, single.kind === "table" ? [0, 0] : undefined);
      return;
    }
    if (mod && event.key.toLowerCase() === "d" && single) {
      event.preventDefault();
      const created = run({ op: "duplicate_element", slide: slide.id, element: single.id });
      if (created) setSelected([created]);
    }
  };


  useImperativeHandle(props.handle, (): OfficeEditorHandle => ({
    save: async () => {
      flushText();
      if (!deckRef.current || !imported.current) throw new Error("editor not ready");
      const out = await savePptx({
        original: latest.current.bytes,
        imported: imported.current,
        current: deckRef.current,
        layouts: relayout.current,
      });
      return { bytes: out.bytes, savedAs: out.savedAs, report: out.report };
    },
    csv: () => null,
    printHtml: (title: string) => (deckRef.current ? printHtml(title, deckRef.current) : ""),

    show: ({ target }) => {
      const slide = deckRef.current?.slides.find((s) => s.id === target.slide);
      if (!slide) throw new Error(`no such slide: ${target.slide}`);
      if (target.element && !slide.elements.some((e) => e.id === target.element))
        throw new Error(`no such element: ${target.element}`);
      goto(slide.id);
      if (target.element) setSelected([target.element]);
    },
    selection: () => {
      const sel = deckRef.current
        ? describeSelection(deckRef.current, currentRef.current, selectedRef.current)
        : null;
      if (!sel) return null;
      return {
        format: "pptx",
        slide: sel.slide,
        page: sel.page,
        elements: sel.elements.map((e) => e.id),
        text: sel.elements
          .map((e) => e.text)
          .filter(Boolean)
          .join(" / "),
      };
    },
  }));

  useEffect(() => {
    expose({
      deck: () => deckRef.current!,
      selection: () =>
        deckRef.current
          ? describeSelection(deckRef.current, currentRef.current, selectedRef.current)
          : null,
      apply: (op) => run(op) !== false,
      lint: () => (deckRef.current ? lintDeck(deckRef.current) : []),
    });
    return () => expose(null);
  }, [run]);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;


  const insert = (element: NewElement) => {
    if (!slide) return;
    endEdit();
    const created = run({ op: "add_element", slide: slide.id, element });
    if (created) {
      setSelected([created]);
      root.current?.focus({ preventScroll: true });
    }
  };
  const imageInput = useRef<HTMLInputElement>(null);
  const insertImage = (file: File) => {
    if (file.size > MAX_IMAGE) {
      toast.error(sl.imageTooBig());
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const src = String(reader.result);
      const img = new Image();
      img.onload = () =>
        insert({ kind: "image", src, width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => toast.error(sl.imageUnreadable());
      img.src = src;
    };
    reader.readAsDataURL(file);
  };


  const textTargets = selectedEls.filter((e) => e.kind === "shape" || e.kind === "table");
  const styleRun = (run_: Parameters<typeof styleAll>[0], exec?: () => boolean) => {
    if (editing && exec?.()) return;
    styleAll(run_);
  };
  const styleAll = (style: {
    run?: Record<string, unknown>;
    paragraph?: Record<string, unknown>;
  }) => {
    if (!slide || !textTargets.length) return;
    let next = deckRef.current!;
    for (const el of textTargets) {
      const out = applyDeckOp(next, {
        op: "style_text",
        slide: slide.id,
        element: el.id,
        ...(style as object),
      } as DeckOp);
      if (out.ok) next = out.deck;
    }
    commit(next);
  };
  const firstRun = (() => {
    const el = single;
    if (!el) return null;
    const ps =
      el.kind === "shape"
        ? el.text?.paragraphs
        : el.kind === "table"
          ? el.rows[0]?.[0]?.text.paragraphs
          : undefined;
    return { p: ps?.[0], r: ps?.[0]?.runs[0] };
  })();

  const lint = useMemo(() => (deck ? lintDeck(deck) : []), [deck]);

  if (!deck || !slide)
    return <div className="h-full" data-slot="slides-editor" data-ready="false" />;

  const canText = textTargets.length > 0;
  const shapeTargets = selectedEls.filter((e) => e.kind === "shape" || e.kind === "line");
  const k = scale * PX_PER_PT;
  const handleSize = 8 / k;

  return (
    <div
      ref={root}
      tabIndex={-1}
      className="flex h-full min-h-0 flex-col outline-none"
      data-slot="slides-editor"
      data-ready="true"
      onKeyDown={onKeyDown}
    >
      <style>{SLIDE_CSS}</style>



      <div
        className="@container/slidebar flex items-center gap-0.5 border-b px-2 py-1"
        data-slot="slides-toolbar"
        onMouseDown={(event) => {
          if ((event.target as HTMLElement).closest("button")) event.preventDefault();
        }}
      >
        <div
          className="flex min-w-0 flex-1 [scrollbar-width:none] items-center gap-0.5 overflow-x-auto"
          data-slot="slides-tools"
        >
          <Tool
            label={sl.undo()}
            disabled={readOnly || !history.current.canUndo}
            onClick={undo}
            action="undo"
          >
            <Undo2 />
          </Tool>
          <Tool
            label={sl.redo()}
            disabled={readOnly || !history.current.canRedo}
            onClick={redo}
            action="redo"
          >
            <Redo2 />
          </Tool>
          <Sep />
          <Tool
            label={sl.insertText()}
            disabled={readOnly}
            onClick={() => insert({ kind: "text", text: sl.newTextBox() })}
            action="insert-text"
          >
            <Type />
          </Tool>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={readOnly}
                aria-label={sl.insertShape()}
                title={sl.insertShape()}
                data-action="insert-shape"
              >
                <Shapes />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {(
                [
                  ["rect", sl.rect(), <Square key="i" />],
                  ["roundRect", sl.roundRect(), <Square key="i" className="rounded" />],
                  ["ellipse", sl.ellipse(), <Circle key="i" />],
                ] as [ShapeKind, string, ReactNode][]
              ).map(([shape, label, icon]) => (
                <DropdownMenuItem
                  key={shape}
                  data-action={`insert-${shape}`}
                  onSelect={() => insert({ kind: "shape", shape })}
                >
                  {icon} {label}
                </DropdownMenuItem>
              ))}
              {(
                [
                  ["triangle", sl.triangle()],
                  ["diamond", sl.diamond()],
                  ["rightArrow", sl.blockArrow()],
                  ["chevron", sl.chevron()],
                  ["star5", sl.star()],
                ] as [ShapeKind, string][]
              ).map(([shape, label]) => (
                <DropdownMenuItem
                  key={shape}
                  data-action={`insert-${shape}`}
                  onSelect={() => insert({ kind: "shape", shape })}
                >
                  <Shapes /> {label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem data-action="insert-line" onSelect={() => insert({ kind: "line" })}>
                <Minus /> {sl.line()}
              </DropdownMenuItem>
              <DropdownMenuItem
                data-action="insert-arrow"
                onSelect={() => insert({ kind: "line", arrow: true })}
              >
                <MoveRight /> {sl.arrow()}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Tool
            label={sl.insertImage()}
            disabled={readOnly}
            onClick={() => imageInput.current?.click()}
            action="insert-image"
          >
            <ImageIcon />
          </Tool>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={readOnly}
                aria-label={sl.insertTable()}
                title={sl.insertTable()}
                data-action="insert-table"
              >
                <Table2 />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {[
                [2, 2],
                [3, 3],
                [4, 3],
                [5, 4],
                [6, 5],
              ].map(([rows, cols]) => (
                <DropdownMenuItem
                  key={`${rows}x${cols}`}
                  data-action={`insert-table-${rows}x${cols}`}
                  onSelect={() => insert({ kind: "table", rows: rows!, cols: cols! })}
                >
                  <Table2 /> {rows} × {cols}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <input
            ref={imageInput}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) insertImage(file);
            }}
          />
          <Sep />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 w-24 justify-start truncate px-2 text-xs"
                disabled={readOnly || !canText}
                title={sl.font()}
                data-action="font-face"
              >
                {firstRun?.r?.fontFace ?? sl.font()}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              onCloseAutoFocus={(e) => editing && e.preventDefault()}
            >
              {FONTS.map((font) => (
                <DropdownMenuItem
                  key={font}
                  style={{ fontFamily: font }}
                  onSelect={() =>
                    styleRun({ run: { fontFace: font } }, () => execText("fontName", font))
                  }
                >
                  {font}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 w-12 px-2 text-xs tabular-nums"
                disabled={readOnly || !canText}
                title={sl.fontSize()}
                data-action="font-size"
              >
                {firstRun?.r?.fontSize ?? 18}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="max-h-72 overflow-y-auto"
              onCloseAutoFocus={(e) => editing && e.preventDefault()}
            >
              {SIZES.map((size) => (
                <DropdownMenuItem
                  key={size}
                  data-size={size}
                  onSelect={() => styleRun({ run: { fontSize: size } }, () => execFontSize(size))}
                >
                  {size}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Tool
            label={sl.bold()}
            disabled={readOnly || !canText}
            pressed={!!firstRun?.r?.bold}
            onClick={() => styleRun({ run: { bold: !firstRun?.r?.bold } }, () => execText("bold"))}
            action="bold"
          >
            <Bold />
          </Tool>
          <Tool
            label={sl.italic()}
            disabled={readOnly || !canText}
            pressed={!!firstRun?.r?.italic}
            onClick={() =>
              styleRun({ run: { italic: !firstRun?.r?.italic } }, () => execText("italic"))
            }
            action="italic"
          >
            <Italic />
          </Tool>
          <Tool
            label={sl.underline()}
            disabled={readOnly || !canText}
            pressed={!!firstRun?.r?.underline}
            onClick={() =>
              styleRun({ run: { underline: !firstRun?.r?.underline } }, () => execText("underline"))
            }
            action="underline"
          >
            <Underline />
          </Tool>
          <ColorPicker
            label={sl.textColor()}
            icon={<Palette />}
            disabled={readOnly || !canText}
            theme={deck.themeColors}
            action="text-color"
            keepFocus={!!editing}
            onPick={(color) =>
              color && styleRun({ run: { color } }, () => execText("foreColor", color))
            }
          />
          <Sep />
          {(
            [
              ["left", sl.alignLeft(), <AlignLeft key="i" />, "justifyLeft"],
              ["center", sl.alignCenter(), <AlignCenter key="i" />, "justifyCenter"],
              ["right", sl.alignRight(), <AlignRight key="i" />, "justifyRight"],
              ["justify", sl.alignJustify(), <AlignJustify key="i" />, "justifyFull"],
            ] as const
          ).map(([align, label, icon, command]) => (
            <Tool
              key={align}
              label={label}
              disabled={readOnly || !canText}
              pressed={firstRun?.p?.align === align}
              onClick={() => styleRun({ paragraph: { align } }, () => execText(command))}
              action={`align-${align}`}
            >
              {icon}
            </Tool>
          ))}
          <Tool
            label={sl.bullets()}
            disabled={readOnly || !canText}
            pressed={firstRun?.p?.bullet?.type === "bullet"}
            onClick={() =>
              styleRun(
                {
                  paragraph: {
                    bullet:
                      firstRun?.p?.bullet?.type === "bullet" ? null : { type: "bullet", level: 0 },
                  },
                },
                () => execText("insertUnorderedList"),
              )
            }
            action="bullets"
          >
            <List />
          </Tool>
          <Tool
            label={sl.numbering()}
            disabled={readOnly || !canText}
            pressed={firstRun?.p?.bullet?.type === "number"}
            onClick={() =>
              styleRun(
                {
                  paragraph: {
                    bullet:
                      firstRun?.p?.bullet?.type === "number"
                        ? null
                        : { type: "number", numberType: "arabicPeriod", level: 0 },
                  },
                },
                () => execText("insertOrderedList"),
              )
            }
            action="numbering"
          >
            <ListOrdered />
          </Tool>
          <Sep />
          <ColorPicker
            label={sl.fillColor()}
            icon={<PaintBucket />}
            disabled={readOnly || !shapeTargets.some((e) => e.kind === "shape")}
            theme={deck.themeColors}
            allowNone
            action="fill-color"
            onPick={(color) => {
              let next = deckRef.current!;
              for (const el of shapeTargets) {
                if (el.kind !== "shape") continue;
                const out = applyDeckOp(next, {
                  op: "set_shape_style",
                  slide: slide.id,
                  element: el.id,
                  fill: color,
                });
                if (out.ok) next = out.deck;
              }
              commit(next);
            }}
          />
          <Tool
            label={sl.bringToFront()}
            disabled={readOnly || !single}
            onClick={() =>
              single &&
              run({ op: "reorder_element", slide: slide.id, element: single.id, order: "front" })
            }
            action="front"
          >
            <ArrowUpToLine />
          </Tool>
          <Tool
            label={sl.sendToBack()}
            disabled={readOnly || !single}
            onClick={() =>
              single &&
              run({ op: "reorder_element", slide: slide.id, element: single.id, order: "back" })
            }
            action="back"
          >
            <ArrowDownToLine />
          </Tool>
          <Tool
            label={sl.duplicate()}
            disabled={readOnly || !single || single.kind === "chart" || single.kind === "group"}
            onClick={() => {
              const created =
                single && run({ op: "duplicate_element", slide: slide.id, element: single.id });
              if (created) setSelected([created]);
            }}
            action="duplicate"
          >
            <Copy />
          </Tool>
          <Tool
            label={sl.deleteElement()}
            disabled={readOnly || !selectedEls.length}
            onClick={() => {
              let next = deckRef.current!;
              for (const el of selectedEls) {
                const out = applyDeckOp(next, {
                  op: "delete_element",
                  slide: slide.id,
                  element: el.id,
                });
                if (out.ok) next = out.deck;
              }
              commit(next);
              setSelected([]);
            }}
            action="delete"
          >
            <Trash2 />
          </Tool>
        </div>
        <LintMenu
          issues={lint}
          deck={deck}
          onPick={(issue) => {
            goto(issue.slide);
            setSelected(issue.elements);
          }}
        />
        {layouts.length && !readOnly ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 shrink-0 gap-1 px-2 text-xs"
                title={relayouted ? sl.layoutNote() : sl.layout()}
                data-action="slides-layout"
              >
                <LayoutTemplate className="size-3.5" /> {sl.layout()}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 overflow-auto">
              {(() => {
                const slide = deck.slides.find((x) => x.id === current);
                const now = slide
                  ? (relayout.current[slide.id] ??
                    (slide.sourcePath ? layoutOf[slide.sourcePath] : ""))
                  : "";
                return layouts.map((layout) => (
                  <DropdownMenuItem
                    key={layout.path}
                    disabled={!slide?.sourcePath}
                    data-layout={layout.name}
                    onSelect={() => {
                      if (!slide?.sourcePath || layout.path === now) return;
                      relayout.current = { ...relayout.current, [slide.id]: layout.path };
                      setRelayouted(true);
                      setTick((n) => n + 1);
                      latest.current.onChange();
                    }}
                  >
                    <span className="w-3">{layout.path === now ? "✓" : ""}</span>
                    {layout.name}
                  </DropdownMenuItem>
                ));
              })()}
              <p className="text-muted-foreground max-w-64 px-2 py-1 text-xs">{sl.layoutNote()}</p>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 shrink-0 gap-1 px-2 text-xs @max-[520px]/slidebar:hidden"
          data-action="present"
          onClick={() => {
            endEdit();
            setPresenting(index);
          }}
        >
          <Play className="size-3.5" /> {sl.present()}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7 shrink-0 @min-[520px]/slidebar:hidden"
              aria-label={sl.more()}
              title={sl.more()}
              data-action="slides-more"
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              data-action="present-menu"
              onSelect={() => {
                endEdit();
                setPresenting(index);
              }}
            >
              <Play className="size-3.5" /> {sl.present()}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex min-h-0 flex-1">
        <Thumbnails
          deck={deck}
          current={slide.id}
          readOnly={readOnly}
          onPick={goto}
          onAdd={() => {
            const created = run({ op: "add_slide", after: slide.id });
            if (created) goto(created);
          }}
          onDuplicate={(id) => {
            const created = run({ op: "duplicate_slide", slide: id });
            if (created) goto(created);
          }}
          onDelete={(id) => run({ op: "delete_slide", slide: id })}
          onMove={(id, to) => run({ op: "move_slide", slide: id, to })}
        />
        <div
          ref={viewport}
          className="bg-muted/40 relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-auto"
          data-slot="slides-viewport"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) {
              endEdit();
              setSelected([]);
            }
          }}
        >
          <div
            style={{ width: deck.size.width * k, height: deck.size.height * k, flex: "none" }}
            className="shadow-md"
          >
            <div
              ref={stage}
              style={{
                transform: `scale(${scale})`,
                transformOrigin: "0 0",
                width: `${deck.size.width}pt`,
                height: `${deck.size.height}pt`,
                position: "relative",
              }}
              data-slot="slides-stage"
              data-page={index + 1}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onClickCapture={(event) => {

                if ((event.target as HTMLElement).closest("a")) event.preventDefault();
              }}
            >
              <div
                className="sz-slide"
                style={{
                  width: `${deck.size.width}pt`,
                  height: `${deck.size.height}pt`,
                  ...slideBackground(slide),
                }}
                onPointerDown={(event) => {
                  if (
                    event.target === event.currentTarget ||
                    !(event.target as HTMLElement).closest("[data-element]")
                  ) {
                    endEdit();
                    setSelected([]);
                  }
                }}
              >
                {slide.layoutElements.map((el) => (
                  <ElementView key={el.id} el={el} />
                ))}
                {slide.elements.map((el) => (
                  <Interactive
                    key={el.id}
                    el={el}
                    editing={editing?.id === el.id ? editing : null}
                    actions={actions}
                  />
                ))}
              </div>

              {selectedEls.map((el) => (
                <div
                  key={el.id}
                  className="pointer-events-none absolute"
                  data-selected={el.id}
                  style={{
                    left: `${el.left}pt`,
                    top: `${el.top}pt`,
                    width: `${el.width}pt`,
                    height: `${el.height}pt`,
                    outline: `${1.5 / k}pt solid #2563eb`,
                    outlineOffset: `${1 / k}pt`,
                    transform: el.rotate ? `rotate(${el.rotate}deg)` : undefined,
                  }}
                >
                  {single?.id === el.id && !editing && !readOnly
                    ? HANDLES.map((h) => (
                        <div
                          key={h}
                          data-handle={h}
                          className="pointer-events-auto absolute rounded-[1px] border border-blue-600 bg-white"
                          style={{
                            width: `${handleSize}pt`,
                            height: `${handleSize}pt`,
                            left: h.includes("w")
                              ? `${-handleSize / 2}pt`
                              : h.includes("e")
                                ? `calc(100% - ${handleSize / 2}pt)`
                                : `calc(50% - ${handleSize / 2}pt)`,
                            top: h.includes("n")
                              ? `${-handleSize / 2}pt`
                              : h.includes("s")
                                ? `calc(100% - ${handleSize / 2}pt)`
                                : `calc(50% - ${handleSize / 2}pt)`,
                            cursor: `${h}-resize`,
                          }}
                          onPointerDown={(event) => onHandleDown(event, h)}
                        />
                      ))
                    : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      {presenting !== null ? (
        <Present
          deck={deck}
          start={presenting}
          onClose={(at) => {
            setPresenting(null);
            const id = deck.slides[at]?.id;
            if (id) goto(id);
            root.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </div>
  );
}


export function resized(
  el: SlideElement,
  handle: string,
  dx: number,
  dy: number,
  keepRatio: boolean,
) {
  let { left, top, width, height } = el;
  const min = el.kind === "line" ? 0 : 4;
  if (handle.includes("e")) width = el.width + dx;
  if (handle.includes("w")) width = el.width - dx;
  if (handle.includes("s")) height = el.height + dy;
  if (handle.includes("n")) height = el.height - dy;
  if (keepRatio && el.width > 0 && el.height > 0) {
    const ratio = el.width / el.height;
    if (handle === "n" || handle === "s") width = height * ratio;
    else if (handle === "e" || handle === "w") height = width / ratio;
    else if (Math.abs(width / el.width) > Math.abs(height / el.height)) height = width / ratio;
    else width = height * ratio;
  }
  width = Math.max(min, width);
  height = Math.max(min, height);
  if (handle.includes("w")) left = el.left + el.width - width;
  if (handle.includes("n")) top = el.top + el.height - height;
  if (keepRatio && (handle === "n" || handle === "s")) left = el.left + (el.width - width) / 2;
  if (keepRatio && (handle === "e" || handle === "w")) top = el.top + (el.height - height) / 2;
  return { left, top, width, height };
}

type Actions = {
  down: (event: ReactPointerEvent, el: SlideElement) => void;
  doubleClick: (event: React.MouseEvent, el: SlideElement) => void;
  editorRef: (node: HTMLDivElement | null) => void;
  input: () => void;
};

const Interactive = memo(function Interactive({
  el,
  editing,
  actions,
}: {
  el: SlideElement;
  editing: Editing | null;
  actions: React.RefObject<Actions>;
}) {
  const hooks = useMemo(
    () => ({
      editing,
      editorRef: (node: HTMLDivElement | null) => actions.current.editorRef(node),
      onInput: () => actions.current.input(),
    }),
    [editing, actions],
  );
  return (
    <div
      onPointerDown={(event) => actions.current.down(event, el)}
      onDoubleClick={(event) => actions.current.doubleClick(event, el)}
      style={{ display: "contents" }}
      data-element-host={el.id}
    >
      <ElementView el={el} interactive hooks={hooks} />
    </div>
  );
});

function Tool({
  label,
  children,
  onClick,
  disabled,
  pressed,
  action,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  action: string;
}) {
  return (
    <Button
      type="button"
      size="icon-sm"
      variant={pressed ? "secondary" : "ghost"}
      aria-label={label}
      title={label}
      aria-pressed={pressed === undefined ? undefined : pressed}
      disabled={disabled}
      onClick={onClick}
      data-action={action}
    >
      {children}
    </Button>
  );
}

const Sep = () => <div className="bg-border mx-1 h-4 w-px" />;

function ColorPicker({
  label,
  icon,
  disabled,
  theme,
  allowNone,
  action,
  keepFocus,
  onPick,
}: {
  label: string;
  icon: ReactNode;
  disabled: boolean;
  theme: string[];
  allowNone?: boolean;
  action: string;
  keepFocus?: boolean;
  onPick: (color: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const colors = [
    ...new Set([
      ...theme.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).map((c) => c.toUpperCase()),
      ...PALETTE,
    ]),
  ];
  const pick = (color: string | null) => {
    setOpen(false);
    onPick(color);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          disabled={disabled}
          aria-label={label}
          title={label}
          data-action={action}
        >
          {icon}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto p-2"
        onOpenAutoFocus={(e) => keepFocus && e.preventDefault()}
        onCloseAutoFocus={(e) => keepFocus && e.preventDefault()}
        onMouseDown={(e) => keepFocus && e.preventDefault()}
      >
        <div className="grid grid-cols-5 gap-1">
          {colors.slice(0, 25).map((color) => (
            <button
              key={color}
              type="button"
              className="size-6 rounded-sm border"
              style={{ backgroundColor: color }}
              aria-label={color}
              title={color}
              data-color={color}
              onClick={() => pick(color)}
            />
          ))}
        </div>
        {allowNone ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="mt-1 w-full text-xs"
            onClick={() => pick(null)}
          >
            {sl.noFill()}
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function LintMenu({
  issues,
  deck,
  onPick,
}: {
  issues: LintIssue[];
  deck: Deck;
  onPick: (issue: LintIssue) => void;
}) {
  if (!issues.length) return null;
  const label = (issue: LintIssue) =>
    issue.kind === "off_slide"
      ? sl.lintOffSlide()
      : issue.kind === "text_overflow"
        ? sl.lintOverflow()
        : sl.lintOverlap();
  const name = (issue: LintIssue) =>
    issue.elements
      .map(
        (id) =>
          deck.slides.find((s) => s.id === issue.slide)?.elements.find((e) => e.id === id)?.name ??
          id,
      )
      .join(" / ");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-amber-700 dark:text-amber-300"
          data-action="lint"
          data-count={issues.length}
        >
          {sl.lintCount(issues.length)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
        {issues.slice(0, 50).map((issue, i) => (
          <DropdownMenuItem key={i} className="text-xs" onSelect={() => onPick(issue)}>
            {sl.lintItem(issue.page, label(issue), name(issue))}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const Thumbnail = memo(function Thumbnail({
  deck,
  slide,
  page,
  active,
}: {
  deck: Pick<Deck, "size">;
  slide: Slide;
  page: number;
  active: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-sm border-2 bg-white",
        active ? "border-blue-600" : "border-transparent",
      )}
    >
      <div className="pointer-events-none" aria-hidden>
        <ScaledSlide deck={deck} slide={slide} width={THUMB} />
      </div>
      <span className="sr-only">{sl.page(page)}</span>
    </div>
  );
});

function Thumbnails({
  deck,
  current,
  readOnly,
  onPick,
  onAdd,
  onDuplicate,
  onDelete,
  onMove,
}: {
  deck: Deck;
  current: string;
  readOnly: boolean;
  onPick: (id: string) => void;
  onAdd: () => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, to: number) => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const size = useMemo(
    () => ({ size: { width: deck.size.width, height: deck.size.height } }),
    [deck.size.width, deck.size.height],
  );
  return (
    <div className="flex w-[188px] shrink-0 flex-col border-r" data-slot="slides-thumbnails">
      <div className="flex items-center gap-0.5 border-b px-2 py-1">
        <span className="text-muted-foreground flex-1 text-xs tabular-nums">
          {deck.slides.findIndex((s) => s.id === current) + 1} / {deck.slides.length}
        </span>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={readOnly}
          aria-label={sl.addSlide()}
          title={sl.addSlide()}
          onClick={onAdd}
          data-action="add-slide"
        >
          <Plus />
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={readOnly}
          aria-label={sl.duplicateSlide()}
          title={sl.duplicateSlide()}
          onClick={() => onDuplicate(current)}
          data-action="duplicate-slide"
        >
          <Copy />
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={readOnly || deck.slides.length <= 1}
          aria-label={sl.deleteSlide()}
          title={sl.deleteSlide()}
          onClick={() => onDelete(current)}
          data-action="delete-slide"
        >
          <Trash2 />
        </Button>
      </div>
      <ol className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
        {deck.slides.map((slide, i) => (
          <li
            key={slide.id}
            className={cn(
              "relative flex gap-1.5",
              over === i &&
                dragging &&
                "before:absolute before:-top-1.5 before:right-0 before:left-4 before:h-0.5 before:bg-blue-600",
            )}
            draggable={!readOnly}
            data-thumb={slide.id}
            data-page={i + 1}
            onDragStart={(event) => {
              setDragging(slide.id);
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/x-slide", slide.id);
            }}
            onDragOver={(event) => {
              if (!dragging) return;
              event.preventDefault();
              const rect = event.currentTarget.getBoundingClientRect();
              setOver(event.clientY > rect.top + rect.height / 2 ? i + 1 : i);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
            onDrop={(event) => {
              event.preventDefault();
              const id = dragging;
              setDragging(null);
              setOver(null);
              if (!id || over === null) return;
              const from = deck.slides.findIndex((s) => s.id === id);
              const to = over > from ? over - 1 : over;
              if (to !== from) onMove(id, to);
            }}
          >
            <span className="text-muted-foreground w-3 pt-0.5 text-right text-[10px] tabular-nums">
              {i + 1}
            </span>
            <button
              type="button"
              className="focus-visible:ring-ring rounded-sm focus-visible:ring-2 focus-visible:outline-none"
              aria-label={sl.page(i + 1)}
              aria-current={slide.id === current ? "true" : undefined}
              onClick={() => onPick(slide.id)}
            >
              <Thumbnail deck={size} slide={slide} page={i + 1} active={slide.id === current} />
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}


export function printHtml(title: string, deck: Deck): string {
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() =>
    root.render(
      <>
        {deck.slides.map((slide) => (
          <div key={slide.id} className="page">
            <SlideStatic deck={deck} slide={slide} />
          </div>
        ))}
      </>,
    ),
  );
  const body = host.innerHTML;
  root.unmount();
  const esc = (text: string) =>
    text.replace(
      /[&<>"]/g,
      (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!,
    );
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:${deck.size.width}pt ${deck.size.height}pt;margin:0}
html,body{margin:0;padding:0}
.page{width:${deck.size.width}pt;height:${deck.size.height}pt;overflow:hidden;page-break-after:always;break-after:page}
${SLIDE_CSS}</style></head><body>${body}</body></html>`;
}
