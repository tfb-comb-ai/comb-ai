






let generation = 0;
const listeners = new Set<() => void>();

export function modelsGeneration(): number {
  return generation;
}

export function modelsChanged(): void {
  generation++;
  for (const listener of listeners) listener();
}

export function onModelsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
