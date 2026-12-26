#!/usr/bin/env bash


















































set -euo pipefail

export HOME="${HOME:-$(getent passwd "$(id -u)" | cut -d: -f6)}"
cd "$(dirname "$0")/.."




if [ -f "$HOME/.config/shuzi/apollo.env" ] && [ -z "${APOLLO_META+set}" ]; then
  set -a

  . "$HOME/.config/shuzi/apollo.env"
  set +a
fi
if [ -n "${APOLLO_META:-}" ]; then
  apollo_exports="$(python3 scripts/apollo_env.py --exports IMAGE_REGISTRY CUBE_IMAGE_REGISTRY \
    BASE_IMAGE_REGISTRY PYTHON_IMAGE NODE_IMAGE NGINX_IMAGE PIP_INDEX_URL NPM_REGISTRY CRAFT_MIRROR CRAFT_GITHUB_PROXY \
    AGENT_NODE_IMAGE APK_MIRROR APT_MIRROR CUBE_SOURCE_REGISTRY)" || {
    echo "推送失败：从 Apollo 取构建参数失败（${APOLLO_APP_ID:-?}），什么都没构建" >&2
    exit 1
  }
  eval "$apollo_exports"
  echo "== 构建参数从 Apollo 取（${APOLLO_APP_ID:-?} / ${APOLLO_CLUSTER:-default} / ${APOLLO_NAMESPACE:-application}）"
fi

registry="${IMAGE_REGISTRY:-}"
cube_registry="${CUBE_IMAGE_REGISTRY:-}"
cube=default
insecure=""
while [ $# -gt 0 ]; do
  case "$1" in
    --registry) registry="${2:?--registry 后面要跟镜像仓库前缀}"; shift 2 ;;
    --cube-registry) cube_registry="${2:?--cube-registry 后面要跟镜像仓库前缀}"; shift 2 ;;
    --skip-cube) cube=skip; shift ;;
    --cube-all) cube=all; shift ;;
    --cube-version)
      [[ "${2:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "--cube-version 后面要跟版本号，如 1.8.18" >&2; exit 2; }
      cube_versions="${cube_versions:-} $2"; shift 2 ;;
    --insecure) insecure=1; shift ;;
    -h | --help) awk 'NR > 1 && /^set -euo/ { exit } NR > 1' "$0"; exit 0 ;;
    *) echo "不认识的参数：$1（--help 看用法）" >&2; exit 2 ;;
  esac
done
[ -n "$registry" ] || {
  echo "要给镜像仓库前缀：--registry <主机/项目>，或环境变量 IMAGE_REGISTRY（和部署机 production.env 的 IMAGE_REGISTRY 一致）" >&2
  exit 2
}
registry="${registry%/}"
cube_registry="${cube_registry:-$registry}"
cube_registry="${cube_registry%/}"

fail() { echo "推送失败：$*" >&2; exit 1; }

command -v docker >/dev/null || fail "没有 docker"
docker info >/dev/null 2>&1 || fail "连不上 docker daemon"


if command -v crane >/dev/null; then
  exists() { crane digest ${insecure:+--insecure} "$1" >/dev/null 2>&1; }
  copy() { crane copy ${insecure:+--insecure} "$1" "$2"; }
elif [ -n "$insecure" ] && { [ "$cube" != skip ] || [ -n "${cube_versions:-}" ]; }; then
  fail "http 仓库复制 Cube 镜像要用 crane（brew install crane），或加 --skip-cube 先只推应用镜像"
else
  exists() { docker buildx imagetools inspect "$1" >/dev/null 2>&1; }
  copy() { docker buildx imagetools create --tag "$2" "$1"; }
fi
revision="$(git rev-parse HEAD)"
tag="${revision:0:12}"
dirty="$(git status --porcelain -- backend assistant frontend cube/cube.js cube/runtime docker/cube-agent docker/craft-exec)"
[ -z "$dirty" ] || fail "构建目录（backend / assistant / frontend / cube）里有未提交的改动，镜像会和提交 $tag 对不上：
$dirty"
if [ "$(uname -m)" = arm64 ] || [ "$(uname -m)" = aarch64 ]; then
  echo "提示：本机是 ARM，后端 / 助手镜像在 amd64 模拟里构建；Docker Desktop 打开「Use Rosetta for x86_64/amd64 emulation」会快很多。" >&2
fi

extra_tags=(latest)
while read -r git_tag; do
  case "$git_tag" in v[0-9]*) extra_tags+=("$git_tag") ;; esac
done < <(git tag --points-at HEAD 2>/dev/null)
version="$(printf '%s\n' "${extra_tags[@]}" | grep '^v' | head -1 || true)"


version="${version:-${SHUZI_VERSION:-}}"
built_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
if [ -z "$(git branch -r --contains HEAD 2>/dev/null)" ]; then
  echo "提醒：提交 $tag 还不在任何远程分支上。Jenkins 从 GitLab 检出这个提交才能部署，记得先推送代码。" >&2
fi





reuse() {
  local name=$1 image=$2 previous old
  [ "${SHUZI_FULL_BUILD:-0}" != 1 ] && [ -n "${watch:-}" ] || return 1
  previous="$registry/$name:latest"
  old="$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' \
    "$previous" 2>/dev/null)" || return 1
  [[ "$old" =~ ^[0-9a-f]{40}$ ]] && git cat-file -e "$old^{commit}" 2>/dev/null || return 1

  git diff --quiet "$old" "$revision" -- $watch || return 1
  echo "== $name：自 ${old:0:12} 以来 $watch 没改，沿用那个镜像只换提交号"
  printf 'FROM %s\nLABEL org.opencontainers.image.revision=%s\nENV SHUZI_REVISION=%s SHUZI_VERSION=%s SHUZI_BUILT_AT=%s\n' \
    "$previous" "$revision" "$revision" "$version" "$built_at" |
    docker build --platform linux/amd64 --tag "$image" -
}

build() {
  local name=$1 context=$2
  shift 2
  local image="$registry/$name:$tag"
  if ! reuse "$name" "$image"; then
    echo "== 构建 $image"
    docker build --platform linux/amd64 \
      --label "org.opencontainers.image.revision=$revision" \
      --label "org.opencontainers.image.title=$name" \
      --tag "$image" "$@" "$context"
  fi
  echo "== 推送 $image"
  docker push "$image"
  local extra
  for extra in "${extra_tags[@]}"; do
    docker tag "$image" "$registry/$name:$extra"
    docker push -q "$registry/$name:$extra" >/dev/null
  done
  echo "== 同时标为 ${extra_tags[*]}"
}

base="${BASE_IMAGE_REGISTRY:-docker.1ms.run/library}"
python_image="${PYTHON_IMAGE:-$base/python:3.12-slim}"
pip_index="${PIP_INDEX_URL:-https://pypi.tuna.tsinghua.edu.cn/simple}"
apt_mirror="${APT_MIRROR:-https://mirrors.tuna.tsinghua.edu.cn}"
apk_mirror="${APK_MIRROR:-https://mirrors.tuna.tsinghua.edu.cn/alpine}"

watch="backend" build shuzi-backend backend --build-arg "PYTHON_IMAGE=$python_image" --build-arg "PIP_INDEX_URL=$pip_index" \
  --build-arg "APT_MIRROR=$apt_mirror" \
  --build-arg "SHUZI_REVISION=$revision" --build-arg "SHUZI_VERSION=$version" --build-arg "SHUZI_BUILT_AT=$built_at"
watch="assistant" build shuzi-assistant assistant --build-arg "PYTHON_IMAGE=$python_image" --build-arg "PIP_INDEX_URL=$pip_index" \
  --build-arg "APT_MIRROR=$apt_mirror"
watch="frontend" build shuzi-web frontend \
  --build-arg "NODE_IMAGE=${NODE_IMAGE:-$base/node:22-alpine}" \
  --build-arg "NGINX_IMAGE=${NGINX_IMAGE:-$base/nginx:1.30-alpine}" \
  --build-arg "APK_MIRROR=$apk_mirror" \
  --build-arg "NPM_REGISTRY=${NPM_REGISTRY:-https://registry.npmmirror.com}" \
  --build-arg "CRAFT_MIRROR=${CRAFT_MIRROR:-}" --build-arg "CRAFT_GITHUB_PROXY=${CRAFT_GITHUB_PROXY:-}"


watch="docker/craft-exec assistant/craft/versions.yml assistant/craft/craft_exec.py assistant/scripts/sync_craft_cli.py" build shuzi-craft-exec . --file docker/craft-exec/Dockerfile \
  --build-arg "PYTHON_IMAGE=$python_image" --build-arg "PIP_INDEX_URL=$pip_index" \
  --build-arg "APT_MIRROR=$apt_mirror" \
  --build-arg "CRAFT_MIRROR=${CRAFT_MIRROR:-}" --build-arg "CRAFT_GITHUB_PROXY=${CRAFT_GITHUB_PROXY:-}"

watch="docker/cube-agent cube/runtime cube/cube.js" build shuzi-cube-agent . --file docker/cube-agent/Dockerfile \
  --build-arg "NODE_IMAGE=${AGENT_NODE_IMAGE:-$base/node:22.12.0-alpine3.21}" \
  --build-arg "APK_MIRROR=$apk_mirror"


cube_sources="${CUBE_SOURCE_REGISTRY:-docker.1ms.run docker.m.daocloud.io dockerproxy.net docker.1panel.live docker.io}"

copy_cube() {
  local reference=$1 # cubejs/cube:v1.8.18-jdk@sha256:… 或 cubejs/cube:v1.8.18-jdk（--cube-version，按标签）
  local name="${reference%@*}" digest="" target source
  [ "$name" = "$reference" ] || digest="${reference#*@}"
  target="$cube_registry/$name"
  if exists "$target${digest:+@$digest}"; then
    echo "== $target${digest:+@$digest} 已在仓库里"
    return
  fi
  for source in $cube_sources; do
    echo "== 复制 $source/$reference → $target"
    if copy "$source/$reference" "$target"; then
      [ -z "$digest" ] || exists "$target@$digest" ||
        fail "$target 复制后摘要变了（不是 ${digest}）：部署会拒绝，换用 skopeo copy --all"
      return
    fi
    echo "   ${source} 复制不了，换下一个" >&2
  done
  fail "${reference} 从各镜像站和官方都复制不了"
}


configured_cube_images() {
  [ -f cube/.env ] || return 0
  sed -nE 's/^(CUBE_IMAGE|CUBE_REFRESH_IMAGE|CUBESTORE_IMAGE)="?[^"]*\/?(cubejs\/[a-z]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64})"?$/\2/p' cube/.env
}


case "$cube" in
  default)
    cube_images="$( {
      grep -oE '\$\{(CUBE|CUBESTORE)_IMAGE:-cubejs/[^}]+\}' docker-compose.prod.yml |
        sed -E 's/^\$\{[A-Z_]+:-//; s/\}$//'
      configured_cube_images
    } | sort -u)"
    ;;
  all)
    cube_images="$(grep -oE '(cube|cubestore)_image: *cubejs/[^ ]+' backend/modules/cube_gateway/versions.yml |
      sed -E 's/^[a-z_]+: *//' | sort -u)"
    ;;
  *) cube_images="" ;;
esac
for version in ${cube_versions:-}; do
  cube_images="$cube_images cubejs/cube:v${version}-jdk cubejs/cubestore:v${version}"
done
[ "$cube" = skip ] && [ -z "${cube_versions:-}" ] && cube_images=""
[ "$cube" = skip ] || [ -n "$cube_images" ] || fail "没找到要复制的 Cube 镜像"
for reference in $cube_images; do
  [[ "$reference" =~ ^cubejs/[a-z]+:[A-Za-z0-9._-]+(@sha256:[0-9a-f]{64})?$ ]] || fail "Cube 镜像写法不对：${reference}"
  copy_cube "$reference"
done


echo "$revision" > REVISION

cat <<EOF

完成：提交 ${tag} 的镜像已推到 ${registry}（同时标为 ${extra_tags[*]}）。
部署机的 IMAGE_REGISTRY（production.env，老部署是 cube/.env）要是：$registry
$( [ "$cube_registry" = "$registry" ] || echo "Cube 镜像在 ${cube_registry}：部署机 production.env 的 CUBE_IMAGE_REGISTRY 要是这个" )
然后部署这个提交：bash scripts/deploy.sh（Jenkins 之类的流水线用 REF=${tag}）。
EOF
