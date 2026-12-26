#!/usr/bin/env sh

set -eu
here="$(cd "$(dirname "$0")" && pwd)"
wait_for() { i=0; until "$@" >/dev/null 2>&1; do i=$((i + 1)); [ "$i" -gt 60 ] && { echo "等不到：$*" >&2; exit 1; }; sleep 5; done; }

wait_for docker exec shuzi-wh-doris mysql -uroot -h127.0.0.1 -P9030 -e "SELECT 1"
docker exec -i shuzi-wh-doris mysql -uroot -h127.0.0.1 -P9030 < "$here/seed-doris.sql"


docker cp "$here/seed-spark.sql" shuzi-wh-spark:/tmp/seed.sql
wait_for docker exec shuzi-wh-spark /opt/spark/bin/beeline -u jdbc:hive2://localhost:10000/default -n seed -e "SELECT 1"
docker exec shuzi-wh-spark /opt/spark/bin/beeline -u jdbc:hive2://localhost:10000/default -n seed -f /tmp/seed.sql

docker cp "$here/seed-hive.sql" shuzi-wh-hive:/tmp/seed.sql
docker cp "$here/seed-impala.sql" shuzi-wh-hive:/tmp/seed-impala.sql
wait_for docker exec shuzi-wh-hive beeline -u jdbc:hive2://localhost:10000/default -n seed -e "SELECT 1"
docker exec shuzi-wh-hive beeline -u jdbc:hive2://localhost:10000/default -n seed -f /tmp/seed.sql

wait_for docker exec shuzi-wh-hive beeline -u "jdbc:hive2://shuzi-wh-impalad:21050/default;auth=noSasl" -e "SELECT 1"
docker exec shuzi-wh-hive beeline -u "jdbc:hive2://shuzi-wh-impalad:21050/default;auth=noSasl" -f /tmp/seed-impala.sql
echo "seeded"
