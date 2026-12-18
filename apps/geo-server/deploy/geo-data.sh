#!/usr/bin/env bash
# A database + encrypted vault snapshot, kept separate from the release and its configuration.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
die() { echo "$*" >&2; exit 1; }
project=${GEO_PROJECT:-}
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die '迁移数据必须明确指定 GEO_PROJECT。'
[[ $# == 2 && ( $1 == backup || $1 == restore ) && $2 == /* ]] ||
  die '用法 GEO_PROJECT=项目名 bash geo-data.sh backup|restore /受控目录/备份名'
folder=$2
[[ -f .env && ! -L .env ]] || die '请先单独安全迁移原配置。'
dc=(docker compose -p "$project" --env-file .env -f compose.yaml)
"${dc[@]}" config --quiet
db() { "${dc[@]}" exec -T storage "$@"; }
query() { db psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d detector -c "$1"; }
counts() {
  query 'SELECT (SELECT count(*) FROM customers), (SELECT count(*) FROM service_credentials),
    (SELECT count(*) FROM detection_runs), (SELECT count(*) FROM detection_items),
    (SELECT count(*) FROM usage_records), (SELECT count(*) FROM result_payloads)'
}
vault() {
  "${dc[@]}" run --rm -T --no-deps --pull never --entrypoint tar api -C /home/node/vault "$@"
}
check_vault() {
  tar -tf "$folder/vault.tar" | awk '$0!="./" && !/^\.\/[0-9a-f]+\.deepseek\.enc$/ {exit 1}' ||
    die '密钥卷包含未知文件，请人工检查。'
  tar -tvf "$folder/vault.tar" | awk '!/^[-d]/ {exit 1}' || die '密钥卷包含链接或非普通文件。'
}
volumes=$(docker volume ls --format '{{.Name}}')
if [[ $1 == backup ]]; then
  running=$(docker ps --filter "label=com.docker.compose.project=$project" --format '{{.Label "com.docker.compose.service"}}')
  [[ $running == storage ]] || die '请先停止来源的入口和 API，仅保留 storage。'
  grep -Fqx "${project}_vault" <<< "$volumes" || die '未找到源密钥卷。'
  pending=$(query "SELECT count(*) FROM detection_runs r WHERE status='running' OR
    (status='completed' AND acknowledged_at IS NULL AND EXISTS
    (SELECT 1 FROM result_payloads p WHERE p.customer_id=r.customer_id AND p.request_id=r.request_id))")
  [[ $pending == 0 ]] || die '有在途或待确认任务，请恢复服务，完成同步后重新备份。'
  mkdir -m 700 -- "$folder"
  db pg_dump -Fc --no-owner --no-acl -U postgres -d detector > "$folder/detector.dump"
  vault -cf - . > "$folder/vault.tar"
  check_vault
  counts > "$folder/counts.txt"
  sha256sum < .env > "$folder/config.sha256"
  (cd "$folder" && sha256sum detector.dump vault.tar counts.txt config.sha256 > DATA.SHA256)
  echo '数据库与加密密钥卷已备份。请另行安全保管原 .env。'
else
  sha256sum -c SHA256SUMS
  [[ -d $folder && ! -L $folder ]] || die '找不到备份目录。'
  (cd "$folder" && sha256sum -c DATA.SHA256)
  sha256sum < .env | cmp -s - "$folder/config.sha256" || die '请使用与备份配套的原始 .env，恢复完成再调整入口。'
  check_vault
  existing=$(docker ps -aq --filter "label=com.docker.compose.project=$project")
  [[ -z $existing ]] || die '目标项目已存在，请使用全新项目名。'
  for volume in detector_data vault; do
    if grep -Fqx "${project}_$volume" <<< "$volumes"; then die '拒绝向已有卷写入。'; fi
  done
  bash geo.sh load
  "${dc[@]}" up -d --no-build --pull never --wait --wait-timeout 150 storage
  [[ $(query "SELECT count(*) FROM pg_tables WHERE schemaname='public'") == 0 ]] || die '目标数据库非空。'
  db pg_restore --no-owner --no-acl --single-transaction --exit-on-error -U postgres -d detector < "$folder/detector.dump"
  vault -xf - < "$folder/vault.tar"
  counts | cmp -s - "$folder/counts.txt" || die '六表记录数与源库不一致，保持入口关闭。'
  echo '数据已恢复，六表记录数已核对。请启动本机服务执行 migrate 并验证后再切换入口。'
fi
