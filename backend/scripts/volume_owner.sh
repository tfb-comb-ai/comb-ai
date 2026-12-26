#!/bin/sh





set -eu
[ "$(id -u)" = 0 ] || { echo "volume_owner.sh: 需要 root" >&2; exit 1; }
uid=$(id -u shuzi)
gid=$(id -g shuzi)
for dir in "$@"; do
  mkdir -p "$dir"
  find -H "$dir" \( ! -user "$uid" -o ! -group "$gid" \) -exec chown -h "$uid:$gid" {} +
done
