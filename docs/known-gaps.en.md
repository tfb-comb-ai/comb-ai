# Known gaps and untested parts

[简体中文](known-gaps.md) | **English**

## Known gaps

- SQL Server datasets: preview filters fail when the source SQL ends with an `OPTION` hint.
- SQL Server read-only checks have only been tested on SQL Server 2022. Functions that write data and linked servers cannot be blocked, so give the platform a read-only account.
- ClickHouse: live queries with a `readonly = 1` account lose precision on totals; 20.8 doesn't support multi-stage measures such as year-over-year; no version supports rolling totals.
- ClickHouse live queries are known to return wrong numbers in these cases (some will be fixed in the next release):
  - 21.3 and 21.8: when a filter uses dates before 1970 or after 2106 (such as 1900-01-01 to 9999-12-31), it can return no rows, or
    keep rows it should drop, even on tables without partitions.
  - 22.3 to 25.8: on Date / DateTime partitioned tables, a filter whose lower bound is before 1970 returns no rows (on 25.8 only
    Date partitioned tables); on 22.3 DateTime partitioned tables, "on or before 9999-12-31" also returns 0 rows.
  - 20.8: on the SQL port, "on or before 9999-12-31 23:59:59" returns 0 rows; the average of a decimal column is truncated to the
    column's decimal places.
  - All versions: dividing one decimal by another directly keeps only the dividend's decimal places; convert each side with
    `toFloat64` before dividing.
  - Very early or very late dates can still give wrong results without an error: filtering a DateTime64 column on dates outside
    1970-01-02 to 2106-02-05; in time zones east of UTC, grouping 1970-01-01 lands on another date (by day it moves to 1970-01-02
    or wraps to 2106, by month it becomes 1970-01-02 or wraps to 2106); grouping by week, month, quarter or year after 2149 is wrong.
- Live queries to PostgreSQL, MySQL, Oracle, Hive and Spark cannot be canceled mid-flight and run until they time out.
- Each model can run only about 4 live queries against the warehouse at a time (`POOL_SIZE` in `backend/modules/data_platform/cube_driver.py`, fixed in code; `CUBEJS_DB_MAX_POOL` does not apply to live queries). Once slow queries fill those slots, other live queries on that model behave differently by database:
  - PostgreSQL, MySQL, Oracle: waiting for a connection fails after 20 seconds, Cube logs `ResourceRequest timed out`, and callers see the query engine return HTTP 400 (tested on PostgreSQL; MySQL and Oracle not tested).
  - Hive, Spark (JDBC): the connection wait is 120 seconds, so MCP (50 seconds) and `/query` (60 seconds) time out first and callers see a query timeout (not tested).
  - ClickHouse: the driver does not use this pool (its HTTP client allows at most 4 connections); extra queries queue inside the driver and that log line does not appear (not tested).
  - SQL Server: also 20 seconds, but through mssql's own pool; the log wording has not been checked (not tested).
- MySQL and SQL Server are case-insensitive by default, so row-level security values are matched case-insensitively as well.
- Company sign-in (OIDC / OAuth2) and Feishu sign-in have not been tested against real Entra or Feishu tenants.
- The "models with data permissions over limit" notice in the copy dialog is currently in Chinese only and displays in Chinese even in other UI languages.
- Quickstart's Cube has no JDK, so Hive and Spark direct queries don't work there. The official Cube JDK image is x86 only, so these two direct queries aren't available on Apple-silicon Macs or arm64 Linux. See [Deployment](deployment.en.md).
- Apple-silicon Macs and arm64 Linux: from v0.1.1, every version ships arm64 images, and before release the full stack is brought up natively on GitHub's arm64 Linux machines and every demo dashboard is opened and checked; it hasn't been run on a real Mac (Docker Desktop) yet.

### Not yet tested

The following are implemented in code, but have not been run against real environments yet:

- KingbaseES: connections and extraction.
- Oracle: extraction.
- Hive: extraction and live queries.
- Spark: live queries.
- AI answers: not yet fully tested with a real LLM; release checks only covered the no-model message and the setup steps.

