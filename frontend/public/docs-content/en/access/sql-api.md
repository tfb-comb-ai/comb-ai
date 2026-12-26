The PG port is Cube Core's **SQL API**: it speaks the PostgreSQL protocol, so psql, DBeaver, DataGrip, Python and most BI tools connect directly. Queries are still computed by the semantic layer, row access still applies, and only views can be queried.

## Connection parameters

| Parameter | Value                                                                                    |
| --------- | ---------------------------------------------------------------------------------------- |
| Host      | The address your administrator exposed (usually the platform's own host)                 |
| Port      | `15432` by default                                                                       |
| User      | The **semantic model ID**, e.g. `demo_sales_operations`                                  |
| Password  | Your **personal access token** (starts with `pat_`; see the [overview](access/overview)) |
| Database  | Anything; not used for authentication                                                    |
| SSL       | As shown on the Model access page: `require` for an encrypted address, off when direct   |

One connection serves one model: to query another model, connect again with that model ID as the user.

```bash
PGPASSWORD="$SHUZI_TOKEN" psql \
  "host=<host> port=15432 user=demo_sales_operations dbname=shuzi sslmode=disable"
```

```python
import os

import psycopg

with psycopg.connect(
    host="<host>",
    port=15432,
    user="demo_sales_operations",  # semantic model ID
    password=os.environ["SHUZI_TOKEN"],
    dbname="shuzi",
    sslmode="disable",
) as conn:
    rows = conn.execute(
        "SELECT channel, MEASURE(net_revenue) FROM sales_overview GROUP BY 1 ORDER BY 2 DESC"
    ).fetchall()
```

The examples above connect directly on an internal network. When the Model access page shows an encrypted address, use `sslmode=require` instead (the examples on that page already do).

DBeaver, DataGrip and BI tools: create a **PostgreSQL** connection and fill in the table above. Set the SSL mode to `require` for an encrypted address, or turn SSL off for a direct connection.

## Writing SQL

Each view is a table; its dimensions and measures are columns. **Wrap measures in `MEASURE()`** and group by the dimensions:

```sql
-- Which views exist (only views are listed; cubes and physical tables are not)
SELECT table_name FROM information_schema.tables WHERE table_schema = 'public';

-- Net revenue by channel
SELECT channel, MEASURE(net_revenue) AS revenue
FROM sales_overview
GROUP BY 1
ORDER BY 2 DESC;

-- Monthly totals: DATE_TRUNC sets the time granularity, WHERE filters
SELECT DATE_TRUNC('month', event_date) AS month, MEASURE(order_count)
FROM sales_overview
WHERE channel = 'Store'
GROUP BY 1
ORDER BY 1;
```

Subqueries, CTEs and window functions work too (e.g. `RANK() OVER (ORDER BY MEASURE(net_revenue) DESC)`), and row access applies to all of them. The syntax follows Cube's official SQL API documentation.

## Limitations to know

- **Cube itself has no SSL.** Connecting directly to its port sends the token in clear text, so do that only on an internal network, a VPN or an SSH tunnel. To open it to the public, put a TLS proxy in front (see below); never expose the port directly to the internet.
- **Amounts come back as floats**; that is how the Cube SQL API behaves. When you need exact cents (reconciliation, financial statements), use the [JSON API](access/json-api).
- **Views only.** Naming a cube directly fails with `Table or CTE … not found`.
- **One data snapshot per connection.** Queries on one connection never mix old and new data; reconnect after a data refresh to read new data. If a connection outlives its snapshot (more than a day without reconnecting) the query fails and asks you to reconnect instead of returning empty results.
- **After a token is revoked or the account disabled**, open connections are refused on their next query.
- **Queries are rate-limited**: by default at most 600 per account per minute (administrators adjust it with `PG_PORT_QUERIES_PER_MINUTE`). Over the limit the query fails with a "queries too frequent" error; the connection stays open, so retry shortly.
- **Failed logins only say `password authentication failed`**, whether the token is wrong, the model does not exist or you lack permission (Cube does not pass the reason on). Call `GET /semantic-models/published` on the JSON API with the same token to check the model ID and your access.
- Read-only: no writes.

## Administrators: exposing the port

The deployment config sets `CUBEJS_PG_SQL_PORT=15432` on the Cube service and maps the port on `CUBE_BIND_HOST` (bound to localhost by default); change the host port with `CUBE_SQL_PORT`. To let clients on your internal network connect, set `CUBE_BIND_HOST` to an internal address and redeploy Cube. Login and the per-query checks call back to the platform backend (`/api/v1/internal/cube/sql-auth` and `/sql-session`) with the same service secret as the model callbacks.

### Opening it to the internet

The Cube SQL API has no SSL, so put a TLS proxy that supports PostgreSQL SSL negotiation (for example a Traefik TCP router) in front of it, terminate TLS there and forward to Cube on the internal network:

1. The proxy listens on the public port with a certificate matching the public host name. Include `postgresql` in the ALPN list of the TLS options, otherwise PostgreSQL 17 and newer clients cannot connect.
2. Refuse unencrypted connections, and limit concurrent connections and new connections per IP.
3. Set `CUBE_SQL_PUBLIC_ENDPOINT=<host>:<port>` in `production.env` and redeploy. The Model access page and its examples then use that address with `sslmode=require`.

Give tokens you hand out an expiry date, use a separate account per consumer and grant only the models they need.
