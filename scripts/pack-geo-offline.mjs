// Recreate the public templates. The only payload copied from the previous release
// is the pair of built application images, never the operator's directory.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [src, out] = process.argv.slice(2);
if (process.argv.length !== 4 || !src || !out.endsWith('.tar.gz'))
  throw Error('用法 node scripts/pack-geo-offline.mjs <GEO 镜像发布目录> <新文件.tar.gz>');
const output = resolve(out);
const root = fileURLToPath(new URL('../', import.meta.url));
const deploy = join(root, 'apps/geo-server/deploy');
const infra = ['lianwen/geo-storage:postgres17-pilot', 'lianwen/geo-edge:nginx-1.30-pilot'];
const regular = file => {
  if (!lstatSync(file).isFile()) throw Error('拒绝打包非普通文件 ' + file);
  return file;
};

function inventory(file, expected) {
  const read = name => JSON.parse(execFileSync('tar', ['-xOf', file, name], { encoding: 'utf8' }));
  const entries = read('manifest.json');
  const index = execFileSync('tar', ['-tf', file], { encoding: 'utf8' }).split('\n').includes('index.json')
    ? read('index.json').manifests : [];
  if (entries.length !== expected.length || index.some(entry => {
    const ref = entry.annotations?.['io.containerd.image.name'];
    return ref && !expected.some(tag => ref === tag || ref === 'docker.io/' + tag);
  })) throw Error('镜像归档含未授权标签');
  return expected.map(name => {
    const image = entries.find(i => i.RepoTags?.length === 1 && i.RepoTags[0] === name);
    const hash = /^(?:blobs\/sha256\/([a-f0-9]{64})|([a-f0-9]{64})\.json)$/.exec(image?.Config);
    if (!hash) throw Error('归档缺少镜像 ' + name);
    const config = read(image.Config);
    if (config.os !== 'linux' || config.architecture !== 'amd64') throw Error('请使用 linux/amd64 镜像 ' + name);
    const env = config.config?.Env ?? [];
    if ((name === infra[0] && !env.includes('PG_MAJOR=17')) ||
        (name === infra[1] && !env.some(e => /^NGINX_VERSION=1\.30\./.test(e))))
      throw Error('基础镜像版本不符合要求 ' + name);
    // Docker's classic store identifies an image by config; containerd can use the OCI index.
    const descriptor = index.find(e => [name, 'docker.io/' + name].includes(e.annotations?.['io.containerd.image.name']));
    const ids = ['sha256:' + (hash[1] || hash[2])];
    if (descriptor?.digest) {
      if (!/^sha256:[0-9a-f]{64}$/.test(descriptor.digest)) throw Error('镜像摘要无效');
      ids.push(descriptor.digest);
    }
    return name + ' ' + ids.join(' ');
  });
}

const source = JSON.parse(readFileSync(regular(join(src, 'compose.yaml')), 'utf8'));
const tag = /^lianwen\/geo-api:([a-z0-9][a-z0-9_.-]{0,80})$/.exec(source.services?.api?.image)?.[1];
if (!tag || source.services?.migrate?.image !== 'lianwen/geo-migrate:' + tag)
  throw Error('需要同版本的 GEO api 与 migrate 镜像');
if (existsSync(output)) throw Error('拒绝覆盖已有发布文件');
mkdirSync(dirname(output), { recursive: true });
const temp = mkdtempSync(join(dirname(output), '.geo-offline-'));
const dir = join(temp, 'geo');
try {
  execFileSync(process.execPath, [join(root,'scripts/pack-services.mjs'), 'geo', dir, tag, '--manifest-only']);
  const compose = join(dir, 'compose.yaml');
  const config = JSON.parse(readFileSync(compose, 'utf8'));
  config.services.storage.image = infra[0];
  for (const service of Object.values(config.services)) service.platform = 'linux/amd64';
  writeFileSync(compose, JSON.stringify(config, null, 2) + '\n');
  const overlay = join(dir, 'compose.edge.yaml');
  const template = readFileSync(overlay, 'utf8');
  if (!/^    image: .+$/m.test(template)) throw Error('缺少入口镜像');
  writeFileSync(overlay, template.replace(/^    image: .+$/m, '    platform: linux/amd64\n    image: ' + infra[1]));
  for (const file of ['geo-init.sh', 'geo.sh', 'geo-data.sh', 'MIGRATE.md'])
    copyFileSync(regular(join(deploy, file)), join(dir, file));

  const apps = join(dir, 'images.tar');
  const dependencies = join(dir, 'infra.tar');
  copyFileSync(regular(join(src, 'images.tar')), apps);
  const rows = inventory(apps, [config.services.api.image, config.services.migrate.image]);
  execFileSync('docker', ['image','save','--output', dependencies, ...infra], {stdio:'inherit'});
  rows.push(...inventory(dependencies, infra));
  writeFileSync(join(dir, 'IMAGES'), rows.join('\n') + '\n');

  const sums = [];
  for (const name of readdirSync(dir).sort()) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(join(dir, name))) hash.update(chunk);
    sums.push(hash.digest('hex') + '  ' + name);
  }
  writeFileSync(join(dir, 'SHA256SUMS'), sums.join('\n') + '\n');
  const archive = join(temp, 'release.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', temp, 'geo'], {env:{...process.env,COPYFILE_DISABLE:'1'}});
  linkSync(archive, output);
  console.log('GEO linux/amd64 离线包已生成', output);
} finally {
  rmSync(temp, { recursive: true, force:true });
}
