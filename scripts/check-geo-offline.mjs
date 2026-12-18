// Validate a trusted archive as an ordinary operator. No image loads, listeners, or volumes.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (process.argv.length !== 3) throw Error('用法 node scripts/check-geo-offline.mjs <发布包.tar.gz>');
const archive = resolve(process.argv[2]);
const list = flags => execFileSync('tar', [flags, archive], { encoding:'utf8' }).trimEnd().split('\n');
const files = ['','geo-data.sh','geo-init.sh','geo.sh','MIGRATE.md','.env.example','IMAGES','SHA256SUMS',
  'edge.conf.example','compose.edge.yaml','compose.yaml','images.tar','infra.tar'];
assert.deepEqual(list('-tzf').sort(), files.map(f => 'geo/' + f).sort());
assert(list('-tvzf').every(line => /^[-d]/.test(line)));
const temp = mkdtempSync(join(tmpdir(), 'geo-offline-check-'));
const cwd = join(temp, 'geo');
const call = (cmd,...args) => execFileSync(cmd, args, { cwd, stdio:['ignore','pipe','pipe'] });
function refused(...args) {
  const { status } = spawnSync('bash', args, { cwd, stdio:'ignore' });
  assert.equal(status,1);
}
const read = file => readFileSync(join(cwd,file), 'utf8');
const values = file => Object.fromEntries(read(file).trim().split('\n').map(row => row.split('=')));
const sha = s => createHash('sha256').update(s).digest('hex');
try {
  execFileSync('tar', ['-xzf',archive,'-C',temp]);
  call('bash','geo.sh','check');
  const compose = JSON.parse(read('compose.yaml'));
  assert.deepEqual(Object.keys(compose.services).sort(), ['api','migrate','storage']);
  for (const s of Object.values(compose.services)) {
    assert(!s.build && s.platform === 'linux/amd64' && s.image.startsWith('lianwen/geo-'));
    assert((s.ports ?? []).every(port => port.startsWith('127.0.0.1:')));
  }
  const init = ['geo-init.sh','init','geo.example.org','203.0.113.21','203.0.113.22'];
  refused(...init.slice(0,-1),'0.0.0.0');
  call('bash',...init);
  refused(...init);
  for (const path of ['.env','tls/server.key','private/workbench/.env','private/admin-password'])
    assert((statSync(join(cwd,path)).mode & 0o077) === 0);
  const server = values('.env');
  const client = values('private/workbench/.env');
  assert(server.GEO_CUSTOMER_ID === client.GEO_CUSTOMER_ID);
  const clientKeys = ['POSTGRES_PASSWORD','APP_DB_PASSWORD','EDITOR_DB_PASSWORD','GEO_DB_PASSWORD','GEO_RELAY_KEY','GEO_API_KEY'];
  assert(clientKeys.every(key => !server[key] && /^[a-f0-9]{48,64}$/.test(client[key])));
  assert(client.GEO_RELAY_KEY.length === 64 && new Set(clientKeys.map(key => client[key])).size === clientKeys.length);
  assert(server.GEO_SERVICE_DIGEST === sha(client.GEO_API_KEY));
  assert(server.GEO_ADMIN_DIGEST === sha(read('private/admin-password').trim()));
  const site = JSON.parse(read('site.json'));
  assert.deepEqual(Object.keys(site).sort(), ['ca','platforms','url']);
  assert(site.url === 'wss://geo.example.org:18443/device/v1' && site.platforms.join() === 'yuanbao');
  assert(site.ca === read('private/workbench/geo-public.crt') && site.ca === read('tls/server.crt'));
  assert(read('edge.conf').includes('allow 203.0.113.21/32;') && read('edge.conf').includes('allow 203.0.113.22/32;'));
  const device = sha(randomBytes(32));
  refused('geo-init.sh','device','invalid');
  call('bash','geo-init.sh','device',device);
  call('bash','geo-init.sh','device',device);
  assert(server.GEO_DEVICE_DIGEST !== device && values('.env').GEO_DEVICE_DIGEST === device);
  call('docker','compose','-p','geo-offline-check','--env-file','.env','-f','compose.yaml','-f','compose.edge.yaml','config','--quiet');
  appendFileSync(join(cwd,'.env.example'),'\n# fixture\n');
  refused('geo.sh','check');
  console.log('独立归档、校验、绑定范围、凭证隔离、设备登记、Compose 与损坏拒绝通过。');
} finally {
  rmSync(temp,{recursive:true,force:true});
}
