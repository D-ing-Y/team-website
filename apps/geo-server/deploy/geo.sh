#!/usr/bin/env bash
# Linux operator CLI. No firewall changes, repository, registry, or implicit sudo.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
die() { echo "$*" >&2; exit 1; }
project=${GEO_PROJECT:-lianwen-geo}
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die '请指定有效的 GEO_PROJECT。'
action=${1:-check}
edge=${2:-}
[[ $# -le 2 && ( -z $edge || $edge == --edge ) ]] || die '用法 bash geo.sh check|load|up|status|stop [--edge]'
case "$action" in
  check|load|up|status|stop) ;;
  *) die '用法 bash geo.sh check|load|up|status|stop [--edge]' ;;
esac

# A failed release verification must not prevent emergency shutdown.
if [[ $action != stop && $action != status ]]; then
  sha256sum -c SHA256SUMS
  [[ $action != check ]] || exit 0
fi

# Do not replace an existing tag on a shared Docker host.
check_images() {
  local image expected actual
  missing=0
  while read -r image expected; do
    if actual=$(docker image inspect --format '{{.Id}}' "$image" 2>/dev/null); then
      [[ " $expected " == *" $actual "* ]] || die "发现同名不同内容的镜像，停止加载 $image"
    else
      missing=1
    fi
  done < IMAGES
}
if [[ $action == load || $action == up ]]; then
  docker info --format '{{.OSType}}' | grep -qx linux || die '需要本机 Linux Docker Engine。'
  check_images
  if [[ $action == load ]]; then
    if [[ $missing == 1 ]]; then
      docker load --input images.tar
      docker load --input infra.tar
      check_images
    fi
    [[ $missing == 0 ]] || die '加载后仍缺少镜像。'
    echo '四个离线镜像已就绪。'
    exit 0
  fi
  [[ $missing == 0 ]] || die '请先运行 bash geo.sh load。'
fi

private_file() {
  local mode
  [[ -f $1 && ! -L $1 ]] || die "缺少受保护的文件 $1"
  mode=$(stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1")
  [[ $mode == 600 || $mode == 400 ]] || die "请限制 $1 仅文件所有者可读。"
}
private_file .env
dc=(docker compose -p "$project" --env-file .env -f compose.yaml)
if [[ $edge == --edge ]]; then
  dc+=(-f compose.edge.yaml)
elif [[ $action == up || $action == stop ]]; then
  running=$(docker ps --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.service=edge -q)
  [[ -z $running ]] || die '已有入口运行，请明确指定 --edge。'
fi
case "$action" in
  up)
    "${dc[@]}" config --quiet
    if [[ $edge == --edge ]]; then
      private_file tls/server.key
      [[ -s edge.conf && -s tls/server.crt ]] || die '请先准备证书和入口白名单。'
      if grep -Eq 'allow[[:space:]]+(all|0\.0\.0\.0/0|::/0|192\.0\.2\.(10|20)/32);' edge.conf ||
         [[ $(grep -Ec '^[[:space:]]*deny[[:space:]]+all;' edge.conf) -lt 2 ]]; then
        die '请配置实际的来源白名单，保留两处默认拒绝。'
      fi
      "${dc[@]}" run --rm --no-deps --pull never -T --entrypoint nginx edge -t -c /etc/nginx/edge.conf
    fi
    "${dc[@]}" up --no-build --pull never -d --wait --wait-timeout 180
    "${dc[@]}" ps -a
    ;;
  status) "${dc[@]}" ps -a ;;
  stop) "${dc[@]}" stop ;;
esac
