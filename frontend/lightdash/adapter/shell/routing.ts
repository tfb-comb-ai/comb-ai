

export const explorerPath = (spaceId: string, model?: string, view?: string) =>
  `/projects/${spaceId}/tables` + (model && view ? `/${model}__${view}` : "");



export const explorerInitialPath = (
  spaceId: string,
  options: { model?: string; view?: string; explore?: string; search?: string },
) => {
  const base = options.explore
    ? `/projects/${spaceId}/tables/${options.explore}`
    : explorerPath(spaceId, options.model, options.view);
  return options.explore && options.search ? `${base}?${options.search}` : base;
};

export const savedChartPath = (spaceId: string, fileId: string) =>
  `/projects/${spaceId}/saved/${fileId}/view`;

export const dashboardPath = (spaceId: string, fileId: string) =>
  `/projects/${spaceId}/dashboards/${fileId}/view`;




export function hostHref(href: string): string | null {
  if (!href.startsWith("/projects/")) return null;

  return toHostUrl(href.split(/[?#]/)[0].replace(/\/+$/, ""));
}

export function toHostUrl(path: string): string | null {
  const saved = path.match(/^\/projects\/[^/]+\/saved\/([^/?]+)(\/(view|edit))?$/);
  if (saved) return `/reports?file=${encodeURIComponent(saved[1])}`;


  const dashboard = path.match(/^\/projects\/[^/]+\/dashboards\/([^/?]+)(\/(?!history$).*)?$/);
  if (dashboard) return `/reports?file=${encodeURIComponent(dashboard[1])}`;

  const space = path.match(/^\/projects\/[^/]+\/spaces\/([^/?]+)$/);
  if (space)
    return space[1] === "root" ? "/reports" : `/reports?folder=${encodeURIComponent(space[1])}`;

  if (path === "/" || /^\/projects\/[^/]+(\/home|\/dashboards)?$/.test(path)) return "/reports";
  return null;
}
