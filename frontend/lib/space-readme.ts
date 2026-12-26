






const KEY = "shuzi.readme.collapsed.v1";

function read(): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function readmeCollapsed(spaceId: string): boolean {
  return read()[spaceId] === true;
}

export function setReadmeCollapsed(spaceId: string, collapsed: boolean): void {
  const next = read();
  if (collapsed) next[spaceId] = true;
  else delete next[spaceId];
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {

  }
}

export function internalReportHref(href: string | undefined): string | null {
  return href?.startsWith("/reports?file=") ? href : null;
}
