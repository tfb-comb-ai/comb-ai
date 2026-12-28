"use client";
import { useEffect, useRef, useState } from "react";

import { onKeptDropped, useKeptTabKey } from "@/components/keep-alive";








export function useDirtyWatch(
  enabled: boolean,
  check: () => Promise<boolean | null>,
  onDirtyChange: (dirty: boolean) => void,
) {
  const [dirty, setDirty] = useState(false);
  const keptKey = useKeptTabKey();
  const gone = useRef(false);
  const watched = useRef<string | null>(null);
  useEffect(() => {

    if (!keptKey || watched.current === keptKey) return;
    watched.current = keptKey;
    onKeptDropped(keptKey, () => void (gone.current = true));
  }, [keptKey]);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => {
      void check()
        .then((next) => next !== null && setDirty(next))
        .catch(() => {});
    }, 1500);
    return () => {
      clearInterval(timer);
      if (!keptKey) return;
      void check()
        .then((next) => {
          if (next === null || gone.current) return;
          setDirty(next);
          onDirtyChange(next);
        })
        .catch(() => {});
    };
  }, [enabled, check, keptKey, onDirtyChange]);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  return [dirty, setDirty] as const;
}
