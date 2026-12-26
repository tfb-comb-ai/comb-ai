








export interface TableSampleRequest {
  name: string;

  database: string | null;
  queryKey: readonly unknown[];
}

export function tableSampleRequest(
  name: string,
  database: string | null | undefined,
): TableSampleRequest {
  const domain = database || null;
  return { name, database: domain, queryKey: ["sql-table-sample", domain, name] };
}








export function tableSampleUrl(
  name: string,
  version: string | null = null,
  database: string | null = null,
): string {
  const query = new URLSearchParams();
  if (version) query.set("version", version);
  if (database) query.set("database", database);
  const queryString = query.toString();
  return `/sql/tables/${encodeURIComponent(name)}/sample${queryString ? `?${queryString}` : ""}`;
}
