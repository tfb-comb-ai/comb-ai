MCP (Model Context Protocol) lets AI clients such as Claude, Cursor, Doubao (豆包工作) and ChatGPT call semantic models directly. The platform exposes a **Streamable HTTP** endpoint; the AI reads models, queries data and finds reports through a set of tools, and, if you have edit permission, can change definitions and apply them. It never sees physical tables, and it has exactly your permissions. The workspace's AI assistant uses the same read-only tools (it cannot use the write tools: it only proposes, and you approve on a card).

This page is the technical reference. If you just want to use Comb AI in Doubao Work, ChatGPT, Claude and similar tools, [Using Comb AI in AI tools](access/ai-tools) is all you need.

Endpoint: `https://<platform>/api/v1/mcp`. Prefer OAuth (the client opens the platform authorization page itself; no token). When calling from your own program, send `Authorization: Bearer $SHUZI_TOKEN`. See [Two ways to authenticate](#two-ways-to-authenticate) below.

## Tools

The tools in this table are read-only (each one carries `readOnlyHint` in `tools/list`) and never change anything; the write tools are under [Change and apply](#change-and-apply). A platform admin can turn individual tools off under Settings → AI providers → Platform MCP tools: turned-off tools are no longer listed and calls to them are refused.

| Tool                    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `space_list`            | The spaces you can enter: id, name, personal / team, whether it is yours, a human-readable name (someone else's personal space says whose; when the platform does not share people's names with AI clients it reads "another member's personal space (first 8 characters of the id)"), and your access and roles there. Every personal space is named "Personal space", so names repeat: always refer to a space by the id given here. The workspace's AI assistant does not have it (its conversation already belongs to one space) |
| `cube_list_models`      | The published models and views you can call (from every space you have access to, with the space name); `search` matches names, descriptions, members and synonyms                                                                                                                                                                                                                                                                                                                                                                   |
| `cube_get_metadata`     | A model's authorized fields (title, type, format); `search` filters members (also by the [synonyms](modeling/fields) set when modeling), `include_sql` adds SQL, `outline` gives just an outline (views, member names and labels)                                                                                                                                                                                                                                                                                                    |
| `cube_query`            | Runs a query; same arguments as the [JSON API](access/json-api) `POST /query` body; decimal amounts. Also accepts `compareDateRange` (multi-period comparison, compiled into one column per period; the `request` in the result can be rerun); use `responseFormat: "compact"` for much smaller results with many rows                                                                                                                                                                                                               |
| `cube_sql`              | Compiles a query without running it and returns the generated SQL (same as the JSON API's `POST /query/sql`)                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cube_sql_query`        | Queries the semantic layer in SQL (same as the [PG port](access/sql-api)) under your own permissions and row-level permissions, views only; numbers are floats, use `cube_query` for exact amounts                                                                                                                                                                                                                                                                                                                                   |
| `cube_values`           | The values a dimension actually has in the data (under your permissions)                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `cube_profile`          | A view's data range: earliest and latest value of each time dimension                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cube_validate_query`   | Compiles a query without running it and suggests the closest member for typos                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `cube_compare`          | Period-over-period comparison and attribution, with differences and shares computed by the platform                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cube_pre_aggregations` | The pre-aggregations a model defines (read-only). Pre-aggregations are currently disabled on the platform: definitions are kept but have no effect, every status is `disabled`, and all queries read the source tables directly                                                                                                                                                                                                                                                                                                      |
| `metric_search`         | Finds metrics                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `report_search`         | Finds existing reports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `report_get`            | Reads which models, measures, dimensions and filters a report uses                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `code_list` and 5 more  | Read data-factory definitions, changes and build status (read-only, secrets masked)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

An AI usually goes in this order: `cube_list_models` to find a model, `cube_get_metadata` to see its dimensions and measures, then `cube_query` to fetch data.

Results about models, reports, metrics and the data factory carry a `space` object (`id`, `name`, `kind`, `mine`, `display_name`) saying which space they are in; the old `space_id` / `space_name` fields stay. When you can enter several spaces and the AI is unsure which one you mean, it calls `space_list` first or asks you.

Data scope applies here just as in reports:

- **Row access**: only rows you may see are returned ([row access](modeling/row-permissions)).
- **View and field permissions (access groups)**: when a model turns them on, views not granted to you are not listed and cannot be queried (`cube_list_models` says how many views are not granted, and query errors give the reason); fields not granted to you are not in the metadata; fields set to "Hide values" can be queried but their values are empty, and they cannot be used to filter or sort.
- **When nothing comes back**: call `cube_my_access` (argument `model_id`) to see your own row, view and field permissions on a model; when a query returns 0 rows because the row-level rules have no rows for you, the result's `status.access` says so.
- **Detail rows**: `ungrouped` in `cube_query` (no aggregation, one row per record) needs export permission on the model, up to 5,000 rows.

`query.responseFormat` in `cube_query` works as in the JSON API (`compact` = `{members, dataset}`, `columnar` = `{members, columns}`); `compact` keeps large results from filling the model's context. `compareShape: "cube"` returns a multi-period comparison in Cube's own multi-result shape. See Result shapes and Multi-period comparison in the [JSON API](access/json-api). The assistant in the workbench is not affected: it still gets one object per row.

## Change and apply

People with edit permissions can let an AI change semantic models, datasets, table assets, workflows and reports over MCP, through **the same flow as the editor pages**:

| Tool                | What it does                                                                                                                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code_save`         | Save a change into **your own** edit stash (models, datasets, table assets, workflows) or draft (reports). Nothing goes live and nobody else sees it; the editor shows it                                                   |
| `code_apply_check`  | The check the editor runs before Apply: blockers, reports it would break, renames; returns a `check_id` (reports need no check)                                                                                             |
| `code_apply`        | The editor's Apply: reports take effect at once, models / datasets are deployed in the background; in spaces that need approval it becomes a **review request**. Marked `destructiveHint`, so clients usually ask you first |
| `code_apply_status` | Progress and result of one apply                                                                                                                                                                                            |

- **Permissions are exactly the editor's**: without e.g. "Edit models", on someone else's report, or for changes that need a platform admin, the apply is refused and the tool says which permission is missing. Saving into your own stash / draft is always allowed (only you see it).
- The AI reads with `code_get` first (`change="stash"` when you have unapplied edits in the editor) and preferably writes `ops` (only the parts it changes): `code_get` masks secret-looking values and the platform refuses to write a mask back. If someone changed it after it was read, saving reports a conflict; read again.
- Only **personal access tokens** ("AI clients only (MCP)" tokens need `mcp:write` ticked) and **OAuth grants with `mcp:write`** can use them; the workspace's AI assistant does not see these tools (it still only proposes, you approve on the card). A client authorized with `mcp:read` only gets 403 `insufficient_scope` and asks you to authorize again.
- People are left out by default: apply records carry no creator or approver, and table assets are read without their owner. A platform admin can turn on "Share people's names with AI clients" under "Settings → AI providers", in "Platform MCP tools"; results then include those people's names (external AI clients and cloud-hosted LLMs will see them). User IDs are never shared, and `CODEOWNERS` cannot be read over MCP. A table asset created over MCP cannot set its owner; pick one in the editor.
- Deleting is not available; model changes whose renames need reports rewritten must be applied in the editor. Every apply is audited (via MCP, which client), and the commit message ends with `MCP-Client: <client name / pat>`.

In Claude Code or Doubao just say "add an order-count measure to the sales model, check it and apply"; the AI saves, checks, tells you the result, and applies only after you confirm.

## Propose only, you approve

If you lack edit permission, or want to review before anything takes effect, use the assistant service's MCP endpoint `https://<platform>/api/v1/assistant/mcp` (Office files are here too). Its tools only **store a proposal** and return an approval link; you open the link, check what changes on the platform's card, and approve — the write happens then, with your permissions.

| Tool                                     | What it does                                               |
| ---------------------------------------- | ---------------------------------------------------------- |
| `propose_report_edit`                    | Propose changing or creating charts, dashboards, data apps |
| `propose_model_edit`                     | Propose changing or creating semantic models, datasets     |
| `office_files`, `office_read` and 4 more | List and read your Office files, propose changes, preview  |

Proposal conversations are grouped at the top of the AI assistant history as "External proposals awaiting approval". With OAuth, this endpoint needs the `mcp:propose` scope.

## Connect Claude Code, Cursor and other clients

Without a request header the client uses OAuth: on the first call a browser opens for you to sign in to the platform and approve (an administrator must have turned on external AI clients). The plugin package with skills is on the Connect to AI platforms page; see [Using Comb AI in AI tools](access/ai-tools#claude-code--cursor).

```bash
claude mcp add --transport http shuzi https://<platform>/api/v1/mcp
```

Cursor is configured in `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project); other clients that support remote MCP look similar:

```json
{
  "mcpServers": {
    "shuzi": { "type": "http", "url": "https://<platform>/api/v1/mcp" }
  }
}
```

Only when the client doesn't support OAuth, or can't reach the platform's authorization page, add the header `Authorization: Bearer ${SHUZI_TOKEN}` (Claude Code: `--header "Authorization: Bearer $SHUZI_TOKEN"`; Cursor: `"headers": { "Authorization": "Bearer ${env:SHUZI_TOKEN}" }`), using an "AI clients only (MCP)" token; see [Two ways to authenticate](#two-ways-to-authenticate).

## Local program (STDIO)

The platform only exposes an HTTP endpoint. For clients that only support STDIO, or when the platform is on an intranet the client's cloud cannot reach, bridge STDIO to the platform on your own computer with the open-source [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) (MIT; needs Node.js 18 or later):

```json
{
  "mcpServers": {
    "shuzi": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://<platform address>/api/v1/mcp",
        "--transport",
        "http-only",
        "--header",
        "Authorization:${SHUZI_AUTH}"
      ],
      "env": { "SHUZI_AUTH": "Bearer pat_…" }
    }
  }
}
```

- Use an "AI clients only (MCP)" token for `pat_…` (see [two ways to authenticate](#two-ways-to-authenticate)), with an expiry, and don't share it with scripts.
- Keep the token in the environment variable, not in the arguments (arguments show up in the process list). Do not put a space inside `Authorization:${SHUZI_AUTH}`.
- Requests are sent from your computer, so it is enough that your computer can reach the platform; permissions are still those of the token's owner.
- Without `--header` and `env`, `mcp-remote` uses OAuth instead: it opens a browser for you to sign in to the platform and approve (a platform administrator must have turned on External AI clients).
- For the propose-only endpoint, use `https://<platform address>/api/v1/assistant/mcp`.

## Two ways to authenticate

Use OAuth whenever the client supports it; use a personal access token only when the client doesn't support OAuth or the platform is intranet-only.

- **MCP OAuth 2.1 (preferred)**: the client gets a 401 when it connects and runs the authorization flow itself — it opens the platform's authorization page, you sign in and approve, and the client receives a token that **only works on the MCP interface** (1 hour, renewed automatically). A platform administrator must first turn on Settings → AI providers → External AI clients (OAuth), and the platform's public address must be configured. The first authorization shows the client's name, the site it returns to and the permissions it asks for; you can revoke it later under Connect to AI platforms → Authorized apps, where each row is one client on one device and shows the device (system and browser) and IP you approved from, plus the IP of the machine the client runs on — revoke anything you don’t recognize. Clients can register dynamically or use a client metadata document (its address must be allowed in Outbound access).
- **A token in the request header**: `Authorization: Bearer <personal access token>`, which works with Claude Code, Cursor and STDIO above. For an AI client, create the token under Settings → Personal access tokens with the purpose set to "AI clients only (MCP)", tick the permission groups to grant (the same groups as the OAuth consent page; the four read-only groups are ticked by default) and set an expiry; don't share it with scripts. Such a token only works with MCP (the platform's `/api/v1/mcp`, and the propose-only endpoint below when `mcp:propose` is ticked); it cannot be used on the JSON API, the PG port or web pages, so a leak is limited to the groups you ticked. A token whose purpose is "All APIs" acts as you on every platform API — **never give it to a third party**.

Either way the client has exactly your permissions, and row-level permissions still apply.

OAuth grants are given **in groups** ("AI clients only (MCP)" personal access tokens use the same groups): the consent page lists each group with a checkbox and you can untick the ones you don't want to give (at least one must stay). The client only sees and can only call the tools in the groups you granted; calling anything else returns 403 `insufficient_scope`:

| Scope         | Tools                                                                                                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mcp:query`   | Query: `space_list`, `cube_list_models`, `cube_get_metadata`, `cube_query`, `cube_values`, `cube_profile`, `cube_validate_query`, `cube_compare`                                               |
| `mcp:sql`     | SQL: `cube_sql`, `cube_sql_query`                                                                                                                                                              |
| `mcp:reports` | Reports & metrics: `report_search`, `report_get`, `metric_search`                                                                                                                              |
| `mcp:factory` | Data factory (read-only): `code_list`, `code_get`, `change_get`, `factory_status`, `code_example`, `code_validate`, `cube_pre_aggregations`                                                    |
| `mcp:source`  | Query data sources: `source_query`. Runs read-only SQL on source tables while building datasets or models; needs the Preview datasets permission. The rows returned go to this AI tool's model |
| `mcp:write`   | Change & apply: `code_save`, `code_apply_check`, `code_apply`, `code_apply_status`                                                                                                             |
| `mcp:propose` | Propose only, you approve (the proposal endpoint below)                                                                                                                                        |
| `mcp:read`    | Umbrella: the first four groups (query, SQL, reports, data factory read-only); the default when a client asks for no scope                                                                     |

`mcp:source` is not part of `mcp:read`, so clients you authorized earlier don't get it; a personal access token for "all APIs" doesn't carry it either, so create a separate token with `mcp:source` ticked. When a client asks for it, the consent page leaves it unticked and you tick it yourself. It returns raw data that row-level permissions on semantic models don't cover and that isn't a standard metric; business questions still use `cube_query`.

Columns whose names or values look like phone numbers, emails, ID or bank card numbers are shown as "[已遮蔽]" (masked) in the results, and such values in the SQL are replaced in the call log. This only guards against accidental exposure: an alias or a concatenated value is no longer recognized. For truly sensitive columns, revoke read access on the database account.

A SQL Server connection must use a **read-only database account**: the platform's read-only check only verifies that the statement is a SELECT and cannot stop functions or linked servers that write data. The 50-second limit is also not enforced on SQL Server; a query runs until the timeout configured on the connection.

A platform administrator can set the groups each client may use at most (External AI clients → client list). Tightening it applies to tokens the client already holds from their next request. An "AI clients only (MCP)" personal access token is limited to the groups ticked when it was created; calling another group returns 403 and you need a new token that includes it. Personal access tokens whose purpose is "All APIs" are not limited by scope, except that they never include `source_query`.

## Doubao Work: company-wide setup and troubleshooting

For members installing the plugin and authorizing it themselves, see [Using Comb AI in AI tools](access/ai-tools#doubao-work). This section is for platform and Doubao Work administrators: preparing the platform, creating a company-wide connector, authorization policy and troubleshooting.

### Check the platform side first

Before using OAuth (each member with their own permissions), a platform administrator completes these four items. Skip them if you only use a token in the request header.

1. The switch under Settings → AI providers → External AI clients (OAuth) is on.
2. The platform has a public HTTPS address that Doubao can reach (when Doubao runs as a cloud service, the platform must be reachable from the internet).
3. Both commands below, run from your own computer, return JSON. A web page, a 404 or no response means the gateway in front of the platform does not forward `/.well-known/`; ask operations to follow the "front proxy" section of the deployment manual:

   ```bash
   curl -s https://<platform address>/.well-known/oauth-protected-resource/api/v1/mcp
   curl -s https://<platform address>/.well-known/oauth-authorization-server
   ```

4. Every address in the returned JSON starts with `https://<platform address>`. An internal address or `http://` means the platform's public address is misconfigured.

### Create the connector in Doubao

A Doubao administrator creates an "MCP connector" in the admin console:

1. Transport type `streamableHttp`, MCP Server URL `https://<platform address>/api/v1/mcp`.
2. Pick one authentication method (prefer OAuth):
   - **MCP OAuth 2.1 (recommended)**: choose "MCP OAuth 2.1" and leave the rest empty. Doubao registers itself and sends people to the platform's authorization page; each member signs in and approves the first time, then uses their own permissions.
   - **Request header** (when the platform has OAuth off or is intranet-only): add the header `Authorization` with the value `Bearer pat_…` — an "AI clients only (MCP)" personal access token made just for Doubao (see [two ways to authenticate](#two-ways-to-authenticate)); replace it before it expires. Everyone uses the token owner's permissions, so this suits personal use.
3. Choose the network option ("intranet only" or reachable from the cloud) to match where the platform runs; both need HTTPS.
4. To let members only propose changes and approve them in the platform themselves (or to work with Office files), create a second connector with the address `https://<platform address>/api/v1/assistant/mcp`; everything else is the same.

### What a member sees the first time

With MCP OAuth 2.1 the experience is the same as "sign in with GitHub" on another site. Members never hand a password or token to Doubao:

1. The first time the connector is used in Doubao, the browser goes to the platform.
2. Sign in if needed (the platform's sign-in method, such as company SSO or Feishu).
3. A consent page shows which client is asking, which site you return to, and which permission groups it wants. Untick the groups you do not want to give, then approve.
4. The browser returns to Doubao, which shows the connection as active. From then on Doubao calls tools as this member; permissions and row-level permissions are theirs.

The token lasts one hour and renews automatically; after 30 days without use the member authorizes again. Members can see which devices they authorized, and revoke any they don’t recognize, under Connect to AI platforms → Authorized apps: Doubao registers a separate client on each device, so each device is one row, showing the device and IP used to approve.

Members confirm once on each device the first time it connects, and it is remembered after that: Doubao dynamically registers a separate client (with the same name) on each device, and its name and redirect address are self-reported, so the platform cannot verify its identity and never skips the confirmation.

Your organization's administrators can adjust **your organization's authorization policy** under Settings → AI providers (the platform operator finds it in the External AI clients card; administrators of other organizations in the External AI clients tab). It applies only to members of your organization; administrators themselves are not limited by it:

- **Members can authorize on their own** (on by default): when off, only your organization's administrators can authorize external AI clients; members see “Your organization doesn't allow members to authorize external AI clients themselves. Contact your administrator.” on the consent page and cannot approve.
- **Most a member can grant on their own** (no limit by default): a member's consent page lists only the requested groups that are also allowed here, and says which were removed; if none remain, they cannot approve. After tightening, authorizations members already granted use the new scope on their next use or refresh.
- **Trusted sources (no confirmation)** (none by default): one host name per line, such as `claude.ai`, or `*.example.com` (matches exactly one subdomain level). **This only applies to clients that identify themselves by their official domain** (client metadata documents: the client ID is an address on that domain, verified when the platform fetches it). Members authorizing a matching client no longer see the consent page (still limited by the permissions above, still audited, and members can still revoke it). Dynamically registered clients (such as Doubao) always need confirmation.

Platform administrators can also review every registered client under External AI clients → Manage clients: the list shows clients in use by default; you can search by name, redirect host or authorizing user; each row shows the IP it registered from and who authorized it, marked “Verified source” or “No confirmation (policy)” where applicable. You can also cap the permission groups a client may use, block it or delete it.

Another setting that makes this smoother (platform administrator):

- Set the default sign-in for MCP authorization to Feishu, so members already signed in to Feishu usually pass straight through.

### One-step authorization with Feishu

A platform admin first adds a **Feishu** login method under Settings → Sign-in providers:

- Enter the Feishu app's App ID, App Secret and your organization's **tenant key** (`tenant_key`; Feishu accounts of other organizations cannot sign in). In the Feishu open platform, grant the app the permission to read employment info, otherwise the enterprise email is not returned.
- By default the **enterprise email** is matched to an existing platform account, including accounts that already signed in via the company SSO (switch "Automatically link existing accounts"). Admin accounts and emails matching several accounts are not matched automatically; they appear under "Pending Feishu sign-ins" for an admin to bind one by one or in bulk.
- Once the platform is added to the Feishu workplace, opening it inside Feishu signs you in without another login.

### Troubleshooting

| Symptom                                                                                                       | Likely cause                                                                                                                                      | What to do                                                                                                              |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Connecting fails straight away, without going to the platform                                                 | The client cannot fetch the authorization metadata (the two commands in step 3 do not return JSON)                                                | Have operations forward `/.well-known/` on the gateway in front of the platform (deployment manual, "front proxy")      |
| The two commands return JSON, but the 401 from `/api/v1/mcp` without a token has no `WWW-Authenticate` header | The External AI clients switch is off, or the platform has no public address configured                                                           | A platform administrator turns the switch on and sets the public address                                                |
| The platform says the client is invalid or the redirect address is wrong                                      | What the client registered differs from what it sent, or an administrator blocked this client                                                     | Check its status in the client list under External AI clients; delete it and reconnect from Doubao (it registers again) |
| After signing in: no permission, or the account does not exist                                                | The member has no platform account, or the Feishu account was not matched                                                                         | An administrator creates the account or binds it under "Pending Feishu sign-ins"                                        |
| Connected, but no tools are listed, or calls fail with 403 `insufficient_scope`                               | That permission group was not ticked on the consent page, or is outside the cap set for this client or the cap your organization sets for members | Authorize again and tick it, or have an administrator raise the cap                                                     |
| Connected, but a tool says "no permission" or returns nothing                                                 | Permissions and row-level permissions are the member's own                                                                                        | It should match what they see in platform reports; if not, ask an administrator                                         |

## Calling it without a client

The endpoint speaks plain JSON-RPC 2.0, so you can debug it with curl. The `arguments` of `tools/call` are exactly the JSON API request body:

```bash
curl -s https://<platform>/api/v1/mcp \
  -H "Authorization: Bearer $SHUZI_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc": "2.0", "id": 1, "method": "tools/call",
       "params": {"name": "cube_query", "arguments": {
         "model_id": "demo_sales_operations", "view": "sales_overview",
         "query": {"measures": ["sales_overview.net_revenue"], "dimensions": ["sales_overview.channel"], "limit": 10}}}}'
```

The result is in `result.structuredContent` (and as JSON text in `result.content[0].text`).

When the call itself is wrong (arguments fail validation; a member, view, filter value or date is wrong; the model doesn't exist or you lack permission; the row limit is exceeded), the query engine fails, or an admin turned the tool off, you get a normal result (HTTP 200) with `isError` true and two text blocks in `content`: the first is the reason (fix the call accordingly — a misspelled member comes with the closest candidates), the second is JSON for programs:

```json
{ "error": { "code": "INVALID_PARAMS", "message": "…", "retryable": false } }
```

| `code`                 | When                                                                                                                                                                                                        | `retryable` |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `INVALID_PARAMS`       | Arguments fail validation (`details.errors` says which), a member / filter value / date is wrong (`details.candidates` lists candidates), the model is outside the current space, the row limit is exceeded | No          |
| `NOT_FOUND`            | The model, view, report or resource doesn't exist or you can't see it (not distinguished)                                                                                                                   | No          |
| `FORBIDDEN`            | A specific permission is missing, e.g. export or edit                                                                                                                                                       | No          |
| `UPSTREAM_UNAVAILABLE` | The query engine or another upstream failed or timed out (`retryable` is false when the query engine or database itself stopped the query, see the next section)                                            | **Yes**     |
| `TOOL_DISABLED`        | A platform admin turned the tool off                                                                                                                                                                        | No          |
| `REJECTED`             | Anything else that was refused (conflict, too large, too frequent)                                                                                                                                          | No          |

`retryable` means "could the exact same call succeed if repeated", not "will it work after fixing". Error results carry no `structuredContent`. Only a malformed request is a JSON-RPC `error`: unknown tool or `arguments` not an object (`-32602`), unknown method (`-32601`), bad version or headers (HTTP 400 / 404 for 2026-07-28 requests as the spec requires, HTTP 200 for handshake versions). An OAuth token whose scopes don't cover the tool gets HTTP 403 with `WWW-Authenticate`, so the client can re-authorize.

### Slow queries: check the estimate, keep waiting after a timeout

For external clients the platform answers a tool call within 50 seconds at most (ahead of the client's and gateway's own timeouts). On large views (especially big tables queried directly in the data warehouse) a single query can take several minutes:

- **Estimate first**: when `cube_validate_query` passes it includes `estimate`, based on the last 7 days of queries on that view: a `level` (`fast`; `slow`, near or above 50 seconds; `likely_timeout`, mostly timed out recently; `unknown`, no history), plus the sample count, the seconds within which half / nine in ten queries finished (`p50_seconds` / `p90_seconds`; `*_at_least` means "at least this long", because those records themselves timed out), the number of timeouts and the typical result row count; `same_query` is added when identical queries were run. `hints` are history-free signals: `no_time_range_or_filter`, `no_limit`, `warehouse_direct` (the model queries the data warehouse directly). Only statistics are returned — never what others queried or who. Row counts are result rows, not table size.
- **Keep waiting after a timeout**: when `cube_query` times out and `details.state` is `running`, the query engine has accepted the query and is still queuing or executing it; **calling again right away with exactly the same arguments** waits on that same query instead of starting over (`details.waited_seconds` is how long this call waited, `retry_after_seconds` how soon to call again, `estimate` as above). Waiting too long between calls (a queued query nobody waits for is dropped after two minutes) may mean starting over. When `details.reason` is `engine_timeout` the query engine or database has already stopped the query (it exceeded their own execution limit): repeating it won't help (`retryable` is false) — add a time range or filters, or fewer dimensions.

### `status` at the top of a result: succeeded or empty, how fresh the data is

Results of `cube_query`, `cube_compare` and `cube_sql_query` (and the first three fields for `cube_values`) start with a `status`:

- `outcome`: `ok`, or `empty` — **the query ran successfully and really returned 0 rows** (not an error; an error is always `isError`). For an empty result, check filter values and the time range first; `hint` lists the closest values found in the data.
- `rows` is how many rows came back; `complete` is false when rows are still missing (another page, truncated, the row-level cap reached).
- `data_as_of`: when the oldest piece of data this query read was produced (when a model reads several datasets, the oldest one decides); `live: true` means some tables are read directly from the data warehouse in real time and have no "as of".
- `refresh`: only present when something is wrong — `state` is `failed` (the latest refresh of a dataset the model reads failed) or `blocked` (the dataset has a newer version but the model hasn't switched to it for over half an hour), with `at` and a fixed `reason` (never the raw error); `stale: true` means the dataset's schedule has an "alert when no success for N hours" setting and the data is already older than that.
- `message`: one sentence for text-only clients when the result is empty or the refresh has a problem. When `refresh` or `stale` appears, tell the user how old the data is and that it may not be current.

When this information can't be read it is simply left out; the query itself is unaffected.

The platform MCP carries an icon: the handshake result's `serverInfo` and the serverInfo in every result's `_meta` carry `icons` (the Comb AI logo, included only when the platform's public address is configured), and clients that support it show it.

The platform supports both the latest MCP specification, **2026-07-28**, and the handshake versions **2024-11-05 … 2025-11-25** (clients that still use the `initialize` handshake, such as Doubao, can connect). With 2026-07-28 there is no handshake and no session: every request carries its protocol version (`io.modelcontextprotocol/protocolVersion` in `params._meta`, or the `MCP-Protocol-Version` header), clients start with `server/discover` (supported versions and capabilities), and headers that disagree with the body get 400. With a handshake version, `initialize` negotiates the version (the requested one if supported, otherwise 2025-11-25), then `tools/list` and `tools/call`; `ping` returns an empty object and errors come in a JSON-RPC response with HTTP 200. A version that is neither gets `-32022` listing the supported versions; notifications get 202 with no body. Calling a tool an admin turned off returns a result with `isError` true and the reason (`TOOL_DISABLED`).
