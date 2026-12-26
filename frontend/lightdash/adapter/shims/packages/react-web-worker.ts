


import { useMemo } from "react";

type Promisified<M> = {
  [K in keyof M]: M[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<Awaited<R>>
    : never;
};

export function createWorkerFactory<M extends object>(
  load: () => Promise<M>,
): () => Promisified<M> {
  return () =>
    new Proxy({} as Promisified<M>, {
      get(_target, prop) {
        if (prop === "then" || typeof prop !== "string") return undefined;
        return async (...args: unknown[]) => {
          const mod = (await load()) as Record<string, unknown>;
          const fn = mod[prop];
          if (typeof fn !== "function") throw new Error(`worker 模块没有导出 ${prop}`);
          return (fn as (...a: unknown[]) => unknown)(...args);
        };
      },
    });
}

export function useWorker<T>(factory: () => T): T {
  return useMemo(factory, [factory]);
}
