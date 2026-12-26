



export type DiffLayout = "inline" | "split";

const KEY = "shuzi.diff.layout.v1";
type PrefStorage = Pick<Storage, "getItem" | "setItem">;

const storage = (): PrefStorage | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

export function readLayout(store: PrefStorage | null = storage()): DiffLayout {
  try {
    return store?.getItem(KEY) === "split" ? "split" : "inline";
  } catch {
    return "inline";
  }
}

export function saveLayout(layout: DiffLayout, store: PrefStorage | null = storage()): void {
  try {
    store?.setItem(KEY, layout);
  } catch {

  }
}
