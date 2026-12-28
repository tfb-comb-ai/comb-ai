# Community and commercial editions

[简体中文](editions.md) | **English**

The table below describes what the current code actually does.

| Capability | Community | Commercial |
| --- | --- | --- |
| Datasets, uploads, materialization, versions, workflows, scripts | ✓ | ✓ |
| Semantic models (Cube), views, metric catalog | ✓ | ✓ |
| Reports (charts, dashboards, data apps, pivot tables) and sharing | ✓ | ✓ |
| SQL console, PostgreSQL-protocol port, MCP, personal access tokens | ✓ | ✓ |
| Space permissions | ✓ | ✓ |
| Row-level security, view and field permissions | ✓, up to 10 models on the whole platform (the built-in demo models don't count) | ✓, unlimited |
| Built-in Git, draft / apply / revert, review before release | ✓ | ✓ |
| AI assistant (questions about data, charts, proposed changes to models and reports, memory) | ✓ | ✓ |
| Company sign-in (OIDC / OAuth2), adding members manually, setting managers manually | ✓ | ✓ |
| Directory sync (import from and reconcile with a company directory, SSO group sync, provisioning accounts from the directory when adding members, syncing managers automatically) | | ✓ |
| Database connections and extraction (PostgreSQL, MySQL, Oracle (extraction not tested), SQL Server, KingbaseES (not tested), TiDB (tested on v8.5.1), ClickHouse, Doris, StarRocks (tested on 3.5.4), DuckDB, Hive (extraction not tested), Spark, Impala) | ✓ | ✓ |
| Live queries from semantic models to PostgreSQL, MySQL, Oracle, SQL Server, ClickHouse, Hive (not tested), Spark (not tested) (Hive and Spark need the Hive JDBC driver, downloaded or uploaded on the driver page; it isn't bundled) | ✓ | ✓ |
| Live queries from semantic models to Impala, Doris | | ✓ |
| The official Impala JDBC driver bundled with the installer (only needed for live queries) | | ✓ |
| Tenants | Single tenant | Multi-tenant |
| Cube | Single instance (rolling restart and upgrade) | Multi-machine cluster |
| External Git (mirror / upstream), tenant-owned object storage | | ✓ |
| Query performance analysis and monitoring | | ✓ |
| Advanced online office suite, report center audiences by user group | | ✓ |
| AI assistant usage statistics | ✓ | ✓ |
| Assistant administration (conversation review, member memory, evaluations, tool statistics) | | ✓ |

The community code (`backend/contracts`, `core`, `db`, `modules`, `apps`, the front end except `ee/`, and the
assistant except `ee/`) does not depend on any commercial code. This repository's CI runs the back-end, front-end
and assistant tests on a tree where `ee` is only an empty shell.

- `backend/ee` and `frontend/ee` are empty shells in this repository (the assistant's `shuzi_assistant/ee` is not in
  it). The commercial edition registers its features there (query performance analysis, the advanced online office
  suite, Cube cluster management, external Git, tenant-owned object storage, directory sync, portal enhancements,
  assistant administration and review, and so on).
- Community code only asks `core.edition` whether a feature is available; an entry point without a license returns
  `LICENSE_REQUIRED`.
- Databases that can't be queried live can still be connected and extracted. For Impala and Doris, which only the
  commercial edition can query live, the server rejects turning on live connections, binding models and querying in
  the Community Edition with `LICENSE_REQUIRED`. Databases not listed in either live-query row can't be queried live
  in any edition.
- Row-level security and view and field permissions are fully available in the Community Edition, on up to 10
  semantic models across the platform (the built-in demo models don't count); the commercial edition has no limit.
- AGPL allows modification: removing the license checks from the open code is legal.

