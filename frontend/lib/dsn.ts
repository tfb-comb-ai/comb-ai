









export type DsnParts = {
  host: string;
  port: string;
  database: string;
  username: string;

  secret: string;

  extra: string;
};

export const EMPTY_PARTS: DsnParts = {
  host: "",
  port: "",
  database: "",
  username: "",
  secret: "",
  extra: "",
};


export function secretRef(name: string): string {
  return `{{secret.${name}}}`;
}


export function secretName(ref: string): string {
  return /^\{\{\s*secret\.([^}\s.]+)\s*\}\}$/.exec(ref)?.[1] ?? "";
}







export function pickableCredentials<T extends { code: string; space_id?: string | null }>(
  list: T[],
  spaceId: string | null | undefined,
): T[] {
  const byCode = new Map<string, T>();
  for (const item of list) {
    if (item.space_id && item.space_id !== spaceId) continue;
    const kept = byCode.get(item.code);
    if (!kept || item.space_id) byCode.set(item.code, item);
  }
  return [...byCode.values()];
}







export function buildDsn(
  driver: string,
  parts: DsnParts,
  databaseParam = "",
  isFile = false,
): string {
  if (!driver) return "";

  if (isFile) return parts.database ? `${driver}:///${parts.database}` : "";

  const auth = parts.username
    ?
      encodeURIComponent(parts.username) + (parts.secret ? `:${parts.secret}` : "") + "@"
    : "";
  const hostPort = parts.host + (parts.port ? `:${parts.port}` : "");

  const query: string[] = [];
  if (databaseParam && parts.database) {
    query.push(`${databaseParam}=${encodeURIComponent(parts.database)}`);
  }
  if (parts.extra) query.push(parts.extra);

  const path = databaseParam ? "/" : `/${parts.database}`;
  return `${driver}://${auth}${hostPort}${path}${query.length ? `?${query.join("&")}` : ""}`;
}









export function swapDriver(dsn: string, driver: string): string {
  const at = dsn.indexOf("://");
  return at < 0 || !driver ? dsn : `${driver}://${dsn.slice(at + 3)}`;
}


const DSN =
  /^([A-Za-z0-9+_.-]+):\/\/(?:([^:@/]*)(?::([^@]*))?@)?([^:/?]*)(?::(\d+))?(?:\/([^?]*))?(?:\?(.*))?$/;







export function parseDsn(dsn: string, databaseParam = "", isFile = false): DsnParts | null {
  if (!dsn) return { ...EMPTY_PARTS };
  if (isFile) {
    const file = /^[A-Za-z0-9+_.-]+:\/\/\/?(.*)$/.exec(dsn)?.[1];
    return file === undefined ? null : { ...EMPTY_PARTS, database: file };
  }

  const m = DSN.exec(dsn);
  if (!m) return null;
  const [, , user = "", secret = "", host = "", port = "", path = "", query = ""] = m;

  let database = path;
  let extra = query;
  if (databaseParam) {

    const kept: string[] = [];
    database = "";
    for (const pair of query ? query.split("&") : []) {
      const [k, v = ""] = pair.split("=");
      if (k === databaseParam) database = decodeURIComponent(v);
      else kept.push(pair);
    }
    extra = kept.join("&");
    if (path) return null;
  }

  const parts: DsnParts = {
    host,
    port,
    database,
    username: safeDecode(user),
    secret,
    extra,
  };

  return buildDsn(m[1], parts, databaseParam) === dsn ? parts : null;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
