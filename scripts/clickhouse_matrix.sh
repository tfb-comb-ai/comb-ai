#!/usr/bin/env bash


















set -euo pipefail
cd "$(dirname "$0")/.."
VERSIONS=("$@")
[ ${#VERSIONS[@]} -gt 0 ] || VERSIONS=(20.8.9.6 21.3 21.8 22.3 22.8 23.8 24.8 25.8 26.5)
CUBE_JS=$(realpath "${CUBE_JS:-cube/cube.js}")
CHECK=$(realpath scripts/clickhouse_matrix/check.js)
FIXTURE=$(realpath scripts/clickhouse_matrix/fixture.sql)
CUBE_IMAGE=$(grep -oE 'cubejs/cube:v[^@}]+' cube/compose.yml | head -1)
MIRROR=${DOCKER_MIRROR:-}
OUT=${OUT:-/tmp/clickhouse-matrix-$(date +%Y%m%d-%H%M%S)}
ID=chmatrix-$$
SECRET=clickhouse-matrix-only-secret-0123456789abcdef
PARENT=()
[ -d /sys/fs/cgroup/ci.slice/ci-runners.slice ] && PARENT=(--cgroup-parent ci-runners.slice)
mkdir -p "$OUT"

cleanup() {
	docker rm -f "$ID-ck" "$ID-ck2" "$ID-cube" "$ID-platform" >/dev/null 2>&1 || true
	docker network rm "$ID" >/dev/null 2>&1 || true
}
trap cleanup EXIT

pull() {
	docker image inspect "$1" >/dev/null 2>&1 && return 0
	docker pull -q "$MIRROR$1" >/dev/null 2>&1 && docker tag "$MIRROR$1" "$1" && return 0
	return 1
}

pull "$CUBE_IMAGE" || { echo "拉不到 $CUBE_IMAGE" >&2; exit 1; }
for version in "${VERSIONS[@]}"; do
	while [ "$(cut -d' ' -f1 /proc/loadavg | cut -d. -f1)" -ge "${MAX_LOAD:-16}" ]; do sleep 30; done
	image=""
	for candidate in "clickhouse/clickhouse-server:$version" "yandex/clickhouse-server:$version"; do
		if pull "$candidate"; then image=$candidate && break; fi
	done
	if [ -z "$image" ]; then
		echo "{\"name\":\"镜像\",\"path\":\"-\",\"pass\":false,\"error\":\"拉不到 clickhouse-server:$version\"}" >"$OUT/$version.jsonl"
		continue
	fi
	cleanup
	docker network create "$ID" >/dev/null

	echo "<yandex><remote_servers><matrix><shard><replica><host>$ID-ck</host><port>9000</port></replica></shard><shard><replica><host>$ID-ck2</host><port>9000</port></replica></shard></matrix></remote_servers></yandex>" >"$OUT/cluster.xml"
	docker run -d --name "$ID-ck" --network "$ID" "${PARENT[@]}" --memory 2g --memory-swap 2g --cpus 2 \
		-v "$OUT/cluster.xml:/etc/clickhouse-server/config.d/matrix-cluster.xml:ro" -e CLICKHOUSE_SKIP_USER_SETUP=1 "$image" >/dev/null
	docker run -d --name "$ID-ck2" --network "$ID" "${PARENT[@]}" --memory 1g --memory-swap 1g --cpus 1 \
		-e CLICKHOUSE_SKIP_USER_SETUP=1 "$image" >/dev/null
	for ck in "$ID-ck" "$ID-ck2"; do
		timeout 120 bash -c "until docker exec $ck clickhouse-client -q 'SELECT 1' >/dev/null 2>&1; do sleep 1; done"
	done
	docker exec -i "$ID-ck" clickhouse-client -mn <"$FIXTURE"
	docker exec "$ID-ck2" clickhouse-client -q "CREATE TABLE default.far (id UInt32, created_at DateTime, d Date, amount Decimal(38, 6)) ENGINE = MergeTree ORDER BY id"
	docker exec "$ID-ck2" clickhouse-client -q "INSERT INTO default.far VALUES (2, '2026-12-01 03:00:00', '2026-12-01', 5), (3, '2026-10-15 12:00:00', '2026-10-15', 1)"

	docker exec "$ID-ck2" clickhouse-client -q "INSERT INTO default.far SELECT 4, '2026-01-01 00:00:00', CAST(toUInt16(65535), 'Date'), 7"
	actual=$(docker exec "$ID-ck" clickhouse-client -q 'SELECT version()')
	common=(--network "$ID" "${PARENT[@]}" -e CUBEJS_API_SECRET=$SECRET -e NODE_PATH=/cube/node_modules
		-v "$CHECK:/matrix/check.js:ro")
	docker run -d --name "$ID-platform" "${common[@]}" --memory 256m --cpus 0.5 -e CLICKHOUSE_HOST="$ID-ck" \
		"$CUBE_IMAGE" node /matrix/check.js serve >/dev/null

	docker run -d --name "$ID-cube" "${common[@]}" --memory 2g --memory-swap 2g --cpus 2 \
		-v "$CUBE_JS:/cube/conf/cube.js:ro" -e NODE_ENV=production -e CUBEJS_DEV_MODE=false \
		-e SHUZI_MODEL_API_URL="http://$ID-platform:9000" -e CUBEJS_DB_TYPE=postgres -e CUBEJS_DB_HOST=127.0.0.1 \
		-e CUBEJS_TESSERACT_SQL_PLANNER=true -e CUBEJS_PG_SQL_PORT=15432 -e CUBEJS_CACHE_AND_QUEUE_DRIVER=memory \
		-e CUBEJS_SCHEDULED_REFRESH_DEFAULT=false -e CUBEJS_TELEMETRY=false "$CUBE_IMAGE" >/dev/null
	docker run --rm "${common[@]}" --memory 256m --cpus 0.5 -e CLICKHOUSE_HOST="$ID-ck" "$CUBE_IMAGE" node /matrix/check.js run "$ID-cube" \
		| sed "s/^{/{\"version\":\"$actual\",/" >"$OUT/$version.jsonl" || true
	docker logs "$ID-cube" >"$OUT/$version.cube.log" 2>&1 || true


	if [ "${SHANGHAI:-1}" != 0 ]; then
		docker exec "$ID-ck" sh -c 'echo "<yandex><timezone>Asia/Shanghai</timezone></yandex>" >/etc/clickhouse-server/config.d/zz-tz.xml'
		docker restart "$ID-ck" "$ID-cube" >/dev/null
		timeout 120 bash -c "until docker exec $ID-ck clickhouse-client -q 'SELECT 1' >/dev/null 2>&1; do sleep 1; done"
		docker run --rm "${common[@]}" --memory 256m --cpus 0.5 -e CLICKHOUSE_HOST="$ID-ck" -e ONLY=date "$CUBE_IMAGE" \
			node /matrix/check.js run "$ID-cube" | sed "s/^{/{\"version\":\"$actual\",/" >>"$OUT/$version.jsonl" || true
		docker logs "$ID-cube" >"$OUT/$version.shanghai.cube.log" 2>&1 || true
	fi
	cleanup
	echo "$version（$actual）：$(grep -c '"pass":true' "$OUT/$version.jsonl" || true) 通过，$(grep -c '"pass":false' "$OUT/$version.jsonl" || true) 失败"
done

time_types=0
if [ "${TIME_TYPES:-1}" != 0 ]; then
	old_image=yandex/clickhouse-server:20.8.9.6 ref_image=clickhouse/clickhouse-server:26.5
	pull "$old_image" && pull "$ref_image" || { echo "拉不到 $old_image / $ref_image" >&2; exit 1; }
	cleanup
	docker network create "$ID" >/dev/null
	tz=$(mktemp -d)
	echo '<yandex><timezone>Asia/Shanghai</timezone></yandex>' >"$tz/old.xml"
	echo '<clickhouse><timezone>Asia/Shanghai</timezone></clickhouse>' >"$tz/ref.xml"
	ck=(--network "$ID" "${PARENT[@]}" --memory 2g --memory-swap 2g --cpus 2 -e CLICKHOUSE_SKIP_USER_SETUP=1)

	docker run -d --name "$ID-ck" "${ck[@]}" "$old_image" >/dev/null
	docker run -d --name "$ID-cube" "${ck[@]}" "$ref_image" >/dev/null
	docker run -d --name "$ID-platform" "${ck[@]}" -v "$tz/old.xml:/etc/clickhouse-server/config.d/tz.xml:ro" "$old_image" >/dev/null
	docker run -d --name "$ID-ref-sh" "${ck[@]}" -v "$tz/ref.xml:/etc/clickhouse-server/config.d/tz.xml:ro" "$ref_image" >/dev/null
	for c in "$ID-ck" "$ID-cube" "$ID-platform" "$ID-ref-sh"; do
		timeout 120 bash -c "until docker exec $c clickhouse-client -q 'SELECT 1' >/dev/null 2>&1; do sleep 1; done"
	done
	run_types=(docker run --rm --network "$ID" "${PARENT[@]}" --memory 1g --cpus 1 -e NODE_PATH=/cube/node_modules -w /cube
		-v "$CUBE_JS:/conf/cube.js:ro" -v "$(realpath scripts/clickhouse_matrix/time_types.js):/m/t.js:ro" "$CUBE_IMAGE" node /m/t.js)

	crashed='{"name":"time_types.js 中途退出","pass":false}'
	"${run_types[@]}" "$ID-ck" "$ID-cube" >"$OUT/time-utc.jsonl" || echo "$crashed" >>"$OUT/time-utc.jsonl"
	"${run_types[@]}" "$ID-platform" "$ID-ref-sh" >"$OUT/time-shanghai.jsonl" || echo "$crashed" >>"$OUT/time-shanghai.jsonl"
	if [ -n "${BACKEND_IMAGE:-}" ]; then

		run_extract=(docker run --rm --network "$ID" "${PARENT[@]}" --memory 1g --cpus 1 -e PYTHONPATH=/src -w /src
			-v "$(realpath backend):/src:ro" -v "$(realpath scripts/clickhouse_matrix/extract.py):/m/e.py:ro"
			--entrypoint python "$BACKEND_IMAGE" /m/e.py)
		"${run_extract[@]}" "$ID-ck" "$ID-cube" >>"$OUT/time-utc.jsonl" || echo '{"name":"extract.py 中途退出","pass":false}' >>"$OUT/time-utc.jsonl"
		"${run_extract[@]}" "$ID-platform" "$ID-ref-sh" >>"$OUT/time-shanghai.jsonl" || echo '{"name":"extract.py 中途退出","pass":false}' >>"$OUT/time-shanghai.jsonl"
	fi
	docker rm -f "$ID-ref-sh" >/dev/null 2>&1 || true
	cleanup
	rm -rf "$tz"
	for f in time-utc time-shanghai; do
		echo "时间类型（$f）：$(grep -c '"pass":true' "$OUT/$f.jsonl" || true) 通过，$(grep -c '"pass":false' "$OUT/$f.jsonl" || true) 失败"
		grep '"pass":false' "$OUT/$f.jsonl" | cut -c1-600 || true
		grep -q '"pass":true' "$OUT/$f.jsonl" && ! grep -q '"pass":false' "$OUT/$f.jsonl" || time_types=1
	done
fi

summary=0
python3 - "$OUT" "${VERSIONS[@]}" <<'EOF' || summary=1
import json, sys
out, versions = sys.argv[1], sys.argv[2:]
results = {v: [json.loads(line) for line in open(f"{out}/{v}.jsonl") if line.strip()] for v in versions}
# 只在这些版本上做不到、且是明确报错的
LIMITS = {
    ("同比（time_shift）", "20.8"): "20.8 不认 WITH 子查询（多阶段度量），语法错误",
    ("两张事实表共用日期维度、按日期范围筛", "20.8"): "20.8 不认 WITH 子查询（多事实查询），语法错误",
    ("两张事实表共用日期维度、按日期范围筛", "21."): "21.x 不认多事实查询里的 JOIN ON 1 = 1（Code 403），报错",
}
def state(v, r):
    if r is None: return "—"
    if r["pass"]: return "✓"
    if r.get("known"): return "已知"
    if any(name == r["name"] and v.startswith(prefix) for name, prefix in LIMITS) and r.get("error"): return "已知"
    if "21.3 起没有这个问题" in (r.get("error") or ""): return "拒绝"
    return "报错" if r.get("error") else "✗"
names = list(dict.fromkeys((r["name"], r["path"]) for rs in results.values() for r in rs))
print("\n| 查询 | 路径 | " + " | ".join(versions) + " |")
print("|---|---|" + "---|" * len(versions))
for name, path in names:
    cells = []
    for v in versions:
        r = next((r for r in results[v] if (r["name"], r["path"]) == (name, path)), None)
        cells.append(state(v, r))
    print(f"| {name} | {path} | " + " | ".join(cells) + " |")
print("\n✓ 结果对；拒绝 = 库比较时间会算错、这条时间条件没能按列类型改写，cube.js 明确拒绝；报错 = 查询报错；✗ = 结果不对（最要紧）")
failed = [(v, r) for v in versions for r in results[v] if state(v, r) in ("报错", "✗")]
known = {(r["name"], r["known"]) for rs in results.values() for r in rs if not r["pass"] and r.get("known")}
for name, why in sorted(known):
    print(f"\n已知 {name}：{why}")
for (name, prefix), why in LIMITS.items():
    print(f"\n已知 {name}（{prefix}）：{why}")
for v, r in failed:
    print(f"\n✗ {v} {r['name']}（{r['path']}）：{r.get('error') or ''}\n  期望 {r.get('expected')}\n  得到 {r.get('got')}")
sys.exit(1 if failed else 0)
EOF
exit $((summary || time_types))
