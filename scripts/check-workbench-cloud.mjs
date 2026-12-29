// Only resolve Compose with synthetic inputs. No .env, running containers or cloud calls.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { X509Certificate, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../apps/website/', import.meta.url));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  ['PATH','HOME','DOCKER_CONFIG','DOCKER_CONTEXT','DOCKER_HOST'].includes(k)));
const key = () => randomBytes(32).toString('hex');
const id = randomUUID();
const secret = key();
const credentials = { GEO_CUSTOMER_ID:id, GEO_API_KEY:secret };
const endpoint = 'https://43.143.212.11:18443';
const local = 'http://geo-qa-api:3000';

function resolve(values, overlays = [], invalid = false) {
  const files = ['compose.yaml', ...overlays].flatMap(f => ['-f', f]);
  const result = spawnSync('docker', ['compose','--env-file','/dev/null',...files,'config','--format','json'], {
    cwd, encoding:'utf8', env:{ ...env, POSTGRES_PASSWORD:key(), APP_DB_PASSWORD:key(),
      GEO_DB_PASSWORD:key(), GEO_RELAY_KEY:key(), EDITOR_DB_PASSWORD:key(), ...values },
  });
  if (result.error) throw result.error;
  if (invalid) {
    assert.ok(result.status !== 0 && result.stderr.includes('GEO_CUSTOMER_ID') && result.stderr.includes('GEO_API_KEY'));
    assert.ok(!result.stderr.includes(secret));
    return;
  }
  assert.equal(result.status, 0, 'Compose 配置解析失败');
  const {services} = JSON.parse(result.stdout);
  assert.ok(!Object.entries(services).some(([name,s]) => name !== 'collector' && JSON.stringify(s).includes(secret)));
  const scheduled = Object.keys(services).filter(name => services[name].environment?.GEO_DAILY_DETECTION !== undefined);
  assert.deepEqual(scheduled, ['collector']);
  assert.equal(services.collector.environment.GEO_DAILY_DETECTION, values.GEO_DAILY_DETECTION || 'false');
  return services;
}

assert.equal(resolve({GEO_DB_PASSWORD:'',GEO_RELAY_KEY:''}).collector.scale, 0);
assert.equal(resolve({GEO_DAILY_DETECTION:'true'}).collector.scale, 0);
assert.equal(resolve({...credentials, GEO_DAILY_DETECTION:'true'}).collector.scale, 1);
// 单独启用写作或与定时检测同时启用，都只有园方后端可以读取活动与课堂的写作配置。
for (const enabled of [false, true]) {
  const detection = enabled ? {...credentials, GEO_DAILY_DETECTION:'true'} : {};
  const services = resolve({...detection, WRITER_CONFIG:'/tmp/mock-writer.json'}, ['compose.writer.yaml']);
  assert.equal(services.collector.scale, enabled ? 1 : 0);
  assert.deepEqual(Object.keys(services).filter(name =>
    services[name].secrets?.some(item => item.source === 'activity_writer')), ['backend']);
}
resolve({...credentials, GEO_DAILY_DETECTION:''});
resolve({GEO_CUSTOMER_ID:id}, [], true);
resolve({GEO_API_KEY:secret}, [], true);
for (const overlays of [[], ['compose.dev.yaml'], ['compose.dev.yaml','compose.writer.yaml']]) {
  const {collector,backend} = resolve({...credentials, GEO_API_BASE_URL:local, WRITER_CONFIG:'/tmp/mock-writer.json'}, overlays);
  assert.equal(collector.scale, 1);
  assert.equal(collector.environment.GEO_API_BASE_URL, endpoint);
  assert.equal(backend.environment.GEO_CUSTOMER_ID, id);
  assert.equal(collector.environment.GEO_CUSTOMER_ID, id);
  assert.ok(collector.environment.GEO_API_KEY === secret);
  assert.ok(!collector.ports?.length && !collector.networks.geo_private);
  assert.equal(collector.build.target, 'cloud-collector');
  assert.notEqual(backend.build.target, 'cloud-collector');
  assert.ok(!collector.volumes?.length);
}
const pem = readFileSync(new URL('../apps/website/deploy/geo-cloud.crt', import.meta.url),'utf8');
assert.deepEqual(pem.match(/^-----BEGIN .*$/gm), ['-----BEGIN CERTIFICATE-----']);
const ca = new X509Certificate(pem);
assert.ok(ca.checkIP(new URL(endpoint).hostname));
assert.ok(Date.parse(ca.validFrom) <= Date.now() && Date.now() < Date.parse(ca.validTo), '请更新云端公开证书');
const paired = resolve(credentials, ['compose.geo.yaml']).collector;
assert.equal(paired.build.target, 'runtime');
assert.equal(paired.environment.GEO_API_BASE_URL, local);
assert.ok('geo_private' in paired.networks && !paired.volumes?.length && !paired.environment.NODE_EXTRA_CA_CERTS);
console.log('工作台无凭证、缺项、云端默认连接、证书、凭证隔离、定时检测开关、开发与写作叠加、本地配对检查通过');
