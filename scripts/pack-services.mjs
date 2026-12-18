// Build one deployable unit from source. Never copy a checkout or local .env.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [side, dir, tag, flag] = process.argv.slice(2);
if (!['customer', 'geo'].includes(side) || !dir || !tag || !/^[a-z0-9][a-z0-9_.-]{0,80}$/.test(tag) ||
    (flag && flag !== '--manifest-only') || process.argv.length > 6)
  throw Error('用法 node scripts/pack-services.mjs customer|geo <新目录> <版本> [--manifest-only]');
const customer = side === 'customer';
const root = fileURLToPath(new URL(customer ? '../apps/website/' : '../apps/geo-server/', import.meta.url));
const output = resolve(dir);
const docker = (args, capture = false) => execFileSync('docker', args, {
  cwd: root, stdio: capture ? ['ignore','pipe','inherit'] : 'inherit', encoding:'utf8',
});
const source = JSON.parse(docker(['compose', '--env-file', '/dev/null', '-f', 'compose.yaml',
  '-f', customer ? 'compose.geo.yaml' : 'compose.integration.yaml', 'config', '--no-interpolate',
  '--no-normalize', '--no-path-resolution', '--format', 'json'], true));
const names = customer ? ['database','migrate','backend','collector','frontend','admin','gateway'] : ['storage','migrate','api'];
const volumes = customer ? {postgres_data:{}} : {detector_data:{},vault:{}};
const services = Object.fromEntries(names.map(n => [n,source.services[n]]));
const config = {services, volumes};
const builds = new Map();
for (const [name, service] of Object.entries(services)) {
  if (service.volumes?.some(v => v.type !== 'volume' || !Object.hasOwn(volumes,v.source)))
    throw Error('不允许发布源码或外部目录挂载');
  if (service.build) {
    const image = 'lianwen/' + side + '-' + (name === 'collector' ? 'backend' : name) + ':' + tag;
    builds.set(image, service.build);
    service.image = image;
    delete service.build;
  }
}
if (customer) {
  delete services.collector.networks;
  services.database.environment.POSTGRES_PASSWORD = '${POSTGRES_PASSWORD:?请按 .env.example 设置数据库管理员密码}';
  const env = services.collector.environment;
  env.PGPASSWORD = '${GEO_DB_PASSWORD:?请按 .env.example 设置工作台写入密码}';
  env.GEO_API_BASE_URL = '${GEO_API_BASE_URL:?请配置独立检测服务地址}';
  env.GEO_CUSTOMER_ID = services.backend.environment.GEO_CUSTOMER_ID = '${GEO_CUSTOMER_ID:?请配置园所编号}';
} else {
  const api = services.api;
  api.networks = {default:{},storage:{}};
  config.networks = {default:{},storage:{internal:true}};
  for (const name of ['WORKER_TOKEN','QWEN_WORKER_URL','DOUBAO_WORKER_URL','YUANBAO_WORKER_URL'])
    delete api.environment[name];
  Object.assign(api.environment,{
    QWEN_TRANSPORT:'quark', DOUBAO_TRANSPORT:'native', YUANBAO_TRANSPORT:'native',
    GEO_DEVICE_DIGEST:'${GEO_DEVICE_DIGEST:?请配置采集设备凭证摘要}',
  });
}
const serialized = JSON.stringify(config,null,2) + '\n';
if (customer && /geo-qa|geo-server|geo-worker|geo_private|GEO_DEVICE|WORKER_TOKEN|GEO_ADMIN|VAULT_SECRET|playwright/i.test(serialized))
  throw Error('客户清单含有内部服务配置');
mkdirSync(dirname(output), { recursive: true });
mkdirSync(output);
if (customer) copyFileSync(join(root,'deploy/compose.trust.yaml'),join(output,'compose.trust.yaml'));
else for (const file of ['compose.edge.yaml','edge.conf.example'])
  copyFileSync(join(root,'deploy',file),join(output,file));
writeFileSync(join(output,'compose.yaml'),serialized, {flag:'wx'});
const keys = [...new Set([...serialized.matchAll(/\$\{([A-Z_0-9]+)/g)].map(m=>m[1]))].sort();
if (!customer) keys.push('GEO_EDGE_UID','GEO_EDGE_GID');
writeFileSync(join(output,'.env.example'),keys.map(k=>k+'='+(k==='GEO_ADMIN_PORT'?'13001':'')).join('\n')+'\n',{flag:'wx'});
if (!flag) {
  for (const [image,build] of builds) {
    const args = ['build', '--tag', image];
    if (build.target) args.push('--target',build.target);
    if (build.dockerfile) args.push('--file',resolve(root,build.context,build.dockerfile));
    docker([...args,build.context]);
  }
  docker(['image','save','--output',join(output,'images.tar'), ...builds.keys()]);
}
console.log(side, names.join(', '), flag ? '只生成清单，未构建镜像' : '已导出应用镜像，PostgreSQL 17 由部署环境提供');
