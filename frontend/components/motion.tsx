"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";

import { SlidingNumber } from "@/components/animate-ui/primitives/texts/sliding-number";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { cn } from "@/lib/utils";







export function PanelPush({
  depth,
  id,
  children,
}: {
  depth: number;
  id: string;
  children: ReactNode;
}) {
  const last = useRef(depth);
  const dir = depth >= last.current ? 1 : -1;
  useEffect(() => {
    last.current = depth;
  }, [depth]);
  return (
    <motion.div
      key={id}
      initial={{ opacity: 0, x: 16 * dir }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}






export function Reveal({
  open,
  className,
  children,
}: {
  open: boolean;
  className?: string;
  children: ReactNode;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
          style={{ overflow: "hidden" }}
          className={className}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}


export function RollingCount({ value }: { value: number }) {
  return usePrefersReducedMotion() ? (
    <>{value}</>
  ) : (
    <SlidingNumber number={value} className="inline-flex" />
  );
}






export function CollapseItem({
  flash = false,
  className,
  children,
}: {
  flash?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <motion.div
      layout={reduceMotion ? false : "position"}
      initial={{ opacity: 0, height: 0, overflow: "hidden" }}
      animate={{ opacity: 1, height: "auto", transitionEnd: { overflow: "visible" } }}
      exit={{ opacity: 0, height: 0, overflow: "hidden" }}
      transition={{ duration: reduceMotion ? 0 : 0.15, ease: "easeOut" }}
      className={cn("relative", className)}
    >
      {flash && !reduceMotion && (
        <motion.span
          aria-hidden
          className="bg-primary/15 pointer-events-none absolute inset-0 z-10 rounded-sm"
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 0.8, delay: 0.15, ease: "easeOut" }}
        />
      )}
      {children}
    </motion.div>
  );
}


export function useFreshKeys(keys: readonly string[]) {
  const seen = useRef<Set<string> | null>(null);
  const joined = keys.join("\0");
  useEffect(() => {
    seen.current = new Set(joined ? joined.split("\0") : []);
  }, [joined]);
  return (key: string) => !!seen.current && !seen.current.has(key);
}





export const STAGGER =
  "animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-backwards duration-200 motion-reduce:animate-none";
export const staggerDelay = (index: number) => ({
  animationDelay: `${Math.min(index, 10) * 20}ms`,
});
