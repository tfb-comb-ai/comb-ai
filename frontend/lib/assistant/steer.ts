




import type { Queue } from "./queue";

export type SteerItem = { id: string; text: string };

export function createSteers() {
  let items: SteerItem[] = [];
  const listeners = new Set<() => void>();
  const set = (value: SteerItem[]) => {
    items = value;
    listeners.forEach((fn) => fn());
  };
  return {
    items: () => items,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    add(item: SteerItem) {
      set([...items, item]);
    },

    remove(id: string) {
      if (items.some((i) => i.id === id)) set(items.filter((i) => i.id !== id));
    },
    delivered(id: string) {
      this.remove(id);
    },
    takeAll(): SteerItem[] {
      const all = items;
      if (all.length) set([]);
      return all;
    },
  };
}

export type Steers = ReturnType<typeof createSteers>;


export function steerIdsIn(
  messages: { role?: string; parts: ReadonlyArray<{ type: string } & Record<string, unknown>> }[],
): string[] {
  return messages.flatMap((m) =>
    m.parts
      .filter((p) => p.type === "data-steer")
      .map((p) => String((p.data as { id?: unknown } | undefined)?.id ?? "")),
  );
}


export function handOver(steers: Steers, queue: Queue): void {
  for (const item of [...steers.takeAll()].reverse()) queue.prepend(item.text);
}
