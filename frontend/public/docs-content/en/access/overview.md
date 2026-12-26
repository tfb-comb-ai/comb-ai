Published semantic models are computed by Cube Core. Besides analyzing them in the workspace, you can call them from outside. Whichever way you ask, the definitions (dimensions, measures, joins), the row access enforcement point and the data snapshot are the same: the same person gets the same numbers.

First, which one are you?

- **Using an AI tool** (Doubao Work, ChatGPT, Claude, Claude Code, Cursor): no token needed. Open **Connect to AI platforms** in the sidebar and follow the steps for your tool; the first time, sign in to Comb AI from the tool and click Agree. See [Using Comb AI in AI tools](access/ai-tools).
- **Calling from a program** (scripts, external systems, BI tools, Excel): use a personal access token with one of the four methods below.

## Calling from a program: choosing a method

In the sidebar, open **Data development → Model access** and pick a model. The page generates ready-to-run examples for it, and you can run the JSON API example right on the page.

| Method                      | Best for                                         | Entry point                                       | Amounts                |
| --------------------------- | ------------------------------------------------ | ------------------------------------------------- | ---------------------- |
| [JSON API](access/json-api) | System integrations, scripts, data apps          | `POST /api/v1/query`                              | Decimal strings, exact |
| [MCP](access/mcp)           | Your own agents; technical details of AI clients | `POST /api/v1/mcp`                                | Decimal strings, exact |
| [PG port](access/sql-api)   | psql, DBeaver, Python, BI tools                  | Cube SQL API, port 15432 by default               | Floats                 |
| [Excel](access/excel)       | Pulling data into a sheet and refreshing it      | Power Query calling the JSON API, or a CSV export | Floats inside Excel    |

When you need exact cents (reconciliation, financial statements), use the JSON API or MCP. The PG port returns floats; that is how the Cube SQL API itself behaves.

## Personal access tokens

Programs authenticate with a **personal access token**: **Settings → My account → Personal access tokens → New**, purpose "All APIs". Tokens start with `pat_` and are shown in full only once.

- JSON API and MCP: send it in the header `Authorization: Bearer pat_…`
- PG port: use it as the password, with the semantic model ID as the user name

A token acts as you: the models you can call and the rows you can see are the same as in the workspace. Revoking the token or disabling the account takes effect immediately; an open PG connection is refused on its next query.

The other purpose, "AI clients only (MCP)", is only for when an AI tool can't use sign-in authorization (for example, the platform is only on the company intranet); see [Using Comb AI in AI tools](access/ai-tools#if-it-wont-connect).

> [!WARNING]
> Never commit a token to a repository or paste it into a shared sheet. The examples in these guides and on the Model access page read it from the `SHUZI_TOKEN` environment variable:

```bash
export SHUZI_TOKEN="pat_..."   # set it once in your machine's or server's environment
```

## Rules all four share

- **Views only**: you can query only the public views of a model; the cubes behind them, primary keys and technical columns are not reachable.
- **One enforcement point for row access**: it sits in Cube's query rewrite, so no entry point can bypass it; if no access decision can be obtained, the query is refused rather than allowed.
- **View and field permissions (access groups) apply too**: when a model turns them on, views and fields not granted to you cannot be queried from any entry point, and fields set to "Hide values" come back empty (see [row access](modeling/row-permissions)).
- **Pinned snapshots**: every JSON API response carries `release_id` and `snapshot_set_id`, and the version stays fixed while you page; each PG connection stays on one snapshot, so reconnect after a data refresh to read new data.
- **Member names**: the JSON API and MCP use full names `view.member` (e.g. `sales_overview.net_revenue`); on the PG port write the member name directly after `FROM view`. Find model IDs, views and members on the Model access page or with `GET /api/v1/semantic-models/published`.
