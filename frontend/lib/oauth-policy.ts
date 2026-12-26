




import { SCOPE_GROUPS } from "@/lib/mcp-oauth";

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";

const HOST = new RegExp(`^(?:\\*\\.(?=${LABEL}\\.${LABEL}))?(?:${LABEL}\\.)*${LABEL}$`);


export function normalizeTrustedHost(value: string): string | null {
  let raw = value.trim().toLowerCase();
  if (raw.endsWith(".")) raw = raw.slice(0, -1);
  const colon = raw.lastIndexOf(":");
  if (colon > 0 && /^\d+$/.test(raw.slice(colon + 1))) raw = raw.slice(0, colon);
  return raw.length <= 253 && HOST.test(raw) ? raw : null;
}


export function parseTrustedHosts(text: string): { hosts: string[]; invalid: string[] } {
  const hosts = new Set<string>();
  const invalid: string[] = [];
  for (const item of text.split(/[\s,，]+/).filter(Boolean)) {
    const host = normalizeTrustedHost(item);
    if (host) hosts.add(host);
    else invalid.push(item);
  }
  return { hosts: [...hosts].sort(), invalid };
}


export function memberScopesValue(checked: readonly string[]): string[] | null {
  const kept = SCOPE_GROUPS.filter((g) => checked.includes(g));
  return kept.length === SCOPE_GROUPS.length ? null : kept;
}
