





import type { OAuthClientOut, OAuthGrantOut } from "@/lib/contracts.gen";



export const CLIENT_FILTERS = ["active", "all", "blocked", "unused"] as const;
export type ClientFilter = (typeof CLIENT_FILTERS)[number];


export const GRANT_SEARCH_FROM = 7;

export const USERS_SHOWN = 3;

const norm = (text: string | null | undefined) => (text ?? "").toLocaleLowerCase();


function matches(fields: (string | null | undefined)[], query: string): boolean {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = fields.map(norm);
  return words.every((w) => hay.some((f) => f.includes(w)));
}

export function inFilter(client: OAuthClientOut, filter: ClientFilter): boolean {
  const grants = client.active_grants ?? 0;
  switch (filter) {
    case "active":
      return grants > 0 && !client.blocked;
    case "blocked":
      return Boolean(client.blocked);
    case "unused":

      return !client.last_used_at && grants === 0;
    case "all":
      return true;
  }
}


export function clientMatches(client: OAuthClientOut, query: string): boolean {
  return matches(
    [
      client.client_name,
      client.client_id,
      client.created_ip,
      ...client.redirect_hosts,
      ...(client.users ?? []).flatMap((u) => [u.name, u.email]),
    ],
    query,
  );
}

export function filterClients(
  clients: readonly OAuthClientOut[],
  filter: ClientFilter,
  query: string,
): OAuthClientOut[] {
  return clients.filter((c) => inFilter(c, filter) && clientMatches(c, query));
}


export function filterCounts(clients: readonly OAuthClientOut[]): Record<ClientFilter, number> {
  const out = Object.fromEntries(CLIENT_FILTERS.map((f) => [f, 0])) as Record<ClientFilter, number>;
  for (const c of clients) for (const f of CLIENT_FILTERS) if (inFilter(c, f)) out[f] += 1;
  return out;
}


export function clientSummary(clients: readonly OAuthClientOut[]): {
  total: number;
  inUse: number;
} {
  return { total: clients.length, inUse: clients.filter((c) => inFilter(c, "active")).length };
}


export function usersPreview<T>(
  users: readonly T[],
  shown = USERS_SHOWN,
): { head: T[]; rest: number } {
  return { head: users.slice(0, shown), rest: Math.max(0, users.length - shown) };
}


export function filterGrants(grants: readonly OAuthGrantOut[], query: string): OAuthGrantOut[] {
  return grants.filter((g) =>
    matches(
      [g.client_name, g.device, g.authorized_ip, g.client_created_ip, ...g.redirect_hosts],
      query,
    ),
  );
}
