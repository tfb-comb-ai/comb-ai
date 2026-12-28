



export type ScrollMark = { path: number[]; top: number; left: number };

export function markScroll(
  root: Element,
  spots: Iterable<[Element, [number, number]]>,
): ScrollMark[] {
  const marks: ScrollMark[] = [];
  for (const [el, [top, left]] of spots) {
    if (!root.contains(el)) continue;
    const path: number[] = [];
    for (let at = el; at !== root && at.parentElement; at = at.parentElement)
      path.unshift(Array.prototype.indexOf.call(at.parentElement.children, at));
    marks.push({ path, top, left });
  }
  return marks;
}

const GIVE_UP_MS = 20_000;
const TAKE_OVER = ["wheel", "touchstart", "pointerdown", "keydown"];


export function resumeScroll(root: Element, marks: ScrollMark[]): () => void {
  let left = marks;
  const deadline = Date.now() + GIVE_UP_MS;
  const attempt = () => {
    left = left.filter((mark) => {
      const el = mark.path.reduce<Element | undefined>((at, i) => at?.children[i], root);
      if (!el || el.scrollHeight - el.clientHeight < mark.top) return true;
      if (el.scrollWidth - el.clientWidth < mark.left) return true;
      el.scrollTop = mark.top;
      el.scrollLeft = mark.left;
      return false;
    });
    if (!left.length || Date.now() > deadline) stop();
  };
  const timer = setInterval(attempt, 200);
  function stop() {
    clearInterval(timer);
    TAKE_OVER.forEach((type) => root.removeEventListener(type, stop, true));
  }
  TAKE_OVER.forEach((type) => root.addEventListener(type, stop, true));
  return stop;
}
