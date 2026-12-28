import { describe, expect, it, vi } from "vitest";
import { createKeepStore } from "./keep-alive";

type Node = { name: string; removed?: boolean };
const make = () => {
  let n = 0;
  const disposed: Node[] = [];
  const disposedIds: string[] = [];
  const store = createKeepStore<Node, string>({
    makeNode: () => ({ name: `node${++n}` }),
    disposeNode: (node, id) => {
      node.removed = true;
      disposed.push(node);
      disposedIds.push(id);
    },
  });
  return { store, disposed, disposedIds };
};

describe("页签保活仓库", () => {
  it("第一次 show 建出节点和条目；再次 show 是同一个节点（页面卸载重挂后接回原来的内容）", () => {
    const { store } = make();
    const node = store.show("tab-a", "A1");
    expect(node.name).toBe("node1");
    expect(store.getSnapshot()).toEqual([{ id: "tab-a", node, element: "A1", visible: true }]);
    store.hide("tab-a");
    expect(store.getSnapshot()[0]).toMatchObject({ element: "A1", visible: false });

    expect(store.show("tab-a", "A2")).toBe(node);
    expect(store.getSnapshot()[0]).toMatchObject({ element: "A2", visible: true });
  });

  it("隐藏只是隐藏：条目、节点、最后一次的 element 都留着；只有 drop 才销毁，销毁后再来是全新的", () => {
    const { store, disposed, disposedIds } = make();
    const first = store.show("tab-a", "A");
    store.hide("tab-a");
    expect(disposed).toEqual([]);
    store.drop("tab-a");
    expect(disposed).toEqual([first]);
    expect(disposedIds).toEqual(["tab-a"]);
    expect(store.getSnapshot()).toEqual([]);
    const second = store.show("tab-a", "A");
    expect(second).not.toBe(first);
  });

  it("可以同时保活多个，各自独立；hide / update 只影响自己", () => {
    const { store } = make();
    store.show("a", "A");
    store.hide("a");
    store.show("b", "B");
    expect(store.getSnapshot().map((e) => [e.id, e.visible])).toEqual([
      ["a", false],
      ["b", true],
    ]);
    store.update("b", "B2");
    expect(store.getSnapshot().map((e) => e.element)).toEqual(["A", "B2"]);
  });

  it("keepOnly：留下还开着的页签，其余销毁（关闭其他 / 左侧 / 右侧页签）", () => {
    const { store, disposed } = make();
    const a = store.show("a", "A");
    const b = store.show("b", "B");
    store.show("c", "C");
    store.keepOnly(["a", "c", "not-kept-at-all"]);
    expect(store.getSnapshot().map((e) => e.id)).toEqual(["a", "c"]);
    expect(disposed).toEqual([b]);
    expect(disposed).not.toContain(a);
  });

  it("没变化就不通知、也不换快照引用（useSyncExternalStore 靠它避免多余渲染）", () => {
    const { store } = make();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.show("a", "A");
    expect(listener).toHaveBeenCalledTimes(1);
    const snapshot = store.getSnapshot();
    store.show("a", "A");
    store.update("a", "A");
    store.hide("nope");
    store.drop("nope");
    store.keepOnly(["a"]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toBe(snapshot);
    store.update("a", "A2");
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).not.toBe(snapshot);
    unsubscribe();
    store.hide("a");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("对不存在的条目 update 不会凭空建出一个（页面卸载后迟到的更新）", () => {
    const { store } = make();
    store.update("ghost", "G");
    expect(store.getSnapshot()).toEqual([]);
  });
});

describe("上限：超出时释放最久没看的", () => {
  const open = (store: ReturnType<typeof make>["store"], ids: string[]) =>
    ids.forEach((id, i) => {
      if (i) store.hide(ids[i - 1]);
      store.show(id, id.toUpperCase());
    });
  const ids = (store: ReturnType<typeof make>["store"]) => store.getSnapshot().map((e) => e.id);

  it("按最近一次显示的先后，不是打开的先后；没超就不动", () => {
    const { store, disposedIds } = make();
    open(store, ["a", "b", "c"]);
    store.trim(3, () => false);
    expect(disposedIds).toEqual([]);
    store.hide("c");
    store.show("a", "A");
    store.hide("a");
    store.show("d", "D");
    const before = vi.fn();
    store.trim(3, () => false, before);
    expect(disposedIds).toEqual(["b"]);
    expect(before.mock.calls.map(([entry]) => entry.id)).toEqual(["b"]);
    expect(ids(store)).toEqual(["a", "c", "d"]);
  });

  it("有草稿、正忙的跳过，轮到下一个；都不能动就先超着，正显示的永远不动", () => {
    const { store } = make();
    open(store, ["a", "b", "c", "d"]);
    store.trim(3, (id) => id === "a");
    expect(ids(store)).toEqual(["a", "c", "d"]);
    store.trim(1, (id) => id !== "d");
    expect(ids(store)).toEqual(["a", "c", "d"]);
    store.trim(0, () => false);
    expect(ids(store)).toEqual(["d"]);
  });
});
