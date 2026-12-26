





export type FileTarget = { open: string; line?: number } | { create: string } | null;

const safePath = (path: string) =>
  !!path &&
  !path.startsWith("/") &&
  !path.split("/").some((p) => p === "" || p === ".." || p === ".");


export function lineFromHash(hash: string): number | undefined {
  const match = /^#?L(\d+)(?:-L?\d+)?$/.exec(hash.trim());
  const line = match ? Number(match[1]) : NaN;
  return Number.isInteger(line) && line > 0 ? line : undefined;
}

export function fileFromParams(params: URLSearchParams, paths: string[], hash = ""): FileTarget {
  const path = (params.get("file") ?? "").trim();
  if (!safePath(path)) return null;
  if (!paths.includes(path)) return { create: path };
  const line = lineFromHash(hash) ?? lineFromHash(`L${params.get("line") ?? ""}`);
  return line ? { open: path, line } : { open: path };
}


export function codeFileLink(origin: string, path: string, line?: number, end?: number): string {
  const anchor = line ? (end && end > line ? `#L${line}-L${end}` : `#L${line}`) : "";
  return `${origin}/code?file=${encodeURIComponent(path)}${anchor}`;
}
