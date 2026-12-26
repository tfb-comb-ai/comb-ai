




export function jumpToMessage(id: string, root: ParentNode = document): boolean {
  const el = root.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
  if (!el) return false;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.animate?.(
    [
      { backgroundColor: "color-mix(in oklch, var(--primary) 18%, transparent)" },
      { backgroundColor: "transparent" },
    ],
    { duration: 1600, easing: "ease-out" },
  );
  return true;
}
