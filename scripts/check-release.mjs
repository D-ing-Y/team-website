// Check the three freshly built directories before adding any local configuration.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, sep } from 'node:path';
import { files } from './windows-files.mjs';

const [customer, geo, worker] = process.argv.slice(2);
if (!customer || !geo || !worker || process.argv.length !== 5)
  throw Error('用法 node scripts/check-release.mjs <customer> <geo> <windows>');

function inventory(dir, expected) {
  const actual = [];
  for (const entry of readdirSync(dir, {recursive:true})) {
    const stat = lstatSync(join(dir, entry));
    if (stat.isDirectory()) continue;
    assert(stat.isFile() && stat.size > 0, '非普通文件或空文件 ' + entry);
    actual.push(entry.split(sep).join('/'));
  }
  assert.deepEqual(actual.sort(), [...expected].sort(), dir);
}
function json(dir, filename) {
  return JSON.parse(readFileSync(join(dir, filename), 'utf8'));
}
for (const [dir,side,services,extra] of [
  [customer,'customer',['database','migrate','backend','collector','frontend','admin','gateway'],[
    'compose.trust.yaml','compose.https.yaml','compose.writer.yaml','deploy/ip.conf.template',
    'deploy/check-site-content.mjs','deploy/yqt-preview-renew.service','deploy/yqt-preview-renew.timer',
  ]],
  [geo,'geo',['storage','migrate','api'],['compose.edge.yaml','edge.conf.example']],
]) {
  inventory(dir, ['compose.yaml','.env.example','images.tar',...extra]);
  const config = json(dir, 'compose.yaml');
  assert.deepEqual(Object.keys(config.services).sort(), services.sort());
  const receivers = Object.entries(config.services).filter(([, service]) =>
    service.environment?.ADMIN_LOGIN_VERIFIER !== undefined);
  assert.deepEqual(receivers.map(([name]) => name), [side === 'customer' ? 'backend' : 'api']);
  assert.equal(receivers[0][1].environment.ADMIN_LOGIN_VERIFIER, '${ADMIN_LOGIN_VERIFIER:-}');
  assert.match(readFileSync(join(dir, '.env.example'), 'utf8'), /^ADMIN_LOGIN_VERIFIER=$/m);
  if (side === 'customer') {
    assert.deepEqual(Object.keys(config.volumes).sort(), ['postgres_data','site_accounts','site_images']);
    const mounted = Object.entries(config.services).flatMap(([service, s]) =>
      (s.volumes ?? []).map(v => [service,v.source,v.target]));
    assert.deepEqual(mounted.sort(), [
      ['backend','site_accounts','/app/accounts'], ['backend','site_images','/app/media'],
      ['database','postgres_data','/var/lib/postgresql/data'],
    ]);
    for (const [key, allowed] of Object.entries({
      EDITOR_DB_PASSWORD:['backend','migrate'], GEO_DB_PASSWORD:['collector','migrate'],
      GEO_RELAY_KEY:['backend','collector'], GEO_API_KEY:['collector'],
    })) {
      const recipients = [];
      for (const [name, service] of Object.entries(config.services)) {
        for (const value of Object.values(service.environment ?? {})) {
          if (!String(value).includes('${'+key)) continue;
          assert(value.startsWith('${'+key+':?'), key + ' 缺少必填限制');
          recipients.push(name);
        }
      }
      assert.deepEqual(recipients.sort(), allowed, key);
    }
  }
  for (const [name, service] of Object.entries(config.services)) {
    assert(!service.build && !service.env_file && !service.volumes?.some(v => v.type !== 'volume'));
    if (['database','storage'].includes(name)) assert.equal(service.image, 'postgres:17-bookworm');
    else assert(service.image.startsWith('lianwen/' + side + '-' + (name === 'collector' ? 'backend' : name) + ':'));
  }
}
inventory(worker, files);
const lock = json(worker, 'worker/package-lock.json');
assert.equal(lock.name, 'geo-windows-worker');
assert(!Object.keys(lock.packages).some(key => /(^|\/)(pg|@novnc|geo-server|typescript)(\/|$)/.test(key)));
assert(Object.values(lock.packages).every(p => !p.link && !p.dev));
console.log('客户与检测站服务清单、镜像名称、挂载方式、Windows 文件清单和依赖边界通过');
