"use client";
import { QueryObserver, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";

import { pinActiveQueries } from "@/lib/pin-queries";





export function PinWhileHidden({
  pin,
  held,
}: {
  pin: () => () => void;

  held: RefObject<(() => void) | null>;
}) {
  useLayoutEffect(
    () => () => {
      const previous = held.current;
      held.current = pin();
      previous?.();
    },
    [pin, held],
  );
  useEffect(() => {
    held.current?.();
    held.current = null;
  }, [held]);
  return null;
}


export function KeptActivity({ visible, children }: { visible: boolean; children: ReactNode }) {
  const client = useQueryClient();
  const pin = useCallback(
    () =>
      pinActiveQueries(client, (options) => new QueryObserver(client, options).subscribe(() => {})),
    [client],
  );
  const held = useRef<(() => void) | null>(null);
  useEffect(() => {
    const pins = held;
    return () => {
      pins.current?.();
      pins.current = null;
    };
  }, []);
  return (
    <Activity mode={visible ? "visible" : "hidden"}>
      {children}
      <PinWhileHidden pin={pin} held={held} />
    </Activity>
  );
}
