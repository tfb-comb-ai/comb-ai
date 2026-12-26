
export type DataPermissionTab = "rules" | "groups" | "people";

const TABS: readonly DataPermissionTab[] = ["rules", "groups", "people"];

export function tabFromSearch(search: URLSearchParams): DataPermissionTab {
  const tab = search.get("tab");
  return TABS.find((t) => t === tab) ?? "rules";
}


export function tabHref(base: URLSearchParams, tab: DataPermissionTab, user?: string): string {
  const params = new URLSearchParams();
  for (const key of ["scope", "section", "targetSpace"]) {
    const value = base.get(key);
    if (value) params.set(key, value);
  }
  params.set("tab", tab);
  if (tab === "people" && user) params.set("user", user);
  return `/settings?${params}`;
}
