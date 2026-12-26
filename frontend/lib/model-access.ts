











export type AccessTarget = {

  origin: string;
  pgHost: string;
  pgPort: number;

  pgTls?: boolean;
  modelId: string;
  view: string;

  measure?: string;
  dimension?: string;
};

export const PG_DEFAULT_PORT = 15432;


export function pgEndpoint(endpoint: string | undefined, host: string) {
  const cut = endpoint?.lastIndexOf(":") ?? -1;
  return endpoint && cut > 0
    ? { pgHost: endpoint.slice(0, cut), pgPort: Number(endpoint.slice(cut + 1)), pgTls: true }
    : { pgHost: host, pgPort: PG_DEFAULT_PORT, pgTls: false };
}


export const pgIdent = (name: string) =>
  /^[a-z_][a-z0-9_]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`;

export function nativeQuery(t: AccessTarget) {
  const q = (member: string) => `${t.view}.${member}`;
  return {
    model_id: t.modelId,
    view: t.view,
    query: {
      ...(t.measure ? { measures: [q(t.measure)] } : {}),
      ...(t.dimension ? { dimensions: [q(t.dimension)] } : {}),
      ...(t.measure ? { order: [[q(t.measure), "desc"]] } : {}),
      limit: 100,
    },
  };
}


export function pgQuery(t: AccessTarget): string {
  const columns = [
    ...(t.dimension ? [pgIdent(t.dimension)] : []),
    ...(t.measure ? [`MEASURE(${pgIdent(t.measure)})`] : []),
  ];
  const lines = [`SELECT ${columns.join(", ") || "*"}`, `FROM ${pgIdent(t.view)}`];
  if (t.dimension && t.measure) lines.push("GROUP BY 1", "ORDER BY 2 DESC");
  lines.push("LIMIT 100;");
  return lines.join("\n");
}

const indent = (text: string, spaces: number) =>
  text
    .split("\n")
    .map((line, i) => (i === 0 ? line : " ".repeat(spaces) + line))
    .join("\n");


export function jsonApiSnippets(api: string, request: unknown) {
  const body = JSON.stringify(request, null, 2);
  return {
    curl: `curl -s ${api}/query \\
  -H "Authorization: Bearer $SHUZI_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '${body.replaceAll("'", "'\\''")}'`,
    python: `import os, requests

resp = requests.post(
    "${api}/query",
    headers={"Authorization": f"Bearer {os.environ['SHUZI_TOKEN']}"},
    json=${indent(body, 4)},
    timeout=60,
)
resp.raise_for_status()
result = resp.json()
for row in result["data"]:  # amounts are decimal strings: parse with Decimal
    print(row)
# more rows? send the same body again with "cursor": result["next_cursor"]`,
    javascript: `const resp = await fetch("${api}/query", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.SHUZI_TOKEN}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(${indent(body, 2)}),
});
const { data, next_cursor } = await resp.json();
console.table(data);`,
  };
}


export const psqlSnippet = (
  t: Pick<AccessTarget, "pgHost" | "pgPort" | "pgTls" | "modelId">,
  sql: string,
) =>
  `PGPASSWORD="$SHUZI_TOKEN" psql \\
  "host=${t.pgHost} port=${t.pgPort} user=${t.modelId} dbname=shuzi sslmode=${t.pgTls ? "require" : "disable"}" \\
  -c "${sql.replaceAll("\n", " ").replaceAll('"', '\\"')}"`;


export function mcpClientSnippets(mcpUrl: string) {
  return {
    claudeCode: `claude mcp add --transport http shuzi ${mcpUrl} \\
  --header "Authorization: Bearer $SHUZI_TOKEN"`,
    config: JSON.stringify(
      {
        mcpServers: {

          shuzi: { url: mcpUrl, headers: { Authorization: "Bearer ${env:SHUZI_TOKEN}" } },
        },
      },
      null,
      2,
    ),
  };
}

export function accessSnippets(t: AccessTarget) {
  const api = `${t.origin}/api/v1`;
  const sql = pgQuery(t);
  const json = jsonApiSnippets(api, nativeQuery(t));

  const mcpUrl = `${api}/mcp`;
  const mcp = {
    ...mcpClientSnippets(mcpUrl),
    curl: `curl -s ${mcpUrl} \\
  -H "Authorization: Bearer $SHUZI_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "cube_query", arguments: nativeQuery(t) },
  }).replaceAll("'", "'\\''")}'`,
  };

  const pg = {
    psql: psqlSnippet(t, sql),
    python: `import os, psycopg

with psycopg.connect(
    host="${t.pgHost}",
    port=${t.pgPort},
    user="${t.modelId}",  # user name = semantic model ID
    password=os.environ["SHUZI_TOKEN"],  # password = personal API token
    dbname="shuzi",  # any name; not used for auth
    ${t.pgTls ? 'sslmode="require",' : 'sslmode="disable",  # Cube SQL API has no SSL'}
) as conn:
    for row in conn.execute("""
${sql}
"""):
        print(row)`,
    sql,
  };

  const excel = {
    powerQuery: `let
    Token = "<personal API token>",
    Body = Json.FromValue(${mValue(nativeQuery(t), 4)}),
    Response = Json.Document(
        Web.Contents(
            "${api}/query",
            [
                Headers = [Authorization = "Bearer " & Token, #"Content-Type" = "application/json"],
                Content = Body
            ]
        )
    ),
    Rows = Table.FromRecords(Response[data])
in
    Rows`,
  };

  return { json, mcp, pg, excel };
}


export function mValue(value: unknown, depth = 0): string {
  const pad = " ".repeat(depth);
  if (Array.isArray(value)) return `{${value.map((v) => mValue(v, depth)).join(", ")}}`;
  if (value && typeof value === "object") {
    const fields = Object.entries(value).map(
      ([k, v]) =>
        `${pad}    ${/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : `#"${k}"`} = ${mValue(v, depth + 4)}`,
    );
    return `[\n${fields.join(",\n")}\n${pad}]`;
  }
  if (typeof value === "string") return `"${value.replaceAll('"', '""')}"`;
  return String(value);
}
