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
  [customer,'customer',['database','migrate','backend','collector','frontend','admin','gateway'],['compose.trust.yaml']],
  [geo,'geo',['storage','migrate','api'],['compose.edge.yaml','edge.conf.example']],
]) {
  inventory(dir, ['compose.yaml','.env.example','images.tar',...extra]);
  const config = json(dir, 'compose.yaml');
  assert.deepEqual(Object.keys(config.services).sort(), services.sort());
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
