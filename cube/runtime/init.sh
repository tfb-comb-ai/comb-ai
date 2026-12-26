#!/bin/sh



set -eu

dir=${SHUZI_RUNTIME_DIR:-/runtime}
uid=${SHUZI_RUNTIME_UID:-1001}
gid=${SHUZI_RUNTIME_GID:-1001}
case $uid:$gid in *[!0-9:]* | :* | *:) echo "init.sh: invalid runtime uid/gid" >&2; exit 1 ;; esac
[ "$(id -u)" = 0 ] || { echo "init.sh: runtime initialization requires root" >&2; exit 1; }

check_path() {
  if [ -L "$1" ]; then
    echo "init.sh: refusing symbolic link in runtime volume: $1" >&2
    exit 1
  fi
}

prepare_file() {
  check_path "$1"
  if [ -e "$1" ]; then
    [ -f "$1" ] || { echo "init.sh: runtime state is not a regular file: $1" >&2; exit 1; }
    chown "$uid:$gid" "$1"
    chmod "$2" "$1"
  fi
}

check_path "$dir"
mkdir -p "$dir"
chown "0:$gid" "$dir"
chmod 2770 "$dir"

for svc in cube cube-refresh-worker cubestore; do
  for suffix in env generation running crashes; do
    prepare_file "$dir/$svc.$suffix" 0660
    prepare_file "$dir/$svc.$suffix.tmp" 0660
  done
done
for name in cube.ready node-id images.env; do
  prepare_file "$dir/$name" 0660
  prepare_file "$dir/$name.tmp" 0660
done
prepare_file "$dir/secrets.env" 0600
prepare_file "$dir/secrets.env.tmp" 0600


check_path "$dir/jars"
mkdir -p "$dir/jars"
chown "$uid:$gid" "$dir/jars"
chmod 2770 "$dir/jars"
for file in "$dir/jars"/*.jar "$dir/jars"/*.jar.tmp "$dir/jars/jars.list" "$dir/jars/jars.list.tmp"; do
  prepare_file "$file" 0660
done




logs=${SHUZI_LOG_ROOT:-/shuzi-logs}
if [ -d "$logs" ]; then
  check_path "$logs"
  for svc in cube cube-refresh-worker; do
    check_path "$logs/$svc"
    mkdir -p "$logs/$svc"
    chown "$uid:$gid" "$logs/$svc"
    chmod 0755 "$logs/$svc"
    for file in "$logs/$svc"/*.log; do
      check_path "$file"
      [ -f "$file" ] || continue
      chown "$uid:$gid" "$file"
      chmod 0644 "$file"
    done
  done
fi
