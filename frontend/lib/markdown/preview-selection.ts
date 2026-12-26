




const blockOf = (node: Node | null, root: Element): Element | null => {
  let el: Element | null = node instanceof Element ? node : (node?.parentElement ?? null);
  while (el && el !== root) {
    if (el.hasAttribute("data-source-line")) return el;
    el = el.parentElement;
  }
  return null;
};

const lineOf = (el: Element, name: string) => {
  const value = Number(el.getAttribute(name));
  return Number.isInteger(value) && value > 0 ? value : null;
};

export function selectionLines(
  selection: Pick<Selection, "anchorNode" | "focusNode" | "isCollapsed" | "toString"> | null,
  root: Element | null,
): [number, number] | null {
  if (!selection || !root || selection.isCollapsed || !selection.toString().trim()) return null;
  const { anchorNode, focusNode } = selection;
  if (!anchorNode || !focusNode || !root.contains(anchorNode) || !root.contains(focusNode))
    return null;
  const blocks = [blockOf(anchorNode, root), blockOf(focusNode, root)].filter(
    (el): el is Element => el !== null,
  );
  if (!blocks.length) return null;
  const starts = blocks.map((el) => lineOf(el, "data-source-line")).filter((n) => n !== null);
  const ends = blocks
    .map((el) => lineOf(el, "data-source-end") ?? lineOf(el, "data-source-line"))
    .filter((n) => n !== null);
  if (!starts.length || !ends.length) return null;
  return [Math.min(...starts), Math.max(...ends)];
}


export function blockForLine(root: Element, line: number): HTMLElement | null {
  let best: HTMLElement | null = null;
  for (const el of root.querySelectorAll<HTMLElement>("[data-source-line]")) {
    const start = Number(el.getAttribute("data-source-line"));
    if (start <= line) best = el;
    else break;
  }
  return best;
}


export function topVisibleLine(root: Element, scroller: Element): number | null {
  const top = scroller.getBoundingClientRect().top;
  for (const el of root.querySelectorAll<HTMLElement>("[data-source-line]")) {
    if (el.getBoundingClientRect().bottom > top + 1)
      return Number(el.getAttribute("data-source-line"));
  }
  return null;
}
