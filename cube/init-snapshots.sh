#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=writer_password="$CUBE_WRITER_PASSWORD" --set=reader_password="$CUBE_READER_PASSWORD" <<'SQL'
CREATE ROLE cube_writer LOGIN PASSWORD :'writer_password';
CREATE ROLE cube_reader LOGIN PASSWORD :'reader_password';
REVOKE ALL ON DATABASE cube_snapshots FROM PUBLIC;
GRANT CONNECT, CREATE ON DATABASE cube_snapshots TO cube_writer;
GRANT CONNECT ON DATABASE cube_snapshots TO cube_reader;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- 性能分析（EXPLAIN）用 cube_writer 的连接 SET LOCAL ROLE cube_reader，要是成员才切得过去
GRANT cube_reader TO cube_writer;
ALTER ROLE cube_reader SET default_transaction_read_only = on;
ALTER ROLE cube_reader SET statement_timeout = '60s';
SQL
