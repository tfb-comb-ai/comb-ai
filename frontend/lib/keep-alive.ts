















export type KeptEntry<N, E> = { id: string; node: N; element: E; visible: boolean };

export type KeepStore<N, E> = ReturnType<typeof createKeepStore<N, E>>;

export function createKeepStore<N, E>(options: {
  makeNode: () => N;

  disposeNode: (node: N, id: string) => void;
}) {
  let entries: KeptEntry<N, E>[] = [];
  const listeners = new Set<() => void>();
  const commit = (next: KeptEntry<N, E>[]) => {
    entries = next;
    listeners.forEach((listener) => listener());
  };
  const find = (id: string) => entries.find((entry) => entry.id === id);

  let turn = 0;
  const shownAt = new Map<string, number>();
  const dispose = (dead: KeptEntry<N, E>[]) => {
    if (!dead.length) return;
    dead.forEach((e) => {
      shownAt.delete(e.id);
      options.disposeNode(e.node, e.id);
    });
    commit(entries.filter((e) => !dead.includes(e)));
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => entries,


    show(id: string, element: E): N {
      shownAt.set(id, ++turn);
      const existing = find(id);
      if (!existing) {
        const node = options.makeNode();
        commit([...entries, { id, node, element, visible: true }]);
        return node;
      }
      if (existing.visible && Object.is(existing.element, element)) return existing.node;
      commit(entries.map((e) => (e === existing ? { ...e, element, visible: true } : e)));
      return existing.node;
    },


    update(id: string, element: E) {
      const existing = find(id);
      if (!existing || Object.is(existing.element, element)) return;
      commit(entries.map((e) => (e === existing ? { ...e, element } : e)));
    },


    hide(id: string) {
      const existing = find(id);
      if (!existing || !existing.visible) return;
      commit(entries.map((e) => (e === existing ? { ...e, visible: false } : e)));
    },


    drop(id: string) {
      dispose(entries.filter((e) => e.id === id));
    },


    keepOnly(ids: Iterable<string>) {
      const alive = new Set(ids);
      dispose(entries.filter((e) => !alive.has(e.id)));
    },





    trim(
      limit: number,
      mustKeep: (id: string) => boolean,
      before?: (entry: KeptEntry<N, E>) => void,
    ) {
      const excess = entries.length - limit;
      if (excess <= 0) return;
      const dead = entries
        .filter((e) => !e.visible && !mustKeep(e.id))
        .sort((a, b) => (shownAt.get(a.id) ?? 0) - (shownAt.get(b.id) ?? 0))
        .slice(0, excess);
      dead.forEach((e) => before?.(e));
      dispose(dead);
    },
  };
}
