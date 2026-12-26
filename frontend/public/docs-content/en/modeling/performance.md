How a model is put together can make the same query several times slower, and can even change its result. The most common problem is **a fact table that is only reachable through another fact table**.

## Fact tables and dimension tables

- **Fact table**: each row is a business record carrying numbers to aggregate, such as monthly operations, NOI or orders. Measures live here.
- **Dimension table**: each row is one thing, such as a park, a customer or a month. Its primary key is unique; it is used for grouping and filtering.

Two fact tables rarely relate to each other directly. They connect through shared dimensions: the same park, the same month.

## The root of a view is its data scope

Every table in a view has a join path (`join_path`); its first segment is the root. Cube starts from the root table and LEFT JOINs the tables along the path: rows in the root with nothing downstream are still listed, with empty measures; downstream rows with no match in the root are left out. Every table on a path constrains the tables after it.

Power BI differs here: it has no root, each measure is computed on its own fact table, dimension tables only filter, and unmatched rows go to "(Blank)". Here, the table that defines the scope is the one you pick as the root.

## Several fact tables: use a multi-fact view

For fact tables that share parks and months, such as operations and NOI, write a **multi-fact view**: each fact table joins many-to-one to the shared dimension tables, and both the fact tables and the shared dimensions sit at the root level of the view. Make the month a dimension table too (a dataset generated monthly with "Date table", plus a year-month column in the same format as the facts) and join the facts to it on year-month; filtering the month once then applies to every fact table.

```yaml
cubes:
  - name: building_ops
    joins:
      - name: dim_park
        relationship: many_to_one
        sql: '{CUBE}."park_code" = {dim_park}."park_code"'
      - name: dim_month
        relationship: many_to_one
        sql: '{CUBE}."report_month" = {dim_month}."month_key"'
  - name: noi
    joins: # same as above: many-to-one to dim_park and dim_month
views:
  - name: park_view
    cubes:
      - join_path: building_ops
        includes: [leased_area_sum]
      - join_path: noi
        includes: [noi_sum]
      - join_path: dim_park
        includes: [park_name, region]
      - join_path: dim_month
        includes: [{ name: month_key, alias: report_month }, year, quarter]
```

Cube aggregates each fact table by the shared dimensions on its own and then combines the results: a query for one table computes only that table, and querying several together does not multiply them. Measured on one park view: operations and NOI together by park went from 11 s to 0.6 s, and NOI by park from 3 s to 0.4 s.

Keep in mind:

- **Group and filter only by shared dimensions.** When measures from several fact tables are queried together, a field that belongs to only one of them fails with "Can't find join path". Put such fields in a shared dimension table, or use them only when querying that table alone.
- **The scope is the union of the fact tables.** Fact rows whose park is not in the park table go to the group with an empty park (as in Power BI); to see only parks in the park table, filter "park code is set". Row access fields must also be on a shared dimension.
- **Add the roots in the view settings.** The pencil after a view in the left panel opens its settings: add the fact tables and the shared dimension tables as roots, then pick fields in the field tree on the right.

## A single fact table

Root the view at the fact table and hang the dimension tables under it, many-to-one. The scope is every row of the fact table; rows that match no dimension go to the group with an empty dimension, nothing is lost.

## Avoid: a fact table hanging off another fact table

If the view is rooted at the operations table and reaches NOI through the park (`building_ops.dim_park.noi`), a query for NOI alone still joins the operations table. To avoid double counting, Cube multiplies the two fact tables per park and then de-duplicates, which gets slow as data grows. Worse, **parks with no operations rows lose their NOI**: the query does not fail, it just returns less. One park view lost the NOI of 29 parks this way.

Exposing the operations table's month field and using it to slice NOI is wrong too: NOI is not constrained by it, so every month shows the total of all months. Make the month a shared dimension.

## What the model check flags

- When a view reaches one fact table through another, it shows a **warning** naming both tables and suggesting a multi-fact view. It does not block saving or publishing; when you switch, alias the shared dimension's fields to their old names and existing charts are unaffected.
- When a view has several roots, it shows a **hint** that they can only be queried together by shared dimensions.

For how to write joins and choose their direction, see the Cube docs: [Joins](https://docs.cube.dev/docs/data-modeling/joins) and [Multi-fact views](https://docs.cube.dev/docs/data-modeling/multi-fact-views). For reference syntax in expressions, see [Naming and references](modeling/naming).

## Querying an external database without copying data

By default, data is loaded into a dataset first and the model queries the platform's copy. A model can also query an external database **live**: turn on "Allow direct query from semantic models" on the data connection and bind the model to tables in that database. Speed then depends on that database, and you read its data as of now. Whether you load data or query live, give every external data source a **read-only account**: the platform only lets queries through, but that account's permissions in the database finally decide whether anything can be written.

| Database                                                       | Community edition                 | Commercial edition                                        |
| -------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------- |
| PostgreSQL, MySQL, Oracle, SQL Server, ClickHouse, Hive, Spark | Live query                        | Live query, no separate license needed                    |
| Impala, Doris                                                  | No live query; loading data works | Live query when the license includes "Warehouse (direct)" |
| Other types                                                    | Loading data only                 | Loading data only                                         |

- Row permissions, view and field permissions, space grants, and row and time limits apply to live queries exactly as they do to loaded data.
- Hive and Spark need the Hive JDBC driver, which is not shipped with the package: a platform administrator downloads or uploads it under Settings → Drivers, and it takes effect after the query service restarts. The other databases need no driver.
- MySQL needs 5.7.8 or later (MariaDB 10.1 or later). Measures calculated in several steps, such as year-over-year, month-over-month and share of total, need MySQL 8 or MariaDB 10.2 or later. If the certificate comes from a public authority, add `ssl_verify_cert=true` to the connection parameters to encrypt the connection.
- Oracle needs 12.1 or later. Enter the service name in the service name field. If you only have a SID, write the connection string by hand with the SID in the path (`oracle+oracledb://user:{{secret.name}}@host:1521/SID`). For an encrypted connection, add `protocol=tcps` to the connection parameters.
- SQL Server needs 2012 or later. Connections are encrypted by default without checking the certificate; for servers that only support old TLS versions, set `encryption=off`. SQL bound to a model cannot start with `WITH`, and its outermost query cannot have `ORDER BY`.
- When grouping by a time zone with daylight saving time, MySQL and SQL Server use the offset in effect when the query runs, so historical dates on the other side of a clock change can be off by an hour.
- Read-only: PostgreSQL, MySQL, Oracle and ClickHouse reject data writes in the database (on Oracle this does not cover creating or dropping tables). SQL Server has no read-only session, so every query is rolled back when it ends. Hive and Spark have no read-only session, and the database does not block writes. Model SQL always runs inside a subquery, where a write statement is a syntax error, but a read-only account is still recommended, above all for Hive, Spark and Oracle.
- Timeouts and canceling: all seven databases stop a statement when it reaches the query timeout. When you cancel, SQL Server and ClickHouse stop the statement right away; on PostgreSQL, MySQL, Oracle, Hive and Spark it keeps running until the timeout.
- ClickHouse is fully supported from 21.3. 20.8 works too, except for measures computed in several steps such as year-over-year and period-over-period; time filters are rewritten to match each column's type, so their results are correct; when the platform cannot find a column's type (for example a time dimension whose expression uses two tables), the query fails with an error instead of returning numbers. The platform cannot rewrite time comparisons you write yourself in model SQL: on 20.8, comparing a DateTime or Date column with a DateTime64 value (for example `toDateTime64(...)` or `now64()`), or two DateTime64 values of different precision, gives wrong results without an error, so write both sides with the same type. Rolling-window measures do not work on any ClickHouse version. If the ClickHouse account is set to `readonly = 1`, the platform cannot change query settings: totals with more than 15 significant digits lose their last digits, and only the account's own timeout applies. Add `output_format_json_quote_decimals = 1`, `output_format_json_quote_64bit_integers = 1` and `max_execution_time` to that account's settings, or use `readonly = 2`.
- MySQL and SQL Server ignore case when comparing text by default, and this includes row permission values: `abc` and `ABC` count as the same value.
- On MySQL, row permissions can only filter dimensions whose type is known: a direct reference to one column, or an expression that returns a number and is typed as number. Anything else is rejected when you publish. On numeric columns, permission values that are not numbers have no effect. Store IDs of 16 digits or more as BIGINT or text; filtering a DECIMAL column by them returns no rows.
- On SQL Server, averages of integer columns keep their decimals, and sums do not fail when they pass 2.1 billion.
- After moving from the commercial to the community edition, Impala and Doris connections that already had direct query on fail with a clear error when queried; they are not switched to loaded data automatically. Set the table to local materialization, or go back to the commercial edition.
