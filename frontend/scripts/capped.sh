#!/bin/sh












set -eu

profile="$1"
shift
case "$profile" in
  dev) mem=6144 heap=2048 ;;   # next dev：几个页面 5–6G；V8 堆过 80% 时 Next 自己重启开发服务器
  build) mem=6144 heap=3584 ;; # next build：峰值约 5G
  check) mem=4096 heap=3584 ;; # next typegen + tsc：3072 时 tsc 用完过堆（回收后仍有 3020M），用量看 CI 打印的 Memory used
  test) mem=4096 heap=1536 ;;  # vitest：每个 worker 一个进程，加起来受 MemoryMax 管
  *)
    echo "capped.sh: 不认识的类型 ${profile}（dev / build / check / test）" >&2
    exit 2
    ;;
esac
case "${SHUZI_FRONTEND_MEM:-}" in
  *G) mem=$((${SHUZI_FRONTEND_MEM%G} * 1024)) ;;
  *M) mem=${SHUZI_FRONTEND_MEM%M} ;;
esac
cpus="${SHUZI_FRONTEND_CPUS:-4}"
export SHUZI_FRONTEND_CPUS="$cpus" # next.config.ts 的 experimental.cpus 也读它
export NODE_OPTIONS="${NODE_OPTIONS:-} --max-old-space-size=$heap"

set -- nice -n 10 "$@"
total=$(nproc 2>/dev/null || echo 0)
if command -v taskset > /dev/null && [ "$total" -gt "$cpus" ]; then
  first=$((total - cpus))


  if [ -n "${RUNNER_NAME:-}" ]; then
    n=$(printf %s "${RUNNER_NAME##*-}" | tr -cd 0-9)
    first=$((${n:-0} % (total / cpus) * cpus))
  fi
  set -- taskset -c "$first-$((first + cpus - 1))" "$@"
fi
if command -v systemd-run > /dev/null && systemd-run --user --scope -q true 2> /dev/null; then
  set -- systemd-run --user --scope -q -p "MemoryMax=${mem}M" -p MemorySwapMax=0 "$@"
else
  echo "capped.sh: 这里用不了 systemd 用户 scope，内存不设上限（只限核数）" >&2
fi

status=0
"$@" || status=$?
if [ "$status" -eq 137 ]; then
  echo "capped.sh: 内存超过上限 ${mem}M 被系统杀掉。确实需要更多时：SHUZI_FRONTEND_MEM=8G 再跑" >&2
fi
exit "$status"
