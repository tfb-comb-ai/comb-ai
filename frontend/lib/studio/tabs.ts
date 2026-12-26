import type { ChatContextItem } from "@/lib/assistant.gen";
import { codeOfInstance } from "@/lib/assistant/context-label";






export const MAX_ASSET_TABS = 8;
export const FIXED_TABS = ["explore", "templates"] as const;
export type FixedTab = (typeof FIXED_TABS)[number];



export const ASSET_KINDS = [
  "view",
  "dataset",
  "chart",
  "dashboard",
  "dataapp",
  "file",
  "artifact",


  "office",


  "repofile",

  "codeblock",


  "table",
] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];




export type AssetRef = { kind: AssetKind; id: string; space?: string };
const REPORT_KINDS: readonly AssetKind[] = ["chart", "dashboard", "dataapp"];


export const assetKey = (ref: AssetRef) => `${ref.kind}:${ref.id}`;

const assetParam = (ref: AssetRef) => assetKey(ref) + (ref.space ? `@${ref.space}` : "");

export function parseAssetKey(key: string): AssetRef | null {
  const at = key.indexOf(":");
  const kind = key.slice(0, at) as AssetKind;
  let id = key.slice(at + 1);
  if (at < 0 || !ASSET_KINDS.includes(kind)) return null;
  let space: string | undefined;
  const mark = id.lastIndexOf("@");
  if (REPORT_KINDS.includes(kind) && mark > 0 && mark < id.length - 1) {
    space = id.slice(mark + 1);
    id = id.slice(0, mark);
  }
  if (!id) return null;
  if (kind === "view" && !/^.+\.[^.]+$/.test(id)) return null;
  if (kind === "repofile" && !parseRepoFile(id)) return null;
  if (kind === "codeblock" && !/^[a-z0-9]{8,32}$/.test(id)) return null;
  return space ? { kind, id, space } : { kind, id };
}


export type RepoFileRef = { space: string; path: string; read: string };

export function parseRepoFile(id: string): RepoFileRef | null {
  const slash = id.indexOf("/");
  const at = id.lastIndexOf("@");
  if (slash <= 0 || at <= slash + 1) return null;
  const space = id.slice(0, slash);
  const path = id.slice(slash + 1, at);
  const read = id.slice(at + 1);
  if (path.startsWith("/") || path.split("/").some((p) => p === "" || p === ".." || p === "."))
    return null;
  if (!(read === "live" || /^change:[\w-]{1,64}$/.test(read) || /^[0-9a-f]{40}$/.test(read)))
    return null;
  return { space, path, read };
}

export const repoFileId = (ref: RepoFileRef) => `${ref.space}/${ref.path}@${ref.read}`;


export function splitView(id: string): { model: string; view: string } {
  const at = id.lastIndexOf(".");
  return { model: id.slice(0, at), view: id.slice(at + 1) };
}





export type OpenTab = AssetRef & { key: string; label?: string; opened: number };

export type StudioTabs = { fixed: FixedTab[]; open: OpenTab[]; active: string };
export const EMPTY_TABS: StudioTabs = { fixed: [], open: [], active: "" };


const keysOf = (state: StudioTabs) => [...state.fixed, ...state.open.map((tab) => tab.key)];

export type TabAction =
  | { type: "open"; ref: AssetRef; label?: string }
  | { type: "close"; key: string }
  | { type: "activate"; key: string }
  | { type: "load"; state: StudioTabs };

const isFixed = (key: string): key is FixedTab => (FIXED_TABS as readonly string[]).includes(key);

export function tabsReducer(state: StudioTabs, action: TabAction): StudioTabs {
  switch (action.type) {
    case "open": {
      const key = assetKey(action.ref);
      const found = state.open.find((tab) => tab.key === key);
      if (found)
        return {
          ...state,
          active: key,
          open: state.open.map((tab) =>
            tab.key === key
              ? { ...tab, label: action.label ?? tab.label, opened: tab.opened + 1 }
              : tab,
          ),
        };
      const added: OpenTab = { ...action.ref, key, label: action.label, opened: 1 };
      return { ...state, active: key, open: [...state.open, added].slice(-MAX_ASSET_TABS) };
    }
    case "close": {
      const keys = keysOf(state);
      const at = keys.indexOf(action.key);
      if (at < 0) return state;
      const fixed = state.fixed.filter((key) => key !== action.key);
      const open = state.open.filter((tab) => tab.key !== action.key);
      if (state.active !== action.key) return { ...state, fixed, open };

      return { fixed, open, active: keys[at + 1] ?? keys[at - 1] ?? "" };
    }
    case "activate": {
      if (isFixed(action.key)) {
        const fixed = state.fixed.includes(action.key)
          ? state.fixed
          : FIXED_TABS.filter((key) => key === action.key || state.fixed.includes(key));
        return { ...state, fixed, active: action.key };
      }
      return state.open.some((tab) => tab.key === action.key)
        ? { ...state, active: action.key }
        : state;
    }
    case "load": {

      const open = action.state.open.map((tab) => {
        const had = state.open.find((old) => old.key === tab.key);
        return had ? { ...tab, label: tab.label ?? had.label, opened: had.opened } : tab;
      });
      const same =
        open.length === state.open.length &&
        open.every((tab, i) => tab.key === state.open[i]!.key) &&
        action.state.fixed.join() === state.fixed.join() &&
        action.state.active === state.active;
      return same ? state : { fixed: action.state.fixed, open, active: action.state.active };
    }
  }
}


export function tabsToQuery(state: StudioTabs, session: string | null): string {
  const params = new URLSearchParams();
  for (const key of state.fixed) params.append("open", key);
  for (const tab of state.open) params.append("open", assetParam(tab));
  if (state.active) params.set("tab", state.active);
  if (session) params.set("session", session);
  return params.toString();
}





export function tabsFromQuery(search: string): { tabs: StudioTabs; session: string | null } {
  const params = new URLSearchParams(search);
  const seen = new Set<string>();
  const open: OpenTab[] = [];
  const wanted = params.get("tab") ?? "";
  const fixed = FIXED_TABS.filter((key) => key === wanted || params.getAll("open").includes(key));
  for (const raw of params.getAll("open")) {
    const ref = parseAssetKey(raw);
    const key = ref && assetKey(ref);
    if (!ref || !key || seen.has(key)) continue;
    seen.add(key);
    open.push({ ...ref, key, opened: 1 });
  }
  const capped = open.slice(-MAX_ASSET_TABS);
  const keys = [...fixed, ...capped.map((tab) => tab.key)];
  const active = keys.includes(wanted) ? wanted : (keys.at(-1) ?? "");
  return { tabs: { fixed, open: capped, active }, session: params.get("session") || null };
}





export function contextOf(tab: AssetRef, label: string): ChatContextItem | null {

  if (["file", "artifact", "office", "repofile", "codeblock"].includes(tab.kind)) return null;
  if (tab.kind === "dataset") return { kind: "dataset", id: codeOfInstance(tab.id), label };
  return { kind: tab.kind, id: tab.id, label };
}
