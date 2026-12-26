import type { UserPreferences } from "./contracts.gen";

export type PageOpenMode = UserPreferences["page_open_mode"];
export const pageOpeningSignalKey = (account: string) => `shuzi.page-open-mode.${account}`;


export function isBusinessDetailHref(href: string): boolean {
  if (!href.startsWith("/") || href.startsWith("//")) return false;
  const url = new URL(href, "https://shuzi.invalid");
  const params = url.searchParams;
  if (url.pathname === "/models/edit" && params.get("collection")) return true;
  if (url.pathname === "/workflows/runs" && params.get("run")) return true;
  if (["/reports", "/reports/library", "/graphic-walker", "/perspective"].includes(url.pathname))
    return !!(params.get("file") || params.get("sharedFile"));

  if (url.pathname === "/reports/view") return !!params.get("item");
  if (
    ["/models/edit", "/workflows/edit", "/admin/datasets/edit", "/admin/collections/edit"].includes(
      url.pathname,
    )
  )
    return !!params.get("id");
  return url.pathname === "/explore" && !!(params.get("model") || params.get("explore"));
}


export function withPageSpace(href: string, space: string | null): string {
  if (!space || !href.startsWith("/") || href.startsWith("//")) return href;
  const url = new URL(href, "https://shuzi.invalid");
  if (!url.searchParams.has("space")) url.searchParams.set("space", space);
  return url.pathname + url.search + url.hash;
}
