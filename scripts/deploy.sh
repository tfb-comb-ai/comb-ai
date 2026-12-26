#!/usr/bin/env bash

















set -euo pipefail

export HOME="${HOME:-$(getent passwd "$(id -u)" | cut -d: -f6)}"
cd "$(dirname "$0")/.."

PROJECT="${SHUZI_PROJECT:-shuzi}"
COMPOSE_FILE=docker-compose.prod.yml
C=(docker compose --project-name "$PROJECT" --env-file cube/.env -f "$COMPOSE_FILE")


pull_never() { docker compose "$1" --help 2>/dev/null | grep -q -- '--pull' && echo "--pull never"; }
read -ra RUN_NO_PULL <<< "$(pull_never run || true)"
read -ra UP_NO_PULL <<< "$(pull_never up || true)"
export SHUZI_COMPOSE_RUN_PULL="${RUN_NO_PULL[*]}" # deploy_guard.py 用

fail() { echo "部署失败：$*" >&2; exit 1; }


set -E
trap 'code=$?; echo "部署失败：第 ${LINENO} 行的命令返回了 ${code}：${BASH_COMMAND}" >&2' ERR


retry() {
  local times=$1 err=""
  shift
  for _ in $(seq 1 "$times"); do
    if { err="$("$@" 2>&1 >&3 3>&-)"; } 3>&1; then return 0; fi
    sleep 2
  done
  [ -z "$err" ] || echo "$err" >&2
  return 1
}
api_python() { "${C[@]}" exec -T api python "$@"; }

api_script() {
  local script=$1
  shift
  api_python - "$@" < "$script"
}


if [ -n "${SHUZI_REVISION:-}" ]; then
  revision="$SHUZI_REVISION"
elif command -v git >/dev/null && git rev-parse HEAD >/dev/null 2>&1; then
  revision="$(git rev-parse HEAD)"
elif [ -f REVISION ]; then
  revision="$(tr -d '[:space:]' < REVISION)"
else
  fail "不知道这份代码是哪个提交：没有 git 检出，也没有 push_images.sh 写的 REVISION 文件（要和代码一起拷过来），或用 SHUZI_REVISION=<完整提交号> 指定"
fi

[[ "$revision" =~ ^[0-9a-f]{7,40}$ ]] || fail "提交号要是十六进制（完整 40 位），现在是：$revision"
python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null ||
  fail "部署机的 python3 要 3.10 或更新（现在是 $(python3 --version 2>&1 || echo 没装)），配置脚本用到了 3.10 的语法"

exec 9>"${TMPDIR:-/tmp}/shuzi-deploy-$PROJECT.lock"
flock -n 9 || fail "已有一次部署在跑"



docker_dirs() {
  local dir
  for dir in "$(docker info --format '{{.DockerRootDir}}' 2>/dev/null)" /var/lib/containerd; do
    if [ -n "$dir" ] && [ -d "$dir" ]; then echo "$dir"; fi
  done
}
disk_of() { df -Pk "$1" 2>/dev/null | awk 'NR == 2 {print $6, int($2 / 1048576), int($4 / 1048576), $5 + 0}'; }
min_free="${SHUZI_MIN_FREE_GB:-5}"
while read -r dir; do
  read -r mount size free used <<< "$(disk_of "$dir")" || true
  [ -n "${used:-}" ] || continue
  echo "== 磁盘：$dir 在 ${mount}（共 ${size}G，剩 ${free}G，已用 ${used}%）"
  [ "$free" -ge "$min_free" ] ||
    fail "$dir 所在的盘只剩 ${free}G（至少要 ${min_free}G），什么都没动。先用 docker image ls 看看，再清旧镜像：docker image prune -af --filter until=720h（本机所有没有容器在用的旧镜像都会删，和别的项目共用时逐个 docker image rm；别清数据卷）"
  if [ "$mount" = / ] && [ "$size" -lt 100 ]; then
    echo "警告：$dir 还在 ${size}G 的系统盘上，平台数据和镜像会把它写满。有数据盘就用 scripts/move_docker_to_data_disk.sh 搬过去（要停机）" >&2
  fi
done < <(docker_dirs)



CONFIG_FILES=(production.env backend/.env cube/.env cube/api.env cube/scheduler.env)
CONFIG_BACKUP="${SHUZI_CONFIG_BACKUP:-$HOME/.local/state/shuzi-config/$PROJECT}"
for f in "${CONFIG_FILES[@]}"; do
  if [ ! -e "$f" ] && [ -f "$CONFIG_BACKUP/current/$f" ]; then
    mkdir -p "$(dirname "$f")"
    install -m 600 "$CONFIG_BACKUP/current/$f" "$f"
    echo "== 从备份取回 $f（$CONFIG_BACKUP/current）"
  fi
done
backup_config() {
  local stamp changed=""
  stamp="$(date +%Y%m%d-%H%M%S)"
  (umask 077 && mkdir -p "$CONFIG_BACKUP/current")
  for f in "${CONFIG_FILES[@]}"; do
    [ -f "$f" ] || continue
    if ! cmp -s "$f" "$CONFIG_BACKUP/current/$f"; then
      changed=1
      (umask 077 && mkdir -p "$CONFIG_BACKUP/current/$(dirname "$f")" "$CONFIG_BACKUP/$stamp/$(dirname "$f")")
      install -m 600 "$f" "$CONFIG_BACKUP/current/$f"
      install -m 600 "$f" "$CONFIG_BACKUP/$stamp/$f"
    fi
  done
  [ -n "$changed" ] && echo "== 配置已备份到 $CONFIG_BACKUP/current（历史在 $CONFIG_BACKUP/$stamp）"

  find "$CONFIG_BACKUP" -mindepth 1 -maxdepth 1 -type d -name '20*' | sort | head -n -10 | xargs -r rm -rf
}






if [ -f "$HOME/.config/shuzi/apollo.env" ] && [ -z "${APOLLO_META+set}" ]; then
  set -a

  . "$HOME/.config/shuzi/apollo.env"
  set +a
fi
if [ -n "${APOLLO_META:-}" ]; then
  echo "== 从 Apollo 取 production.env（${APOLLO_APP_ID:-?} / ${APOLLO_CLUSTER:-default} / ${APOLLO_NAMESPACE:-application}）"
  python3 scripts/apollo_env.py production.env || fail "从 Apollo 取配置失败，什么都没动"
fi
if [ -f production.env ]; then
  echo "== 生成运行配置（${revision:0:12}）"
  python3 scripts/production_config.py --apply
else

  for f in backend/.env cube/.env cube/api.env cube/scheduler.env; do
    [ -f "$f" ] || fail "缺 production.env，也缺 ${f}：先 make production-config-init 并按 production.env.example 填写"
  done
  echo "== 没有 production.env，沿用现有的 backend/.env、cube/*.env（${revision:0:12}）"
fi
python3 scripts/cube_cluster_env.py .
backup_config

cube_env() {
  python3 -c 'import sys
from pathlib import Path
from scripts.cube_cluster_env import read_env
print(read_env(Path("cube/.env")).get(sys.argv[1]) or "")' "$1"
}

registry="$(cube_env IMAGE_REGISTRY)"

cube_registry="$(cube_env CUBE_IMAGE_REGISTRY)"
cube_registry="${cube_registry:-$registry}"
if [ -n "$registry" ]; then
  tag="${IMAGE_TAG:-${revision:0:12}}"
  echo "== 从 $registry 拉镜像（标签 ${tag}），不在本机构建"
  for name in shuzi-backend shuzi-web shuzi-assistant shuzi-craft-exec; do
    image="$registry/$name:$tag"
    timeout --kill-after=10s 30m docker pull "$image" ||
      fail "拉不到 ${image}：先在能连镜像仓库的机器上对提交 ${revision:0:12} 跑 scripts/push_images.sh；部署机要先 docker login ${registry%%/*}"
    built="$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")"

    [ "$built" = "$revision" ] ||
      fail "$image 是提交 ${built:-（镜像里没有记录）} 构建的，和这次检出的 $revision 不是同一个"

    docker tag "$image" "$name:latest"
  done


  export CUBE_AGENT_IMAGE="${CUBE_AGENT_IMAGE:-$registry/shuzi-cube-agent:$tag}"
else
  echo "== 构建 api / web / assistant / craft-exec（scheduler 复用 api 的镜像）"
  timeout --kill-after=10s 30m "${C[@]}" build api web assistant craft-exec
fi



existing_api="$("${C[@]}" ps -a -q api)"
target_code=0
target=""
if [ -n "$existing_api" ]; then
  [ -n "$("${C[@]}" ps --status running -q api)" ] || fail "已有 API 容器没在运行，不能当成首次安装"
  target="$(api_script scripts/cube_deploy_target.py)" || target_code=$?
else
  target_code=2
fi
if [ "$target_code" = 0 ] && [ -n "$target" ]; then
  read -r cube_image cubestore_image cube_version <<< "$target"
  configured_version="$(python3 -c 'from pathlib import Path
from scripts.cube_cluster_env import read_env
print(read_env(Path("cube/.env")).get("CUBE_VERSION") or "")')"


  running_cube="$("${C[@]}" ps -q cube 2>/dev/null | head -n1)" || running_cube=""
  running_version=""
  if [ -n "$running_cube" ]; then
    running_version="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$running_cube" 2>/dev/null |
      sed -n 's/^SHUZI_CUBE_VERSION=//p' | head -n1)" || running_version=""
  fi
  current_version="${running_version:-$configured_version}"
  digest_re='^([a-z0-9.-]+(:[0-9]{1,5})?/)?[a-z0-9][a-z0-9._/-]*(:[A-Za-z0-9._-]+)?@sha256:[0-9a-f]{64}$'
  if [ "$cube_version" = "$configured_version" ]; then
    echo "Cube 目标版本 $cube_version 与当前配置一致，沿用 cube/.env 的镜像"
  elif [ -n "$current_version" ] && [ "$cube_version" != "$current_version" ] &&
    [ "$(printf '%s\n%s\n' "$cube_version" "$current_version" | sort -V | head -n1)" = "$cube_version" ] &&
    [ "${CUBE_ALLOW_DOWNGRADE:-}" != 1 ]; then

    fail "平台登记的 Cube 目标版本 $cube_version 低于当前在跑的 $current_version，不自动降级：登记错了按 cube/README.md「登记版本和实际不一致」修正；确实要降级就带 CUBE_ALLOW_DOWNGRADE=1 重跑"
  elif [[ "$cube_image" =~ $digest_re && "$cubestore_image" =~ $digest_re && "$cube_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then

    export CUBE_IMAGE="$cube_image" CUBESTORE_IMAGE="$cubestore_image" CUBE_VERSION="$cube_version"
    export CUBE_REFRESH_IMAGE="$cube_image" CUBE_REFRESH_VERSION="$cube_version" CUBESTORE_VERSION="$cube_version"
    if [ "$cube_version" = "$current_version" ]; then
      echo "Cube 保持在跑的版本 $cube_version（cube/.env 没记这一版，按平台目标固定镜像）"
    else
      echo "Cube 换到目标版本 $cube_version"
    fi
  else
    fail "平台返回的 Cube 目标版本不合法"
  fi
elif [ "$target_code" = 2 ] && [ -z "$existing_api" ]; then
  echo "首次部署，用编排里的 Cube 默认版本"
else
  fail "读取 Cube 部署目标失败（不回退旧镜像）"
fi



cube_image_of() {
  "${C[@]}" config --format json | python3 -c 'import json, sys
print(json.load(sys.stdin).get("services", {}).get(sys.argv[1], {}).get("image", ""))' "$1" 2>/dev/null || true
}
cube_sources() {
  python3 -c 'import sys
from pathlib import Path
from scripts.cube_local_deployer import image_mirrors, pull_sources
print("\n".join(pull_sources(sys.argv[1], sys.argv[2], image_mirrors(Path("cube/.env")))))' "$1" "$cube_registry"
}
pull_cube() {
  local service=$1 var=$2 current source
  current="$(cube_image_of "$service")"
  [ -n "$current" ] || fail "读不出 $service 的镜像"
  local sources=()
  mapfile -t sources < <(cube_sources "$current")
  for source in "${sources[@]}"; do
    if docker image inspect "$source" >/dev/null 2>&1; then
      export "$var=$source"
      echo "== ${service}：本机已有 ${source%@*}"
      return
    fi
  done
  for source in "${sources[@]}"; do
    if timeout --kill-after=10s 30m docker pull -q "$source" >/dev/null 2>&1; then
      export "$var=$source"
      echo "== ${service}：从 ${source%%/*} 拉到 ${source%@*}"
      return
    fi
    echo "   ${source%%/*} 拉不到 ${service} 的镜像，换下一个"
  done
  fail "${service} 的镜像在公司仓库、各镜像站和官方都拉不到（${current#*cubejs/}）"
}
if [ -n "$registry" ]; then
  pull_cube cube CUBE_IMAGE
  pull_cube cube-refresh-worker CUBE_REFRESH_IMAGE
  pull_cube cubestore CUBESTORE_IMAGE
else
  "${C[@]}" pull cube cube-refresh-worker cubestore
fi
deployed_cube_version="$("${C[@]}" config --format json | python3 scripts/cube_deploy_check.py --compose-version)"

echo "== 部署前核对：卷没换、数据库和卷对得上"

python3 scripts/deploy_guard.py --project "$PROJECT" -- "${C[@]:2}" ||
  fail "部署前核对没过（原因见上），没有停止或改动任何服务"

echo "== 停写、迁移数据库"
"${C[@]}" stop api scheduler assistant
restore() {
  "${C[@]}" start api scheduler assistant || true
  fail "$1"
}


"${C[@]}" run --rm --no-deps ${RUN_NO_PULL[@]+"${RUN_NO_PULL[@]}"} backend-init ||
  restore "后端数据卷属主修复失败，已恢复原服务"
"${C[@]}" run --rm --no-deps ${RUN_NO_PULL[@]+"${RUN_NO_PULL[@]}"} scheduler alembic upgrade head || restore "数据库迁移失败，已恢复原服务"
"${C[@]}" run --rm --no-deps ${RUN_NO_PULL[@]+"${RUN_NO_PULL[@]}"} scheduler python -m modules.data_platform.jdbc_bundled ||
  restore "预置 JDBC 驱动注册失败，已恢复原服务"


"${C[@]}" run --rm --no-deps ${RUN_NO_PULL[@]+"${RUN_NO_PULL[@]}"} assistant python -m shuzi_assistant.migrate ||
  restore "AI 助手库迁移失败，已恢复原服务：核对 ASSISTANT_DATABASE_URL 和 assistant schema 的授权"

echo "== 启动"
deployment_started="$(date -u +%s)"
"${C[@]}" up -d --no-build ${UP_NO_PULL[@]+"${UP_NO_PULL[@]}"} --remove-orphans

"${C[@]}" up -d --no-deps --no-build ${UP_NO_PULL[@]+"${UP_NO_PULL[@]}"} --force-recreate cube-agent




want_cube_js="$(sha256sum cube/cube.js | cut -c1-64)"
stale=()
for service in cube cube-refresh-worker; do
  while read -r instance; do
    [ -n "$instance" ] || continue
    have="$(docker exec "$instance" sha256sum /cube/conf/cube.js 2>/dev/null | cut -c1-64 || true)"
    if [ "$have" != "$want_cube_js" ]; then
      stale+=("$service")
      break
    fi
  done < <("${C[@]}" ps -q "$service")
done
if [ "${#stale[@]}" -gt 0 ]; then
  echo "cube.js 换了，重启 ${stale[*]} 载入新文件"
  "${C[@]}" restart "${stale[@]}"
fi

echo "== 验收"

retry 30 api_python -c '
import json, sys, urllib.request
try:
    with urllib.request.urlopen("http://127.0.0.1:8000/ready", timeout=3) as response:
        checks = json.load(response)
        ready = response.status == 200 and all(checks.get(k) == "ok" for k in ("database", "data_root", "status"))
except Exception:
    ready = False
sys.exit(0 if ready else 1)
' || fail "API 就绪检查没过（数据库、数据目录、状态必须都正常）"



deployer=(python3 "$PWD/scripts/install_cube_local_deployer.py" --project "$PROJECT" --compose-file "$COMPOSE_FILE" --env-file cube/.env)
if [ "$(id -u)" = 0 ]; then
  "${deployer[@]}"
elif sudo -n -l "${deployer[@]}" >/dev/null 2>&1; then
  sudo -n "${deployer[@]}"
else
  echo "警告：部署用户不能免密 sudo 执行 ${deployer[1]}，没装宿主机部署服务——页面上升级 Cube 版本不可用，其余不受影响" >&2
fi


jdbc_restart="$(retry 150 api_script scripts/cube_jdbc_deploy_check.py --since "$deployment_started")" ||
  fail "配置代理 5 分钟内没同步完启用的 JDBC 驱动"
if [ -n "$jdbc_restart" ]; then
  read -r -a services <<< "$jdbc_restart"
  for service in "${services[@]}"; do
    case "$service" in cube | cube-refresh-worker) ;; *) fail "JDBC 验收返回了未知服务 $service" ;; esac
  done
  deployment_started="$(date -u +%s)"
  "${C[@]}" restart "${services[@]}"
fi
retry 30 api_script scripts/cube_jdbc_deploy_check.py --since "$deployment_started" --require-loaded >/dev/null ||
  fail "本机 Cube 没回报启用的 JDBC 驱动都已加载"
retry 30 api_script scripts/cube_deploy_check.py --version "$deployed_cube_version" --since "$deployment_started" ||
  fail "Cube 验收没过：代理和三个服务要回报本轮版本、重启号、新鲜心跳，且 readyz 成功"

init="$("${C[@]}" ps -aq cube-runtime-init)"
[ "$(docker inspect --format '{{.State.Status}} {{.State.ExitCode}}' "$init")" = "exited 0" ] ||
  fail "Cube 运行卷初始化没成功"
for service in api scheduler web assistant craft-exec cube cube-refresh-worker cubestore cube-agent log-rotate; do
  mapfile -t instances < <("${C[@]}" ps -aq "$service")
  [ "${#instances[@]}" -ge 1 ] || fail "服务 $service 缺失"
  [ "$service" != scheduler ] || [ "${#instances[@]}" = 1 ] || fail "scheduler 必须是唯一实例"
  for instance in "${instances[@]}"; do
    [ "$(docker inspect --format '{{.State.Running}}' "$instance")" = true ] || fail "服务 $service 没在运行"
  done
done
for service in api scheduler; do
  "${C[@]}" exec -T "$service" python -c '
import sys
from core.settings import get_settings
sys.exit(0 if get_settings().dev_skip_auth is False else 1)
' || fail "$service 的免登录没关（DEV_SKIP_AUTH 必须是 false）"
done
api_python -c '
import json, sys, urllib.error, urllib.request
with urllib.request.urlopen("http://web/", timeout=3) as response:
    assert response.status == 200
with urllib.request.urlopen("http://web/api/v1/auth/providers", timeout=3) as response:
    assert response.status == 200 and isinstance(json.load(response), list)
try:
    urllib.request.urlopen("http://web/api/v1/auth/me", timeout=3)
except urllib.error.HTTPError as error:
    sys.exit(0 if error.code == 401 else 1)
sys.exit(1)
' || fail "Web 或认证代理验收没过（匿名访问 /api/v1/auth/me 必须返回 401）"


retry 150 api_python -c '
import urllib.request
urllib.request.urlopen("http://assistant:8001/healthz", timeout=3)
' || {
  "${C[@]}" logs --tail 40 assistant || true
  fail "AI 助手没就绪（等了 5 分钟）：看上面助手的日志；常见是 ASSISTANT_DATABASE_URL 或 assistant schema 的授权"
}


retry 15 "${C[@]}" exec -T assistant python -c '
import os, socket
s = socket.socket(socket.AF_UNIX)
s.settimeout(3)
s.connect(os.environ["ASSISTANT_CRAFT_EXEC_SOCKET"])
' || fail "AI 助手连不上 Craft 执行器的 socket：看 docker logs 里 craft-exec 有没有 listening"


log_dir="$(cube_env SHUZI_LOG_DIR)"
log_dir="${log_dir:-/data/logs/shuzi}"
for file in api/api.log scheduler/scheduler.log assistant/assistant.log web/access.log web/error.log \
  cube/cube.log cube-refresh-worker/cube-refresh-worker.log cubestore/cubestore.log; do
  retry 15 test -f "$log_dir/$file" ||
    fail "日志文件 $log_dir/$file 没生成：看对应容器的 docker logs 里有没有 log_file_unwritable / 日志文件不可写"
done
echo "日志目录：${log_dir}（每个服务一个子目录，log-rotate 按天轮转、保留 $(cube_env LOG_RETENTION_DAYS | sed 's/^$/180/') 天）"



release_tag="${RELEASE_TAG:-$(cube_env RELEASE_TAG)}"
if [ -n "$registry" ] && [ -n "$release_tag" ]; then
  if [[ ! "$release_tag" =~ ^[a-z][a-z0-9._-]{0,63}$ ]]; then
    echo "警告：RELEASE_TAG=${release_tag} 写法不对（小写字母开头，只用小写字母、数字、. _ -），没打标签" >&2
  else
    for name in shuzi-backend shuzi-web shuzi-assistant shuzi-craft-exec shuzi-cube-agent; do
      src="$registry/$name:$tag"
      dst="$registry/$name:$release_tag"

      if { docker image inspect "$src" >/dev/null 2>&1 || docker pull -q "$src" >/dev/null 2>&1; } &&
        docker tag "$src" "$dst" && docker push -q "$dst" >/dev/null 2>&1; then
        :
      else
        echo "警告：${dst} 没推上去（部署账号要有推送权限）；服务不受影响" >&2
      fi
    done
    echo "已把提交 ${tag} 的镜像标为 ${release_tag}"
  fi
fi



clean_old_images() {
  local dir used="" name full=""
  while read -r dir; do
    read -r _ _ _ used <<< "$(disk_of "$dir")" || true
    if [ "${used:-0}" -ge 60 ]; then full=1; fi
  done < <(docker_dirs)
  [ -n "$full" ] || return 0
  echo "== 清理旧镜像（每种留最近 5 个）"
  for name in shuzi-backend shuzi-web shuzi-assistant shuzi-craft-exec shuzi-cube-agent; do
    docker image ls --format '{{.CreatedAt}}|{{.Repository}}:{{.Tag}}' "$registry/$name" |
      grep -E ':[0-9a-f]{12}$' | sort -r | tail -n +6 | cut -d'|' -f2 | grep -vxF "$registry/$name:$tag" |
      while read -r old; do docker image rm "$old" >/dev/null 2>&1 && echo "   删了 $old"; done || true
  done
}
if [ -n "$registry" ]; then clean_old_images || true; fi

"${C[@]}" ps
echo "部署完成：${revision:0:12}"
