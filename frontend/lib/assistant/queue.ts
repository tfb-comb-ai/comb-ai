




import type { AttachmentRef } from "./attachments/refs";

export type Queued = { text: string; attachments: AttachmentRef[] };
export type QueueItem = Queued & { id: string };


export type TurnOutcome = {
  isAbort?: boolean;
  isError?: boolean;
  isDisconnect?: boolean;

  finishReason?: string;
};

export const drainsAfter = (outcome: TurnOutcome) =>
  !outcome.isAbort && !outcome.isError && !outcome.isDisconnect && outcome.finishReason !== "error";

export function createQueue() {
  let items: QueueItem[] = [];
  let next = 0;
  const listeners = new Set<() => void>();
  const set = (value: QueueItem[]) => {
    items = value;
    listeners.forEach((fn) => fn());
  };

  const make = (text: string, attachments: AttachmentRef[]): QueueItem | undefined => {
    const trimmed = text.trim();
    if (!trimmed && !attachments.length) return undefined;
    return { id: `q${next++}`, text: trimmed, attachments };
  };
  return {

    items: () => items,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    push(text: string, attachments: AttachmentRef[] = []): QueueItem | undefined {
      const item = make(text, attachments);
      if (item) set([...items, item]);
      return item;
    },

    prepend(text: string, attachments: AttachmentRef[] = []): QueueItem | undefined {
      const item = make(text, attachments);
      if (item) set([item, ...items]);
      return item;
    },
    take(): QueueItem | undefined {
      const [head, ...rest] = items;
      if (head) set(rest);
      return head;
    },
    remove(id: string) {
      if (items.some((i) => i.id === id)) set(items.filter((i) => i.id !== id));
    },

    popLast(): Queued | undefined {
      const last = items[items.length - 1];
      if (!last) return undefined;
      set(items.slice(0, -1));
      return { text: last.text, attachments: last.attachments };
    },
  };
}

export type Queue = ReturnType<typeof createQueue>;
