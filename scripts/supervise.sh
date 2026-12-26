#!/usr/bin/env sh















set -eu

if command -v setpriv >/dev/null 2>&1; then
  set -- setpriv --pdeathsig KILL -- "$@"
fi

child=""
stop() {
  if [ -n "$child" ]; then
    kill -TERM "$child" 2>/dev/null || true
    for _ in 1 2 3 4 5 6; do
      kill -0 "$child" 2>/dev/null || break
      sleep 0.5
    done
    kill -KILL "$child" 2>/dev/null || true
  fi
  exit 0
}
trap stop TERM INT HUP

while true; do
  "$@" &
  child=$!


  set +e
  wait "$child"
  code=$?
  set -e
  child=""
  echo "supervise: 「$*」退出（${code}），2 秒后重启" >&2
  sleep 2
done
