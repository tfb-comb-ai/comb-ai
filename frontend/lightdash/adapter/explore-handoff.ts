












export const HANDOFF_PREFIX = "shuzi.explore-handoff.";

export const HANDOFF_LIMIT = 20;
export const SHARED_HANDOFF_MAX_AGE_MS = 10 * 60 * 1000;


const HOST_PARAMS = ["file", "sharedFile", "folder", "published", "inbox", "trash"];

export function cleanSearch(search: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  for (const key of HOST_PARAMS) params.delete(key);
  return params.toString();
}


export function exploreNameOf(path: string): string | null {
  const match = path.match(/^\/projects\/[^/]+\/tables\/([^/?]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

const browserStorage = (): Storage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};

const sharedBrowserStorage = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

type Stored = { at: number; search: string; account?: string | null };
const sharedPrefix = (account: string) => `${HANDOFF_PREFIX}shared.${encodeURIComponent(account)}.`;

export function storeHandoff(
  search: string,
  storage: Storage | null = browserStorage(),
  clock: () => number = Date.now,
  account?: string | null,
): string | null {
  if (!storage) return null;
  try {
    const id = crypto.randomUUID();
    storage.setItem(
      HANDOFF_PREFIX + id,
      JSON.stringify({ at: clock(), search, account } satisfies Stored),
    );

    const entries: Array<[string, number]> = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(HANDOFF_PREFIX)) continue;
      try {
        entries.push([key, (JSON.parse(storage.getItem(key) ?? "") as Stored).at]);
      } catch {
        entries.push([key, 0]);
      }
    }
    entries
      .sort((a, b) => a[1] - b[1])
      .slice(0, Math.max(0, entries.length - HANDOFF_LIMIT))
      .forEach(([key]) => storage.removeItem(key));
    return id;
  } catch {
    return null;
  }
}

export function readHandoff(
  id: string | null | undefined,
  storage: Storage | null = browserStorage(),
  account?: string | null,
): string | null {
  if (!id || !storage) return null;
  try {
    const stored = JSON.parse(storage.getItem(HANDOFF_PREFIX + id) ?? "") as Stored;
    if (account !== undefined && stored.account !== account) return null;
    return typeof stored.search === "string" ? stored.search : null;
  } catch {
    return null;
  }
}


export function storeSharedHandoff(
  search: string,
  account: string | null,
  storage: Storage | null = sharedBrowserStorage(),
  clock: () => number = Date.now,
): string | null {
  if (!storage || !account) return null;
  const prefix = sharedPrefix(account);
  try {
    const now = clock();
    const entries: Array<[string, number]> = [];
    const remove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const value = JSON.parse(storage.getItem(key) ?? "") as Stored;
        if (
          value.account !== account ||
          typeof value.search !== "string" ||
          !Number.isFinite(value.at) ||
          value.at > now ||
          now - value.at > SHARED_HANDOFF_MAX_AGE_MS
        )
          remove.push(key);
        else entries.push([key, value.at]);
      } catch {
        remove.push(key);
      }
    }
    for (const key of remove) storage.removeItem(key);
    const id = crypto.randomUUID();
    storage.setItem(prefix + id, JSON.stringify({ at: now, search, account } satisfies Stored));
    entries
      .sort((a, b) => a[1] - b[1])
      .slice(0, Math.max(0, entries.length + 1 - HANDOFF_LIMIT))
      .forEach(([key]) => storage.removeItem(key));
    return id;
  } catch {
    return null;
  }
}


export function readSharedHandoff(
  id: string | null | undefined,
  account: string | null,
  storage: Storage | null = sharedBrowserStorage(),
  session: Storage | null = browserStorage(),
  clock: () => number = Date.now,
  consume = true,
): string | null {
  if (!id || !account || !storage) return null;
  const key = sharedPrefix(account) + id;
  try {
    const stored = JSON.parse(storage.getItem(key) ?? "") as Stored;
    const now = clock();
    if (
      stored.account !== account ||
      typeof stored.search !== "string" ||
      !Number.isFinite(stored.at) ||
      stored.at > now ||
      now - stored.at > SHARED_HANDOFF_MAX_AGE_MS
    ) {
      storage.removeItem(key);
      return null;
    }

    try {
      session?.setItem(HANDOFF_PREFIX + id, JSON.stringify(stored));
    } catch {}
    if (consume) storage.removeItem(key);
    return stored.search;
  } catch {
    try {
      storage.removeItem(key);
    } catch {}
    return null;
  }
}


export function peekSharedHandoff(id: string | null | undefined, account: string | null) {
  return readSharedHandoff(id, account, undefined, undefined, undefined, false);
}


export function exploreFromHereUrl(
  path: string,
  params: string,
  storage: Storage | null = browserStorage(),
  options: {
    account?: string | null;
    shared?: boolean;
    sharedStorage?: Storage | null;
    clock?: () => number;
  } = {},
): string | null {
  const explore = exploreNameOf(path);
  if (!explore) return null;
  const search = cleanSearch(params);
  const id = options.shared
    ? storeSharedHandoff(search, options.account ?? null, options.sharedStorage, options.clock)
    : storeHandoff(search, storage, options.clock, options.account);
  const url = new URLSearchParams({ explore });
  if (id) url.set("handoff", id);
  return `/explore?${url}`;
}
