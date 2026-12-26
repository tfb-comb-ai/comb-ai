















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

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => entries,


    show(id: string, element: E): N {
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
      const existing = find(id);
      if (!existing) return;
      options.disposeNode(existing.node, id);
      commit(entries.filter((e) => e !== existing));
    },


    keepOnly(ids: Iterable<string>) {
      const alive = new Set(ids);
      const dead = entries.filter((e) => !alive.has(e.id));
      if (!dead.length) return;
      dead.forEach((e) => options.disposeNode(e.node, e.id));
      commit(entries.filter((e) => alive.has(e.id)));
    },
  };
}
