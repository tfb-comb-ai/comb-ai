#!/bin/sh














set -u

svc=$1
shift
[ "${1:-}" = "--" ] && shift
dir=${SHUZI_RUNTIME_DIR:-/runtime}
poll=${SHUZI_RUNTIME_POLL:-2}
fast=${SHUZI_RUNTIME_FAST_EXIT:-30}
stable=${SHUZI_RUNTIME_STABLE:-60}
termwait=${SHUZI_RUNTIME_TERM_WAIT:-30}


umask 0027
probe="$dir/.$svc.write-check.$$"
if ! mkdir -p "$dir" || ! (printf check >"$probe.tmp" && mv "$probe.tmp" "$probe" && rm "$probe"); then
  rm -f "$probe.tmp" "$probe" 2>/dev/null || true
  echo "start.sh: $svc runtime $dir 不可写（uid=$(id -u), gid=$(id -g)）；先完成 cube-runtime-init" >&2
  exit 1
fi

if [ "${SHUZI_REQUIRE_SECRETS:-0}" = 1 ]; then
  while [ ! -s "$dir/secrets.env" ]; do
    echo "start.sh: $svc 等配置代理从平台换回密钥（$dir/secrets.env）" >&2
    sleep "$poll"
  done
fi
if [ -s "$dir/secrets.env" ]; then
  set -a

  . "$dir/secrets.env"
  set +a
fi

crashes=$(cat "$dir/$svc.crashes" 2>/dev/null || echo 0)
case $crashes in '' | *[!0-9]*) crashes=0 ;; esac

fallback=false
hash=""
if [ "$crashes" -ge 3 ]; then

  fallback=true
  echo "start.sh: $svc 连续 $crashes 次启动后很快退出，本次忽略页面参数，用默认值启动" >&2
elif [ -f "$dir/$svc.env" ]; then
  hash=$(sed -n '1s/^# shuzi-env //p' "$dir/$svc.env")
  set -a

  . "$dir/$svc.env"
  set +a
fi

gen=$(cat "$dir/$svc.generation" 2>/dev/null || echo 0)
case $gen in '' | *[!0-9]*) gen=0 ;; esac
t0=$(date +%s)

version=${SHUZI_CUBE_VERSION:-}
case $version in *[!0-9.]*) version="" ;; esac

conf=${SHUZI_CUBE_JS:-/cube/conf/cube.js}
cube_js=$(sha256sum "$conf" 2>/dev/null | cut -c1-64)


jar_dir="$dir/jars"
if [ -f "$jar_dir/jars.list" ]; then
  jars=$(while read -r name; do [ -n "$name" ] && [ -f "$jar_dir/$name" ] && echo "$name"; done <"$jar_dir/jars.list" |
    grep -E '^[a-z0-9-]+__[a-f0-9]{64}[.]jar$' | sort | tr '\n' ',')
else
  jars=$(ls -1 "$jar_dir" 2>/dev/null | grep -E '^[a-z0-9-]+__[a-f0-9]{64}[.]jar$' | sort | tr '\n' ',')
fi
jars=${jars%,}
if ! { printf '{"generation":%s,"env_hash":"%s","started_at":"%s","fallback":%s,"version":"%s","cube_js":"%s","jars":"%s"}\n' \
  "$gen" "$hash" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$fallback" "$version" "$cube_js" "$jars" >"$dir/$svc.running.tmp" &&
  mv "$dir/$svc.running.tmp" "$dir/$svc.running"; }; then
  echo "start.sh: $svc 无法写入运行记录 $dir/$svc.running" >&2
  exit 1
fi





log=${SHUZI_LOG_FILE:-}
if [ -n "$log" ]; then
  fifo="${TMPDIR:-/tmp}/shuzi-$svc-log.$$"
  if (umask 0022 && mkdir -p "${log%/*}" && : >>"$log") 2>/dev/null &&
    rm -f "$fifo" && mkfifo "$fifo" 2>/dev/null; then
    tee -a "$log" <"$fifo" &
    exec >"$fifo" 2>&1
    rm -f "$fifo"
  else
    echo "start.sh: $svc 日志文件 $log 不可写，只写标准输出" >&2
  fi
fi

"$@" &
child=$!
stopping=false

trap 'stopping=true; kill -TERM "$child" 2>/dev/null' TERM INT

while kill -0 "$child" 2>/dev/null; do
  sleep "$poll"

  touch "$dir/$svc.running" 2>/dev/null
  if [ "$crashes" -gt 0 ] && [ $(($(date +%s) - t0)) -ge "$stable" ]; then
    echo 0 >"$dir/$svc.crashes"
    crashes=0
  fi
  now=$(cat "$dir/$svc.generation" 2>/dev/null || echo 0)
  if [ "$now" != "$gen" ]; then
    echo "start.sh: $svc 重启号 $gen → ${now}，停止服务后退出，由 Docker 拉起" >&2
    kill -TERM "$child" 2>/dev/null
    i=0
    while kill -0 "$child" 2>/dev/null && [ "$i" -lt "$termwait" ]; do
      sleep 1
      i=$((i + 1))
    done
    kill -KILL "$child" 2>/dev/null
    echo 0 >"$dir/$svc.crashes"
    exit 0
  fi
done

wait "$child"
code=$?
if [ "$stopping" = false ] && [ $(($(date +%s) - t0)) -lt "$fast" ]; then
  echo $((crashes + 1)) >"$dir/$svc.crashes"
fi
exit "$code"
