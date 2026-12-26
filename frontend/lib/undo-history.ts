




export type Step<T> = { value: T; label: string; at: number };
export type History<T> = { steps: Step<T>[]; index: number };

export const MAX_STEPS = 100;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

export const start = <T>(value: T, label: string, at = Date.now()): History<T> => ({
  steps: [{ value, label, at }],
  index: 0,
});


export function record<T>(h: History<T>, value: T, label: string, at = Date.now()): History<T> {
  if (same(h.steps[h.index]?.value, value)) return h;
  const steps = [...h.steps.slice(0, h.index + 1), { value, label, at }].slice(-MAX_STEPS);
  return { steps, index: steps.length - 1 };
}

export const moveTo = <T>(h: History<T>, index: number): History<T> => ({
  ...h,
  index: Math.min(Math.max(0, index), h.steps.length - 1),
});

export const canUndo = (h: History<unknown>) => h.index > 0;
export const canRedo = (h: History<unknown>) => h.index < h.steps.length - 1;


export function listChanges<T>(before: T[], after: T[], nameOf: (item: T) => string) {
  const old = new Map(before.map((item) => [nameOf(item), item]));
  const now = new Map(after.map((item) => [nameOf(item), item]));
  return {
    added: [...now.keys()].filter((name) => !old.has(name)),
    removed: [...old.keys()].filter((name) => !now.has(name)),
    changed: [...now.keys()].filter((name) => old.has(name) && !same(old.get(name), now.get(name))),
  };
}
