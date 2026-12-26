import { useRef } from "react";






export function singleFlight() {
  let running = false;
  return async <T>(action: () => Promise<T>): Promise<T | undefined> => {
    if (running) return undefined;
    running = true;
    try {
      return await action();
    } finally {
      running = false;
    }
  };
}


export function useSingleFlight() {
  const ref = useRef<ReturnType<typeof singleFlight> | null>(null);
  ref.current ??= singleFlight();
  return ref.current;
}
