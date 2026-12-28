# Known gaps and untested parts

[简体中文](known-gaps.md) | **English**

## Known gaps

- SQL Server datasets: preview filters fail when the source SQL ends with an `OPTION` hint.
- SQL Server read-only checks have only been tested on SQL Server 2022. Functions that write data and linked servers cannot be blocked, so give the platform a read-only account.
- ClickHouse: live queries with a `readonly = 1` account lose precision on totals; versions before 22.9 cannot be queried live.
- Live queries to PostgreSQL, MySQL, Oracle, Hive and Spark cannot be canceled mid-flight and run until they time out.
- Each model can run only about 4 live queries against the warehouse at a time (`POOL_SIZE` in `backend/modules/data_platform/cube_driver.py`, fixed in code; `CUBEJS_DB_MAX_POOL` does not apply to live queries). Once slow queries fill those slots, other live queries on that model behave differently by database:
  - PostgreSQL, MySQL, Oracle: waiting for a connection fails after 20 seconds, Cube logs `ResourceRequest timed out`, and callers see the query engine return HTTP 400 (tested on PostgreSQL; MySQL and Oracle not tested).
  - Hive, Spark (JDBC): the connection wait is 120 seconds, so MCP (50 seconds) and `/query` (60 seconds) time out first and callers see a query timeout (not tested).
  - ClickHouse: the driver does not use this pool (its HTTP client allows at most 4 connections); extra queries queue inside the driver and that log line does not appear (not tested).
  - SQL Server: also 20 seconds, but through mssql's own pool; the log wording has not been checked (not tested).
- MySQL and SQL Server are case-insensitive by default, so row-level security values are matched case-insensitively as well.
- Company sign-in (OIDC / OAuth2) and Feishu sign-in have not been tested against real Entra or Feishu tenants.
- The "models with data permissions over limit" notice in the copy dialog is currently in Chinese only and displays in Chinese even in other UI languages.

### Not yet tested

The following are implemented in code, but have not been run against real environments yet:

- KingbaseES: connections and extraction.
- Oracle: extraction.
- Hive: extraction and live queries.
- Spark: live queries.
- AI answers: not yet fully tested with a real LLM; release checks only covered the no-model message and the setup steps.

