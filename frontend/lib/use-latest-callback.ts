import { useCallback, useEffect, useRef } from "react";







export function useLatestCallback<A extends unknown[], R>(fn: (...args: A) => R) {
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  return useCallback((...args: A) => latest.current(...args), []);
}
