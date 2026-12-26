#!/usr/bin/env bash












set -Eeuo pipefail
export LC_ALL=C.UTF-8

ACTION="${1:-check}"
DATA_DISK="${DATA_DISK:-/data}"
BASE="$DATA_DISK/var-lib"
STATE="$BASE/.shuzi-running" # 搬之前在跑的容器和部署服务：Docker 起不来时退回要靠它
MARKER="$BASE/.shuzi-docker-data" # 有它才认这个目录是本脚本建的，复制时才敢删里面多余的文件
DIRS=(/var/lib/docker /var/lib/containerd)
OLD=.before-move
FSTAB=/etc/fstab
FSTAB_BEGIN="# BEGIN shuzi docker data"
FSTAB_END="# END shuzi docker data"
WAIT_SECONDS="${WAIT_SECONDS:-600}"

say() { echo "== $*"; }
fail() { echo "失败：$*" >&2; exit 1; }
target() { echo "$BASE/${1##*/}"; }
gb() { echo "$(($1 / 1024 / 1024))G"; }
free_kb() { df -Pk "$1" | awk 'NR == 2 {print $4}'; }
is_moved() { mountpoint -q "${DIRS[0]}" && mountpoint -q "${DIRS[1]}" && grep -qxF "$FSTAB_BEGIN" "$FSTAB"; }

[ "$(id -u)" = 0 ] || fail "要用 root 跑"
[[ "$DATA_DISK" =~ ^/[A-Za-z0-9._/-]+$ ]] || fail "DATA_DISK 要是绝对路径，不能带空格"
for tool in rsync mountpoint systemctl docker flock; do
  command -v "$tool" >/dev/null || fail "没装 ${tool}（rsync 用 dnf install -y rsync 装）"
done

preflight() {
  [ "$(docker info -f '{{.DockerRootDir}}' 2>/dev/null)" = "${DIRS[0]}" ] ||
    fail "Docker 没在运行，或数据目录不是 ${DIRS[0]}"
  mountpoint -q "$DATA_DISK" || fail "$DATA_DISK 不是单独挂载的盘"
  grep -Eq "^[^#[:space:]]+[[:space:]]+$DATA_DISK/?[[:space:]]" "$FSTAB" ||
    fail "$DATA_DISK 没写进 ${FSTAB}，重启后不会自动挂载：先补上"
  if [ "$(findmnt -no FSTYPE "$DATA_DISK")" = xfs ]; then
    xfs_info "$DATA_DISK" | grep ftype=1 >/dev/null || fail "$DATA_DISK 的 xfs 是 ftype=0，Docker 用不了"
  fi
  local dir need=0 free temporary
  temporary="$(docker ps -q | xargs -r docker inspect -f '{{if .HostConfig.AutoRemove}}{{.Name}}{{end}}' | xargs)"
  [ -z "$temporary" ] || fail "这些是临时容器（--rm），停了就会被删掉，等它们跑完再搬：$temporary"
  for dir in "${DIRS[@]}"; do
    [ -d "$dir" ] && [ ! -L "$dir" ] || fail "$dir 不存在，或是软链接"
    ! mountpoint -q "$dir" || fail "$dir 已经是单独的挂载点"
    [ ! -e "$dir$OLD" ] || fail "$dir$OLD 已经存在，先确认它是什么"
    [ "$(stat -c %d "$dir")" != "$(stat -c %d "$DATA_DISK")" ] || fail "$dir 本来就在 $DATA_DISK 这块盘上"
    need=$((need + $(du -xsk "$dir" | cut -f1)))
  done
  ! grep -qxF "$FSTAB_BEGIN" "$FSTAB" || fail "$FSTAB 里已有本脚本写的挂载，但目录没挂上：先查清楚"
  if [ -e "$BASE" ] && [ ! -e "$MARKER" ]; then fail "$BASE 已经存在，不是本脚本建的"; fi
  free="$(free_kb "$DATA_DISK")"
  [ "$free" -gt $((need + 10 * 1024 * 1024)) ] ||
    fail "$DATA_DISK 只剩 $(gb "$free")，要搬 $(gb "$need")，还要多留 10G"
  say "可以搬：$(gb "$need") → ${BASE}，$DATA_DISK 剩 $(gb "$free")"
}

lock_deploy() {
  local lock

  for lock in /tmp/shuzi-deploy-*.lock; do
    [ -e "$lock" ] || continue
    exec {fd}<"$lock"
    flock -n "$fd" || fail "有一次部署正在跑（${lock}），等它结束"
  done
}

running=()
deployers=()
volumes=""
stage=""

stop_all() {
  if docker info >/dev/null 2>&1; then
    mapfile -t running < <(docker ps --format '{{.Names}}')
    volumes="$(docker volume ls -q | sort)"
  fi
  mapfile -t deployers < <(systemctl list-units --plain --no-legend --state=active 'shuzi-cube-deployer-*' | awk '{print $1}')

  if [ "$ACTION" = rollback ] && [ -f "$STATE" ]; then
    mapfile -t running < <({ sed -n 's/^container //p' "$STATE"; printf '%s\n' "${running[@]}"; } | sed '/^$/d' | sort -u)
    mapfile -t deployers < <({ sed -n 's/^unit //p' "$STATE"; printf '%s\n' "${deployers[@]}"; } | sed '/^$/d' | sort -u)
  fi
  say "停 Docker（要恢复的容器 ${#running[@]} 个）"
  stage=stopped
  [ "${#deployers[@]}" = 0 ] || systemctl stop "${deployers[@]}"
  systemctl stop docker.socket docker.service containerd.service

  local _
  for _ in $(seq 1 15); do
    pgrep -f containerd-shim >/dev/null || break
    sleep 2
  done
  ! pgrep -f containerd-shim >/dev/null || fail "Docker 停了，还有容器在跑（多半开了 live-restore）：先手动停掉容器"


  local dir path mounts
  for dir in "${DIRS[@]}"; do
    mapfile -t mounts < <(awk -v dir="$dir/" 'index($2, dir) == 1 {print $2}' /proc/mounts | tac)
    for path in "${mounts[@]}"; do
      case "${path#"$dir"/}" in
        rootfs/* | overlay2/* | containers/* | tmpmounts/* | io.containerd.*) umount "$path" || fail "$path 卸不掉" ;;
        *) fail "$path 是另外挂进来的，脚本不会搬它：先处理掉" ;;
      esac
    done
  done
}

start_docker() {
  local name bad=""
  systemctl start containerd.service docker.socket docker.service || return 1


  for name in "${running[@]}"; do
    [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" = true ] ||
      docker start "$name" >/dev/null || bad+=" $name"
  done
  [ "${#deployers[@]}" = 0 ] || systemctl start "${deployers[@]}" || bad+=" ${deployers[*]}"
  [ -z "$bad" ] || { echo "没起来：$bad" >&2; return 1; }
}

copy() {
  local from=$1 to=$2 left
  say "复制 $from → $to"

  [ -n "$(ls -A "$from")" ] || fail "$from 是空的"
  mkdir -p "$to"

  find "$from" -xdev -type s -printf '/%P\0' | sed -z '/[[*?]/s/[[*?\\]/\\&/g' | rsync --from0 --exclude-from=- -aHAXSx --numeric-ids --delete --modify-window=-1 "$from/" "$to/"
  left="$(find "$from" -xdev -type s -printf '/%P\0' | sed -z '/[[*?]/s/[[*?\\]/\\&/g' | rsync --from0 --exclude-from=- -aHAXxn --numeric-ids --delete --modify-window=-1 --itemize-changes "$from/" "$to/")"
  [ -z "$left" ] || fail "核对不一致：$(head -n 5 <<< "$left")"
}

write_fstab() {
  local tmp dir
  tmp="$(mktemp "$FSTAB.XXXXXX")"
  sed "/^$FSTAB_BEGIN\$/,/^$FSTAB_END\$/d" "$FSTAB" > "$tmp"
  if [ "${1:-}" = add ]; then
    [ -z "$(tail -c 1 "$tmp")" ] || echo >> "$tmp"
    {
      echo "$FSTAB_BEGIN"
      for dir in "${DIRS[@]}"; do
        echo "$(target "$dir") $dir none bind,nofail,x-systemd.requires-mounts-for=$DATA_DISK 0 0"
      done
      echo "$FSTAB_END"
    } >> "$tmp"
  fi
  chmod --reference="$FSTAB" "$tmp"
  mv "$tmp" "$FSTAB"

  local unit drop
  for unit in docker containerd; do
    drop="/etc/systemd/system/$unit.service.d/shuzi-data-disk.conf"
    if [ "${1:-}" = add ]; then
      mkdir -p "${drop%/*}"
      printf '[Unit]\nRequiresMountsFor=%s\n' "${DIRS[*]}" > "$drop"
    else
      rm -f "$drop"
      rmdir "${drop%/*}" 2>/dev/null || true
    fi
  done
  systemctl daemon-reload
}

to_data_disk() {
  local dir
  stage=switched
  cp -p "$FSTAB" "$FSTAB.before-shuzi-docker"
  for dir in "${DIRS[@]}"; do
    mv -T "$dir" "$dir$OLD"
    mkdir "$dir"
    chmod --reference="$dir$OLD" "$dir"
  done
  write_fstab add
  for dir in "${DIRS[@]}"; do
    mount "$dir"
    [ "$(stat -c %d:%i "$dir")" = "$(stat -c %d:%i "$(target "$dir")")" ] || fail "$dir 没挂到数据盘上"
  done
}



to_system_disk() {
  local dir
  for dir in "${DIRS[@]}"; do
    ! mountpoint -q "$dir" || umount "$dir" || return 1
  done
  for dir in "${DIRS[@]}"; do
    [ -d "$dir$OLD" ] || continue
    if [ -d "$dir" ]; then rmdir "$dir" || return 2; fi # 只删空的挂载点
    mv -T "$dir$OLD" "$dir" || return 2
  done
  write_fstab || return 2
}

on_exit() {
  local code=$?
  [ "$code" != 0 ] || return 0
  trap - EXIT ERR
  set +e
  case "$stage" in
    stopped)
      echo "没有切换目录，重新启动 Docker" >&2
      start_docker ;;
    switched)
      echo "切换没完成，退回系统盘上的原目录" >&2
      if to_system_disk; then start_docker; else echo "退回失败：Docker 停着，旧数据在 ${DIRS[*]/%/$OLD}，先别重启机器" >&2; fi ;;
    started)
      echo "目录已经换好，但启动后没全部正常。先看 docker ps -a 和容器日志；要退回就跑：bash $0 rollback" >&2 ;;
  esac
  exit "$code"
}
trap on_exit EXIT

trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'echo "第 ${LINENO} 行的命令失败：${BASH_COMMAND}" >&2' ERR

start_and_check() {
  local name state deadline bad
  say "启动 Docker"
  stage=started
  start_docker || fail "Docker 或上面列出的容器没起来"
  [ -z "$volumes" ] || [ "$(docker volume ls -q | sort)" = "$volumes" ] || fail "数据卷清单和搬之前不一样"
  say "等 ${#running[@]} 个容器恢复"
  deadline=$((SECONDS + WAIT_SECONDS))
  while :; do
    bad=""
    for name in "${running[@]}"; do
      state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$name")"
      case "$state" in "running " | "running healthy") ;; *) bad+=" $name($state)" ;; esac
    done
    [ -n "$bad" ] || break
    [ "$SECONDS" -lt "$deadline" ] || fail "这些容器没恢复：$bad"
    sleep 5
  done
}

show() {
  df -h / "$DATA_DISK" "${DIRS[@]}" || true
}

case "$ACTION" in
  check)
    if is_moved; then say "已经在数据盘上"; else preflight; fi
    show ;;
  migrate)
    ! is_moved || { say "已经在数据盘上，不用再搬"; show; exit 0; }
    preflight
    lock_deploy
    stop_all
    mkdir -p "$BASE"
    touch "$MARKER"
    { printf 'container %s\n' "${running[@]}"; printf 'unit %s\n' "${deployers[@]}"; } > "$STATE"
    for dir in "${DIRS[@]}"; do copy "$dir" "$(target "$dir")"; done
    say "换成数据盘上的目录"
    to_data_disk
    start_and_check
    show
    say "搬完了。打开平台确认报表正常后，再跑 bash $0 cleanup 删掉系统盘上的旧目录" ;;
  rollback)
    is_moved || fail "现在不在数据盘上，不用退回"
    lock_deploy
    need=0
    for dir in "${DIRS[@]}"; do
      need=$((need + $(du -xsk "$dir" | cut -f1)))
      [ ! -d "$dir$OLD" ] || need=$((need - $(du -xsk "$dir$OLD" | cut -f1)))
    done
    [ "$(free_kb /var/lib)" -gt $((need + 2 * 1024 * 1024)) ] ||
      fail "系统盘只剩 $(gb "$(free_kb /var/lib)")，放不下（还差的数据加 2G 余量）：先清理旧镜像"
    stop_all

    for dir in "${DIRS[@]}"; do copy "$(target "$dir")" "$dir$OLD"; done
    say "换回系统盘上的目录"
    code=0
    to_system_disk || code=$?
    if [ "$code" = 1 ]; then
      for dir in "${DIRS[@]}"; do mountpoint -q "$dir" || mount "$dir"; done
      fail "目录正被别的程序占着，卸不下来（用 fuser -vm ${DIRS[0]} 看是谁）：仍用数据盘"
    fi
    [ "$code" = 0 ] || { stage=""; fail "切换没完成，Docker 停着，先别重启机器：系统盘上的数据在 ${DIRS[*]} 或 ${DIRS[*]/%/$OLD}"; }
    start_and_check
    show
    say "已退回系统盘。数据盘上的副本还在 ${BASE}，确认不用了再手动删" ;;
  cleanup)
    is_moved || fail "还没搬到数据盘，旧目录就是正在用的数据，不能删"
    docker info >/dev/null 2>&1 || fail "Docker 没在运行，先确认平台正常再删"
    for dir in "${DIRS[@]}"; do
      [ -d "$dir$OLD" ] || continue
      say "删除 $dir$OLD"
      rm -rf --one-file-system "$dir$OLD"
    done
    show ;;
  *) fail "用法：bash $0 check|migrate|rollback|cleanup" ;;
esac
