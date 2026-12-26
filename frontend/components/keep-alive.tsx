"use client";
import {
  Activity,
  Component,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { translate } from "@/i18n/runtime";
import { reportClientError } from "@/lib/client-errors";
import { createKeepStore } from "@/lib/keep-alive";
import { tabIdentity } from "@/lib/page-tabs";




















const kept = createKeepStore<HTMLDivElement, ReactNode>({
  makeNode: () => {
    const node = document.createElement("div");
    node.dataset.keepAlive = "";

    node.style.display = "contents";
    trackScroll(node);
    return node;
  },
  disposeNode: (node, id) => {
    node.remove();
    droppedListeners.get(id)?.forEach((callback) => callback());
    droppedListeners.delete(id);
  },
});






const droppedListeners = new Map<string, Set<() => void>>();
export function onKeptDropped(id: string, callback: () => void): () => void {
  const set = droppedListeners.get(id) ?? new Set();
  set.add(callback);
  droppedListeners.set(id, set);
  return () => void set.delete(callback);
}


export const dropKept = (id: string) => kept.drop(id);





const discarding = new Set<string>();
export const discardKeptOnLeave = (id: string) => void discarding.add(id);

export const keepOnlyKept = (ids: Iterable<string>) => kept.keepOnly(ids);

const KeepAliveIdContext = createContext<string | null>(null);

export const useKeptTabKey = () => useContext(KeepAliveIdContext);






const scrolled = new WeakMap<HTMLElement, Map<Element, [number, number]>>();
function trackScroll(node: HTMLElement) {
  const spots = new Map<Element, [number, number]>();
  scrolled.set(node, spots);
  node.addEventListener(
    "scroll",
    (event) => {
      const el = event.target;

      if (!(el instanceof Element) || el.getClientRects().length === 0) return;
      if (el.scrollTop > 0 || el.scrollLeft > 0) spots.set(el, [el.scrollTop, el.scrollLeft]);
      else spots.delete(el);
    },
    true,
  );
}
function restoreScroll(node: HTMLElement) {
  const spots = scrolled.get(node);
  if (!spots) return;
  for (const [el, [top, left]] of spots) {
    if (!node.contains(el)) {
      spots.delete(el);
      continue;
    }
    el.scrollTop = top;
    el.scrollLeft = left;
  }
}







let parking: HTMLElement | null = null;
type Movable = HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void };
function place(parent: Movable, node: HTMLElement) {
  if (parent.moveBefore && parent.isConnected && node.isConnected) parent.moveBefore(node, null);
  else parent.appendChild(node);
}
function park(node: HTMLElement) {
  if (!("moveBefore" in node) || !node.isConnected || !node.querySelector("iframe"))
    return node.remove();
  if (!parking) {
    parking = document.createElement("div");
    parking.hidden = true;
    parking.dataset.keepAliveParking = "";
    document.body.appendChild(parking);
  }
  place(parking, node);
}

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function KeepAlive({
  id,
  children,
  className = "contents",
}: {
  id: string;
  children: ReactNode;

  className?: string;
}) {
  const holder = useRef<HTMLDivElement>(null);
  useIsomorphicLayoutEffect(() => {
    discarding.delete(id);
    const node = kept.show(id, children);
    if (holder.current) place(holder.current, node);
    return () => {

      park(node);
      if (discarding.delete(id)) kept.drop(id);
      else kept.hide(id);
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useIsomorphicLayoutEffect(() => {
    kept.update(id, children);
  });
  return <div ref={holder} className={className} />;
}


class KeptBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(error);
    reportClientError(error, "render");
  }
  render() {
    return this.state.failed ? (
      <p className="text-destructive p-4 text-sm" role="alert">
        {translate("common:keepAliveError")}
      </p>
    ) : (
      this.props.children
    );
  }
}

function KeptItem({
  id,
  node,
  visible,
  children,
}: {
  id: string;
  node: HTMLElement;
  visible: boolean;
  children: ReactNode;
}) {

  useIsomorphicLayoutEffect(() => {
    if (!visible) return;
    restoreScroll(node);
    const frame = requestAnimationFrame(() => restoreScroll(node));
    return () => cancelAnimationFrame(frame);
  }, [visible, node]);
  return (
    <KeepAliveIdContext.Provider value={id}>
      <KeptBoundary>
        <Activity mode={visible ? "visible" : "hidden"}>{children}</Activity>
      </KeptBoundary>
    </KeepAliveIdContext.Provider>
  );
}

const NONE: ReturnType<typeof kept.getSnapshot> = [];


export function KeepAliveRenderer({ activePath }: { activePath: string }) {
  const entries = useSyncExternalStore(kept.subscribe, kept.getSnapshot, () => NONE);


  const activeKey = tabIdentity(activePath);
  return (
    <>
      {entries.map((entry) =>
        createPortal(
          <KeptItem
            id={entry.id}
            node={entry.node}
            visible={entry.visible && entry.id === activeKey}
          >
            {entry.element}
          </KeptItem>,
          entry.node,
          entry.id,
        ),
      )}
    </>
  );
}
