"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";


const HOSTS =
  'button, a[href], [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="tab"], [role="option"], label';





export function useHostHover(
  svg: RefObject<SVGSVGElement | null>,
  enter: () => void,
  leave: () => void,
) {
  const latest = useRef({ enter, leave });
  latest.current = { enter, leave };




  const live = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    const self = svg.current;
    if (!self) return;
    const host: Element = self.closest(HOSTS) ?? self;
    const on = () => live.current && latest.current.enter();
    const off = () => live.current && latest.current.leave();

    const focus = () => host.matches(":focus-visible") && on();
    host.addEventListener("pointerenter", on);
    host.addEventListener("pointerleave", off);
    host.addEventListener("focusin", focus);
    host.addEventListener("focusout", off);
    return () => {
      host.removeEventListener("pointerenter", on);
      host.removeEventListener("pointerleave", off);
      host.removeEventListener("focusin", focus);
      host.removeEventListener("focusout", off);
    };
  }, [svg]);
}
