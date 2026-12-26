#!/usr/bin/env bash

























set -uo pipefail

cd "$(dirname "$0")/.." || exit 1


REPO_ROOT="$(pwd -P)"

API_PORT=8000
WEB_PORT=5173
ASSISTANT_PORT=8001





LOG_DIR="${SHUZI_DEV_LOG_DIR:-$HOME/.local/state/shuzi-dev}"
mkdir -p "$LOG_DIR"
API_LOG="$LOG_DIR/api.log"
WEB_LOG="$LOG_DIR/web.log"
SCHED_LOG="$LOG_DIR/scheduler.log"
ASSISTANT_LOG="$LOG_DIR/assistant.log"
OFFICE_PRO_LOG="$LOG_DIR/office-pro-proxy.log"
WEB_MODE_FILE="$LOG_DIR/web.mode"

SCHED_PID="$LOG_DIR/scheduler.pid"
API_PID="$LOG_DIR/api.pid"
ROTATE_PID="$LOG_DIR/rotate.pid"
LOG_MAX_MB="${SHUZI_DEV_LOG_MAX_MB:-100}"
LOG_MAX_BYTES=$((LOG_MAX_MB * 1024 * 1024))

load_cube_env() {
  local config="$REPO_ROOT/cube/$1.env"
  if [ -f "$config" ]; then
    set -a

    . "$config"
    set +a
  fi
}

pids_on_port() {


  ss -lptn "sport = :$1" 2>/dev/null | grep -oP 'pid=\K[0-9]+' | sort -u
}











repo_pids() {
  local pid cwd
  for pid in $(ls /proc 2>/dev/null | grep -E '^[0-9]+$'); do
    grep -qs "$1" "/proc/$pid/cmdline" 2>/dev/null || continue
    cwd=$(readlink -f "/proc/$pid/cwd" 2>/dev/null) || continue
    [ "$cwd" = "$REPO_ROOT/backend" ] && echo "$pid"
  done
}

scheduler_pids() { repo_pids apps.scheduler.main; }

scheduler_worker_pids() {

  local pid executable
  local -a args
  for pid in $(scheduler_pids); do
    args=()
    mapfile -d '' -t args < "/proc/$pid/cmdline" 2>/dev/null || continue
    executable="${args[0]:-}"
    if [[ "${executable##*/}" == python* && "${args[1]:-}" == "-m" &&
          "${args[2]:-}" == "apps.scheduler.main" ]]; then
      echo "$pid"
    fi
  done
}

stop() {
  if [ -f "$ROTATE_PID" ]; then
    kill "$(cat "$ROTATE_PID")" 2>/dev/null && echo "  已停止 日志轮转"
    rm -f "$ROTATE_PID"
  fi



  for pid in $(repo_pids apps.api.main); do
    kill "$pid" 2>/dev/null && echo "  已停止 后端守护 (pid $pid)"
  done
  rm -f "$API_PID"
  for port in "$API_PORT" "$WEB_PORT" "$ASSISTANT_PORT"; do
    for pid in $(pids_on_port "$port"); do
      kill "$pid" 2>/dev/null && echo "  已停止 :$port (pid $pid)"
    done
  done


  for pid in $(scheduler_pids); do
    kill "$pid" 2>/dev/null && echo "  已停止 调度器 (pid $pid)"
  done
  rm -f "$SCHED_PID"
  stop_office_pro
  sleep 2

  for pid in $(repo_pids apps.api.main); do kill -9 "$pid" 2>/dev/null; done
  for port in "$API_PORT" "$WEB_PORT" "$ASSISTANT_PORT"; do
    for pid in $(pids_on_port "$port"); do
      kill -9 "$pid" 2>/dev/null
    done
  done






  for pid in $(scheduler_pids); do
    kill -9 "$pid" 2>/dev/null && echo "  强杀   调度器残留 (pid $pid)"
  done
  for pid in $(office_pro_pids); do kill -9 "$pid" 2>/dev/null; done
}






OFFICE_PRO_SCRIPT=frontend/scripts/office-pro-dev-proxy.mjs


frontend_env() {
  local value="" file line
  for file in frontend/.env frontend/.env.local; do
    [ -f "$file" ] || continue
    line=$(grep -E "^$1=" "$file" | tail -1) && value="${line#*=}"
  done
  value="${value%\"}"; value="${value#\"}"; value="${value%\'}"; value="${value#\'}"
  echo "${!1:-$value}"
}

office_pro_port() {
  [ -f "$OFFICE_PRO_SCRIPT" ] || return 1
  [[ "$(frontend_env OFFICE_PRO_TARGET)" =~ ^http://(127\.0\.0\.1|localhost):([0-9]+)/?$ ]] || return 1
  echo "${BASH_REMATCH[2]}"
}


office_pro_pids() {
  local pid
  for pid in $(ls /proc 2>/dev/null | grep -E '^[0-9]+$'); do
    grep -qs office-pro-dev-proxy.mjs "/proc/$pid/cmdline" 2>/dev/null || continue
    [ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null)" = "$REPO_ROOT/frontend" ] && echo "$pid"
  done
}

start_office_pro() {
  local port holder
  port=$(office_pro_port) || return 0
  holder=$(pids_on_port "$port" | tr '\n' ' ')
  if [ -n "$holder" ]; then

    echo "  高阶 Office 代理  :$port 被别的进程占着（pid ${holder% }），没起；换 OFFICE_PRO_TARGET 的端口或先停掉它"
    return
  fi
  : > "$OFFICE_PRO_LOG"
  (cd frontend && setsid env OFFICE_PRO_PROXY_LISTEN="127.0.0.1:$port" \
     OFFICE_PRO_UPSTREAM="$(cd .. && frontend_env OFFICE_PRO_UPSTREAM)" \
     node scripts/office-pro-dev-proxy.mjs < /dev/null >> "$OFFICE_PRO_LOG" 2>&1 &) >> "$OFFICE_PRO_LOG" 2>&1
}

stop_office_pro() {
  local pid
  for pid in $(office_pro_pids); do
    kill "$pid" 2>/dev/null && echo "  已停止 高阶 Office 代理 (pid $pid)"
  done
}

office_pro_status() {
  local port pids
  port=$(office_pro_port) || return 0

  pids=$(comm -12 <(office_pro_pids | sort) <(pids_on_port "$port" | sort) | tr '\n' ' ')
  if [ -n "$pids" ]; then
    echo "  高阶 Office 代理  :$port 运行中 (pid ${pids% }) → $(grep -o '→ [^（]*' "$OFFICE_PRO_LOG" 2>/dev/null | tail -1 | cut -c5-)"
  else
    echo "  高阶 Office 代理  :$port 未运行（OFFICE_PRO_TARGET 指向它；日志 $OFFICE_PRO_LOG）"
  fi
}




start_assistant() {
  [ -x assistant/.venv/bin/uvicorn ] || {
    echo "  助手服务      未安装（make install-assistant），跳过"
    return
  }
  : > "$ASSISTANT_LOG"
  local db_url="${ASSISTANT_DATABASE_URL:-}"


  if [ -z "$db_url" ] && ! grep -qE '^ASSISTANT_DATABASE_URL=' assistant/.env 2>/dev/null; then
    db_url=$(grep -E '^DATABASE_URL=' backend/.env | head -1 | cut -d= -f2-)
  fi

  local secret_key="${ASSISTANT_SECRET_KEY:-}"
  if [ -z "$secret_key" ]; then
    secret_key=$(grep -E '^SECRET_ENCRYPTION_KEY=' backend/.env | head -1 | cut -d= -f2-)
  fi
  (
    cd assistant || exit 1
    export ASSISTANT_PLATFORM_URL="http://127.0.0.1:$API_PORT"
    [ -n "$db_url" ] && export ASSISTANT_DATABASE_URL="$db_url"
    [ -n "$secret_key" ] && export ASSISTANT_SECRET_KEY="$secret_key"
    .venv/bin/python -m shuzi_assistant.migrate >> "$ASSISTANT_LOG" 2>&1


    .venv/bin/python scripts/sync_craft_cli.py >> "$ASSISTANT_LOG" 2>&1 ||
      echo "  Craft 命令行没下载成功（看 $ASSISTANT_LOG），表格 / 文档 / 演示的 AI 改动执行不了"
    setsid .venv/bin/uvicorn shuzi_assistant.app:create_app --factory \
      --host 127.0.0.1 --port "$ASSISTANT_PORT" --reload --reload-dir shuzi_assistant \
      --timeout-graceful-shutdown 3 < /dev/null >> "$ASSISTANT_LOG" 2>&1 &
  ) >> "$ASSISTANT_LOG" 2>&1
}







cube_compose() {
  docker compose --env-file cube/.env -f cube/compose.yml "$@"
}



cube_api_url() {
  [ -f cube/api.env ] || return 0
  (load_cube_env api; echo "${CUBE_URL:-}")
}

cube_is_remote() {
  local host
  host=$(cube_api_url | sed -E 's#^[a-z]+://##; s#[:/].*$##')
  case "$host" in
    "" | localhost | 127.* | ::1 | cube) return 1 ;;
    *) return 0 ;;
  esac
}

start_cube() {
  if cube_is_remote; then
    echo "  Cube   远程 $(cube_api_url)，不在本机起"
    return
  fi
  if ! command -v docker >/dev/null 2>&1 || [ ! -f cube/.env ]; then
    echo "  Cube   跳过（没有 docker 或 cube/.env，见 cube/README.md）"
    return
  fi
  cube_compose up -d >/dev/null 2>&1 ||
    echo "  Cube   启动失败：docker compose --env-file cube/.env -f cube/compose.yml up -d 看原因"
}

stop_cube() {
  cube_is_remote && return 0
  command -v docker >/dev/null 2>&1 && [ -f cube/.env ] || return 0
  cube_compose stop >/dev/null 2>&1 && echo "  已停止 Cube（cube/compose.yml）"
}






web_mode() {
  echo "${SHUZI_WEB_MODE:-$(cat "$WEB_MODE_FILE" 2>/dev/null || echo dev)}"
}

start_web() {
  : > "$WEB_LOG"
  if [ "$(web_mode)" = preview ]; then
    (cd frontend && PORT="$WEB_PORT" NEXT_PUBLIC_API_TARGET="http://127.0.0.1:$API_PORT" \
       ASSISTANT_TARGET="http://127.0.0.1:$ASSISTANT_PORT" \
       OFFICE_PRO_TARGET="$(cd .. && frontend_env OFFICE_PRO_TARGET)" \
       setsid node scripts/preview-server.mjs < /dev/null >> "$WEB_LOG" 2>&1 &) >> "$WEB_LOG" 2>&1
    return
  fi


  rm -rf frontend/.next/dev



  (cd frontend && NEXT_PUBLIC_API_TARGET="http://127.0.0.1:$API_PORT" \
     setsid npm run dev < /dev/null >> "$WEB_LOG" 2>&1 &) >> "$WEB_LOG" 2>&1
}











restart_web() {
  local pid pgid leader_cwd
  for pid in $(pids_on_port "$WEB_PORT"); do
    pgid=$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' ')
    leader_cwd=$(readlink -f "/proc/$pgid/cwd" 2>/dev/null)
    if [ -n "$pgid" ] && [ "$leader_cwd" = "$REPO_ROOT/frontend" ]; then
      kill -TERM -- "-$pgid" 2>/dev/null && echo "  已停止 前端进程组 (pgid $pgid)"
    else
      kill "$pid" 2>/dev/null && echo "  已停止 :$WEB_PORT (pid $pid)"
    fi
  done
  for _ in $(seq 1 20); do
    [ -z "$(pids_on_port "$WEB_PORT")" ] && break
    sleep 0.5
  done
  for pid in $(pids_on_port "$WEB_PORT"); do kill -9 "$pid" 2>/dev/null; done
  start_web
  for _ in $(seq 1 60); do
    curl -sf -o /dev/null "http://127.0.0.1:$WEB_PORT/" && break
    sleep 1
  done
  status
}







schema_note() {
  local current="$1" head="$2"
  if [ -n "$current" ] && [ -n "$head" ] && [ "$current" != "$head" ]; then
    echo "  数据库        ⚠️  迁移落后（库在 ${current}，代码在 ${head}）：读新列的接口会 500、调度器会刷错误日志"
    echo "                跑 make migrate"
  fi
}

status() {
  api=$(curl -s --max-time 3 "http://127.0.0.1:$API_PORT/health" 2>/dev/null)
  web=$(curl -s --max-time 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$WEB_PORT/" 2>/dev/null)
  echo "  后端   :$API_PORT  ${api:-未响应}"
  echo "  前端   :$WEB_PORT  ${web:-未响应}$([ "$(web_mode)" = preview ] && echo "（静态预览：改了前端代码要重新 make preview，或换 make dev）")"
  assistant=$(curl -s --max-time 3 "http://127.0.0.1:$ASSISTANT_PORT/healthz" 2>/dev/null)
  echo "  助手   :$ASSISTANT_PORT  ${assistant:-未响应}"
  office_pro_status
  if cube_is_remote; then
    local url ready
    url=$(cube_api_url)
    ready=$(curl -s --max-time 3 "${url%/}/readyz" 2>/dev/null)
    echo "  Cube   远程 $url  ${ready:-未响应（Cube 在那台机器上，去那边看 docker logs）}"
  elif command -v docker >/dev/null 2>&1; then
    local cube
    cube=$(docker ps --filter label=com.docker.compose.project=shuzi-cube --format '{{.Names}}' 2>/dev/null | wc -l)
    echo "  Cube   :4000  $([ "$cube" -gt 0 ] && echo "运行中（$cube 个容器）" || echo "已停止（make dev / make preview 会拉起）")"
  fi
  if [ "$web" = "500" ]; then
    echo "         前端 500：多半是装了新依赖或改了 next/postcss 配置后开发服务器没重启。"
    echo "         跑 make dev-restart-web（只重启前端）；原因看 $WEB_LOG"
  fi
  schema_note \
    "$(cd backend && .venv/bin/alembic current 2>/dev/null | grep -oP '^\S+' | head -1)" \
    "$(cd backend && .venv/bin/alembic heads 2>/dev/null | grep -oP '^\S+' | head -1)"


  local sched
  sched=$(scheduler_worker_pids | tr '\n' ' ')
  case $(echo "$sched" | wc -w) in
    0) echo "  调度器        未运行（导出任务会一直排队）" ;;
    1) echo "  调度器        运行中 (pid ${sched% })" ;;
    *) echo "  调度器        ⚠️  跑了多个 (pid $sched)——违反唯一写者，跑 dev-stop 清掉" ;;
  esac
}



ensure_jwt_key() {
  local env=backend/.env key
  [ -f "$env" ] || return 0
  key=$(grep -E '^JWT_SIGNING_KEYS=' "$env" | tail -1 | cut -d= -f2-)
  case "$key" in CHANGE_ME*|dev-only-change-me|'') ;; *) [ ${#key} -ge 32 ] && return 0 ;; esac
  key=$(openssl rand -hex 32 2>/dev/null || python3 -c 'import secrets; print(secrets.token_hex(32))')
  if grep -qE '^JWT_SIGNING_KEYS=' "$env"; then
    sed -i.bak -E "s|^JWT_SIGNING_KEYS=.*|JWT_SIGNING_KEYS=$key|" "$env" && rm -f "$env.bak"
  else
    echo "JWT_SIGNING_KEYS=$key" >> "$env"
  fi
  echo "已为 backend/.env 生成 JWT_SIGNING_KEYS"
}

start() {
  stop

  echo "${SHUZI_WEB_MODE:-dev}" > "$WEB_MODE_FILE"
  start_cube

  if [ ! -f backend/.env ]; then
    echo "❌ 缺少 backend/.env，先 cp backend/.env.example backend/.env 并填好 DATABASE_URL 与 SECRET_ENCRYPTION_KEY"
    exit 1
  fi
  ensure_jwt_key

















  : > "$API_LOG"


  (cd backend && load_cube_env api && ASSISTANT_URL="${ASSISTANT_URL-http://127.0.0.1:$ASSISTANT_PORT}" LOG_ROOT="$(cd "$LOG_DIR" && pwd)" DEV_ENDPOINTS="${DEV_ENDPOINTS:-true}" setsid sh -c 'echo $$ > "$1"; exec .venv/bin/watchfiles \
       --filter python "../scripts/supervise.sh .venv/bin/uvicorn apps.api.main:app --host $2 --port $3 --workers $4 --timeout-graceful-shutdown 3" \
       apps contracts core db modules' \
     _ "$API_PID" "${SHUZI_API_HOST:-127.0.0.1}" "$API_PORT" "${API_WORKERS:-4}" \
     < /dev/null >> "$API_LOG" 2>&1 &) >> "$API_LOG" 2>&1  # 外层也重定向，理由见 start_web
  start_office_pro
  start_web
  start_assistant



















  : > "$SCHED_LOG"
  (cd backend && load_cube_env scheduler && setsid sh -c 'echo $$ > "$1"; exec .venv/bin/watchfiles \
       --filter python "../scripts/supervise.sh .venv/bin/python -m apps.scheduler.main" \
       apps contracts core db modules' \
     _ "$SCHED_PID" < /dev/null >> "$SCHED_LOG" 2>&1 &) >> "$SCHED_LOG" 2>&1



  setsid "$0" _rotate < /dev/null > /dev/null 2>&1 &

  for _ in $(seq 1 40); do
    curl -sf "http://127.0.0.1:$API_PORT/health" >/dev/null 2>&1 &&
      curl -sf "http://127.0.0.1:$WEB_PORT/" >/dev/null 2>&1 && break
    sleep 1
  done

  warm

  status
  echo
  echo "  打开 http://localhost:$WEB_PORT"
  echo "  接口文档 http://localhost:$API_PORT/api/docs"
  echo "  日志 $API_LOG / $WEB_LOG / $SCHED_LOG / $ASSISTANT_LOG"
}




rotate_loop() {
  echo $$ > "$ROTATE_PID"
  while true; do
    sleep 30
    local log size
    for log in "$API_LOG" "$WEB_LOG" "$SCHED_LOG" "$ASSISTANT_LOG" "$OFFICE_PRO_LOG"; do
      [ -f "$log" ] || continue
      size=$(stat -c%s "$log" 2>/dev/null || echo 0)
      [ "$size" -gt "$LOG_MAX_BYTES" ] && : > "$log"
    done
  done
}










warm() {
  if [ -z "${WARM:-}" ]; then
    echo "  预热   未开启（WARM=1 make dev 打开）——每条路由第一次访问要等编译"
    return
  fi

  local routes
  routes=$(cd frontend/app && find . -name 'page.tsx' \
    | sed -E -e 's|^\./||' -e 's|/?page\.tsx$||' -e 's|\([^)]*\)/?||g' \
             -e 's|^|/|' -e 's|//+|/|g' | sort)

  local count=0
  for route in $routes; do
    curl -sf -o /dev/null --max-time 60 "http://127.0.0.1:$WEB_PORT$route" && count=$((count + 1))
  done
  echo "  预热   $count 条路由已编译"
}

case "${1:-start}" in
  start) start ;;
  stop) stop; stop_cube; echo "已停止" ;;
  status) status ;;
  restart-web) restart_web ;;
  restart-assistant)
    for pid in $(pids_on_port "$ASSISTANT_PORT"); do kill "$pid" 2>/dev/null; done
    sleep 1
    start_assistant
    sleep 3
    status
    ;;

  office-pro-proxy)
    case "${2:-status}" in
      start) start_office_pro ;;
      stop) stop_office_pro ;;
      restart) stop_office_pro; sleep 1; for pid in $(office_pro_pids); do kill -9 "$pid" 2>/dev/null; done; start_office_pro ;;
      status) ;;
      *) echo "用法: bash scripts/devstack.sh office-pro-proxy {start|stop|restart|status}"; exit 1 ;;
    esac
    sleep 1
    office_pro_port >/dev/null || echo "  高阶 Office 代理  没配（frontend/.env 的 OFFICE_PRO_TARGET 不是 http://127.0.0.1:<端口>），不起"
    office_pro_status
    ;;
  jwt-key) ensure_jwt_key ;;  # make migrate 也调它：一键起步不要求手填密钥
  _rotate) rotate_loop ;;  # 内部子命令，start() 用 setsid 拉起，不给人手动跑
  *) echo "用法: bash scripts/devstack.sh {start|stop|status|restart-web|restart-assistant|office-pro-proxy}"; exit 1 ;;
esac
