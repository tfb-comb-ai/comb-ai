










const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const label = (title: string) => `「${title.replace(/\s+/g, " ").trim() || "产物"}」`;


const PREFIX = String.raw`(?:(?<![A-Za-z0-9_])(?:artifact[_ ]?id|query[_ ]?id|产物编号|查询编号|编号|id)\s*[:：=]?\s*)?`;

const idPattern = (id: string) => new RegExp(`${PREFIX}\`?${escape(id)}\`?`, "gi");

export function hideInternalIds(
  text: string,
  artifacts: ReadonlyMap<string, string>,
  queries: Iterable<string>,
): string {
  let out = text;

  const ids = [...artifacts.keys()].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const id of ids) out = out.replace(idPattern(id), label(artifacts.get(id) ?? ""));

  const qids = [...queries].filter((id) => id.length >= 8).sort((a, b) => b.length - a.length);
  for (const id of qids) out = out.replace(idPattern(id), "");
  if (out === text) return text;

  return out
    .replace(/[（(]\s*[，,;；、]?\s*[）)]/g, "")
    .replace(/[（(]\s*(「[^」]*」)\s*[）)]/g, "$1")
    .replace(/[ \t]+([，。；、])/g, "$1")
    .replace(/[ \t]{2,}/g, " ");
}
