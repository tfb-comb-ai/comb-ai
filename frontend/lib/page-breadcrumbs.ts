import type { ResourceSummary } from "./contracts.gen";
import { isBusinessDetailHref } from "./page-opening";

export type PageBreadcrumb = { label: string; href?: string };


export function buildPageBreadcrumbs({
  path,
  home,
  space,
  section,
  sectionHref,
  title,
  resources,
}: {
  path: string;
  home: string;
  space?: string;
  section: string;
  sectionHref: string;
  title: string;
  resources: ResourceSummary[];
}): PageBreadcrumb[] {
  if (path === "/") return [{ label: home }];
  const url = new URL(path, "https://shuzi.invalid");
  const params = url.searchParams;
  const kind =
    url.pathname === "/workflows/edit"
      ? "workflow"
      : url.pathname === "/models/edit"
        ? "model"
        : url.pathname === "/admin/datasets/edit"
          ? "table"
          : url.pathname === "/admin/collections/edit"
            ? "collection"
            : "report";
  const id = params.get("file") ?? params.get("sharedFile") ?? params.get("id");
  const resource = id ? resources.find((item) => item.kind === kind && item.id === id) : undefined;
  const source =
    resource ??
    (url.pathname === "/models/edit" && params.has("collection")
      ? resources.find((item) => item.kind === "collection" && item.id === params.get("collection"))
      : undefined);
  const folders = new Map(
    resources.filter((item) => item.kind === "folder").map((item) => [item.id, item]),
  );
  let folder = params.get("folder") ?? (source?.parent_kind === "folder" ? source.parent_id : null);
  const parents: PageBreadcrumb[] = [];
  const seen = new Set<string>();
  while (folder && !seen.has(folder)) {
    seen.add(folder);
    const node = folders.get(folder);
    if (!node) break;
    parents.unshift({
      label: node.name,
      href: `${sectionHref}?folder=${encodeURIComponent(node.id)}`,
    });
    folder = node.parent_kind === "folder" ? node.parent_id : null;
  }
  const items: PageBreadcrumb[] = [{ label: home, href: "/" }];
  if (space) items.push({ label: space });
  items.push({ label: section, href: sectionHref });
  items.push(...parents);

  if (isBusinessDetailHref(path) || (url.pathname === "/explore" && title !== section)) {

    const hasTypePrefix = [
      "/reports",
      "/reports/library",
      "/workflows/edit",
      "/models/edit",
      "/admin/datasets/edit",
      "/admin/collections/edit",
    ].includes(url.pathname);
    const titleName = hasTypePrefix ? title.split(" · ").slice(1).join(" · ") || title : title;
    const label =
      resource?.name ??
      (params.get("run") && title === section ? `#${params.get("run")!.slice(0, 8)}` : titleName);
    items.push({ label });
  }
  return items;
}
