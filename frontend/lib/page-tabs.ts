import { translate } from "@/i18n/runtime";
import { findNav } from "@/lib/nav";
import { isSettingsPath } from "@/lib/settings-route";











export type PageTabIcon =
  "folder" | "graphic" | "perspective" | "chart" | "dashboard" | "dataapp" | "reference";
export type PageTab = {
  path: string;
  label: string;
  icon?: PageTabIcon;
  titleKind?: "default" | "custom";
};


export const LIBRARY_PATH = "/reports/library";
const LIBRARY_PARAMS = ["file", "sharedFile", "folder", "trash", "inbox", "published"];


export function isLegacyLibraryPath(pathname: string, query: string): boolean {
  const params = new URLSearchParams(query);
  return pathname === "/reports" && LIBRARY_PARAMS.some((key) => params.has(key));
}


export function canonicalTabPath(path: string): string {
  const [rawPathname, query = ""] = path.split("?");
  const pathname = isLegacyLibraryPath(rawPathname, query) ? LIBRARY_PATH : rawPathname;


  if (pathname === "/") return "/";
  const factoryAliases: Record<string, string> = {
    "/admin/datasets": "table",
    "/admin/collections": "collection",
    "/models": "model",
  };
  if (factoryAliases[pathname]) return `/data-factory?kind=${factoryAliases[pathname]}`;
  if (pathname === "/data-factory") {
    const input = new URLSearchParams(query),
      output = new URLSearchParams();
    for (const key of ["folder", "kind", "trash"])
      if (input.get(key)) output.set(key, input.get(key)!);
    return pathname + (output.size ? "?" + output : "");
  }
  if (pathname === "/reports") return "/reports";
  if (pathname === "/reports/view") {
    const item = new URLSearchParams(query).get("item");
    return item ? `/reports/view?item=${encodeURIComponent(item)}` : "/reports";
  }
  if (![LIBRARY_PATH, "/graphic-walker", "/perspective"].includes(pathname)) return path;
  const params = new URLSearchParams(query);
  const key = params.get("file") ? "file" : "sharedFile";
  const id = params.get(key);
  const result = new URLSearchParams();
  if (id) {
    result.set(key, id);
    if (key === "file" && params.get("published") === "1") result.set("published", "1");
  } else if (params.get("trash") === "1") result.set("trash", "1");
  else if (params.get("inbox") === "1") result.set("inbox", "1");
  else if (params.get("folder")) result.set("folder", params.get("folder")!);
  return LIBRARY_PATH + (result.size ? "?" + result : "");
}


export function tabIdentity(path: string): string {
  const canonical = canonicalTabPath(path);

  if (canonical.split("?")[0] === "/code") return "/code";
  if (canonical.split("?")[0] === "/data-factory") return "/data-factory";
  if (canonical.split("?")[0] === "/workflows") return "/workflows";
  if (canonical.split("?")[0] === "/workflows/runs") return "/workflows/runs";

  if (canonical.split("?")[0] === "/docs") return "/docs";

  if (canonical.split("?")[0] === "/ai") return "/ai";
  if (canonical.split("?")[0] !== LIBRARY_PATH) return canonical;
  const params = new URLSearchParams(canonical.split("?")[1]);
  return params.has("file") || params.has("sharedFile") ? canonical : LIBRARY_PATH;
}





export const tabKeyFor = (pathname: string, search: string): string =>
  tabIdentity(canonicalTabPath(search ? `${pathname}?${search}` : pathname));

const STORAGE_KEY = "shuzi.page-tabs";
const PATH_KEY = "shuzi.workspace-path";




export const tabScope = (tenant?: string, actor?: string, space?: string) =>
  [tenant, actor, space].map((part) => encodeURIComponent(part ?? "")).join("/");
export const HOME_PATH = "/";

const isTab = (value: unknown): value is PageTab =>
  !!value &&
  typeof value === "object" &&
  typeof (value as PageTab).path === "string" &&
  typeof (value as PageTab).label === "string";


const normalize = (tabs: PageTab[], homeLabel: string): PageTab[] => {
  let result: PageTab[] = [{ path: HOME_PATH, label: homeLabel }];
  for (const tab of tabs) {
    if (tab.path === HOME_PATH) continue;
    const legacy = /^\/(graphic-walker|perspective)([?#]|$)/.test(tab.path);
    result = openTab(result, {
      ...tab,
      path: canonicalTabPath(tab.path),
      label: legacy ? translate("host:m_c405b02ae3b6") : tab.label,
    });
  }
  return result;
};

export function loadTabs(homeLabel: string, scope: string): PageTab[] {
  try {
    const raw = sessionStorage.getItem(`${STORAGE_KEY}:${scope}`);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.every(isTab)) return normalize(parsed, homeLabel);
  } catch {

  }
  return [{ path: HOME_PATH, label: homeLabel }];
}

export function saveTabs(tabs: PageTab[], scope: string) {
  try {
    sessionStorage.setItem(`${STORAGE_KEY}:${scope}`, JSON.stringify(tabs));
  } catch {

  }
}


export function loadWorkspacePath(scope: string): string | null {
  try {
    const saved = sessionStorage.getItem(`${PATH_KEY}:${scope}`);
    const local = saved?.startsWith("/") && !saved.startsWith("//");
    return saved && local && !isSettingsPath(saved.split("?")[0]) ? saved : null;
  } catch {
    return null;
  }
}

export function saveWorkspacePath(path: string, scope: string) {
  try {
    sessionStorage.setItem(`${PATH_KEY}:${scope}`, path);
  } catch {

  }
}


export function forgetTabs(scope: string) {
  try {
    sessionStorage.removeItem(`${STORAGE_KEY}:${scope}`);
    sessionStorage.removeItem(`${PATH_KEY}:${scope}`);
  } catch {

  }
}





export function openTab(tabs: PageTab[], tab: PageTab): PageTab[] {
  if (isSettingsPath(tab.path.split("?")[0])) return tabs;
  tab = { ...tab, path: canonicalTabPath(tab.path) };
  const index = tabs.findIndex((t) => tabIdentity(t.path) === tabIdentity(tab.path));
  if (index >= 0) {
    if (
      tabs[index].label === tab.label &&
      tabs[index].icon === tab.icon &&
      tabs[index].titleKind === tab.titleKind &&
      tabs[index].path === tab.path
    )
      return tabs;
    const next = [...tabs];
    next[index] = tab;
    return next;
  }
  const next = [...tabs, tab];
  return next;
}

export function closeTab(tabs: PageTab[], path: string): PageTab[] {
  if (path === HOME_PATH) return tabs;
  return tabs.filter((t) => t.path !== path);
}


export function closeOtherTabs(tabs: PageTab[], path: string): PageTab[] {
  if (!tabs.some((t) => t.path === path)) return tabs;
  return tabs.filter((t) => t.path === HOME_PATH || t.path === path);
}


export function closeTabsToTheRight(tabs: PageTab[], path: string): PageTab[] {
  const index = tabs.findIndex((t) => t.path === path);
  if (index < 0) return tabs;
  return tabs.filter((t, i) => t.path === HOME_PATH || i <= index);
}


export function closeTabsToTheLeft(tabs: PageTab[], path: string): PageTab[] {
  const index = tabs.findIndex((t) => t.path === path);
  if (index < 0) return tabs;
  return tabs.filter((t, i) => t.path === HOME_PATH || i >= index);
}


export function reorderTabs(tabs: PageTab[], fromPath: string, toPath: string): PageTab[] {
  if (fromPath === toPath || fromPath === HOME_PATH || toPath === HOME_PATH) return tabs;
  const fromIndex = tabs.findIndex((t) => t.path === fromPath);
  const toIndex = tabs.findIndex((t) => t.path === toPath);
  if (fromIndex < 0 || toIndex < 0) return tabs;
  const next = [...tabs];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

const shorten = (id: string): string => (id.length > 12 ? `${id.slice(0, 12)}…` : id);






export function labelFor(pathname: string, search: string): string {
  const nav = findNav(pathname);
  const detailTypes: Record<string, string> = {
    "/admin/datasets/edit": translate("host:m_73700494331f"),

    "/admin/upload": translate("host:m_e5026085f8f9"),
    "/admin/collections/edit": translate("host:m_bc51fb4e2e35"),
    "/models/edit": translate("host:m_0dcd014156b8"),
  };
  const base = detailTypes[pathname] ?? nav?.item.label ?? pathname;
  const id = new URLSearchParams(search).get("id");
  return id ? `${base} · ${shorten(id)}` : base;
}


export function displayTabLabel(tab: PageTab): string {
  const path = canonicalTabPath(tab.path);
  const [pathname, search] = path.split("?");
  const params = new URLSearchParams(search);

  if (
    tab.titleKind === "default" ||
    (tab.titleKind === undefined &&
      !["id", "file", "sharedFile", "folder"].some((key) => params.has(key)))
  )
    return labelFor(pathname, search ?? "");
  const types: Record<string, string> = {
    "/workflows/edit": translate("host:m_c71d0bca46eb"),
    "/admin/datasets/edit": translate("host:m_73700494331f"),
    "/admin/collections/edit": translate("host:m_bc51fb4e2e35"),
    "/models/edit": translate("host:m_0dcd014156b8"),
  };
  let type = types[pathname];
  if (pathname === LIBRARY_PATH) {
    if (params.has("file") || params.has("sharedFile"))
      type =
        tab.icon === "perspective"
          ? translate("host:m_22d9e7c54b88")
          : tab.icon === "reference"
            ? translate("host:m_b7976d9982fb")
            : translate("host:m_902b4f14042a");
    else if (params.has("folder")) type = translate("host:m_7c7802d8adae");
  }
  if (!type) return tab.label;
  const prefix = type + " · ";

  const previousPrefixes = [
    "工作流",
    "Workflow",
    "数据资源",
    "Data resources",
    "Data resource",
    "数据集",
    "Dataset",
    "语义模型",
    "Semantic model",
    "表格",
    "Table",
    "共享报表",
    "Shared report",
    "报表",
    "Report",
    "文件夹",
    "Folder",
  ];
  for (const previous of previousPrefixes) {
    const oldPrefix = previous + " · ";
    if (tab.label.startsWith(oldPrefix)) return prefix + tab.label.slice(oldPrefix.length);
  }
  const navPrefix = (findNav(pathname)?.item.label ?? "") + " · ";
  const name = tab.label.startsWith(navPrefix) ? tab.label.slice(navPrefix.length) : tab.label;
  return prefix + name;
}
