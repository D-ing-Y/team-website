// Run from a development machine. Only the whitelisted release goes to Windows.
import { commands, files, modules, scripts } from './windows-files.mjs';
import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.length !== 3 || !process.argv[2].trim()) throw Error('用法: node scripts/pack-windows.mjs <新目录>');
const output = resolve(process.argv[2]);
if (existsSync(output)) throw Error('输出目录已存在，请指定新目录。');
const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const app = 'apps/geo-worker';
const runtime = ['@nestjs/common', '@nestjs/core', '@nestjs/platform-express', 'playwright', 'reflect-metadata', 'rxjs', 'ws', 'zod'];

function copy(from, to) {
  if (realpathSync(from) !== from || !lstatSync(from).isFile()) throw Error('拒绝打包非普通文件 ' + from);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to, constants.COPYFILE_EXCL);
}

const work = realpathSync(mkdtempSync(join(tmpdir(), 'geo-windows-')));
try {
  const worker = join(work, 'worker');
  for (const file of ['package.json','package-lock.json','tsconfig.base.json', app + '/Dockerfile',
    app + '/package.json', app + '/tsconfig.json', app + '/tsconfig.build.json',
    app + '/platforms/adapter.ts', ...modules.map(name => name + '.ts')]) {
    copy(join(root, file), join(work, file));
  }
  for (const cmd of commands) copy(join(root, app, 'installer', cmd), join(work, cmd));
  for (const file of scripts) copy(join(root, app, file), join(worker, file));

  const pkg = JSON.parse(readFileSync(join(work, app, 'package.json'), 'utf8'));
  const dependencies = Object.fromEntries(runtime.map(name => {
    if (!pkg.dependencies[name]) throw Error('缺少采集端依赖 ' + name);
    return [name, pkg.dependencies[name]];
  }));
  writeFileSync(join(worker, 'package.json'), JSON.stringify({
    name: 'geo-windows-worker', version: pkg.version, private: true, type: 'module', engines: pkg.engines, dependencies,
  }, null, 2) + '\n');

  // The existing Node 24 dependencies stage seeds the npm cache from the committed lock.
  // Rebuild from the allowlist, then let npm trim and check a separate production lock offline.
  const image = process.env.GEO_WINDOWS_BUILD_IMAGE || execFileSync('docker',
    ['build', '--quiet', '--target', 'dependencies', '--file', join(work, app, 'Dockerfile'), work], { encoding: 'utf8' }).trim();
  if (image.startsWith('-')) throw Error('无效的构建镜像。');
  execFileSync('docker', ['run', '--rm', '--network', 'none', '--pull=never', '--user', '0:0',
    '-v', work + ':/stage', image, 'sh', '-ec', `
      node -e "if (process.versions.node.split('.')[0] !== '24') process.exit(1)"
      cp -R /stage /tmp/compile
      cd /tmp/compile
      export npm_config_offline=true npm_config_audit=false npm_config_fund=false
      npm ci --workspace=apps/geo-worker --ignore-scripts --include=dev
      npm run build --workspace=apps/geo-worker
      cd apps/geo-worker
      cp --parents ${modules.map(name => 'dist/' + name + '.js').join(' ')} /tmp/compile/worker/
      cd /tmp/compile
      node -e "
        const lock = require('./package-lock.json'), pkg = require('./worker/package.json');
        for (const [path, item] of Object.entries(lock.packages)) {
          if (!path.startsWith('node_modules/') || item.link) delete lock.packages[path];
        }
        lock.name = pkg.name;
        lock.version = pkg.version;
        lock.packages[''] = pkg;
        require('node:fs').writeFileSync('worker/package-lock.json',JSON.stringify(lock));
      "
      mv worker /tmp/worker
      cd /tmp/worker
      npm install --package-lock-only --ignore-scripts
      npm ci --omit=dev --ignore-scripts
      node --input-type=module -e "import './browser/chrome.mjs'; import './connection/link.mjs'; import './dist/packages/shared/quark/server.js'; import './dist/packages/shared/quark/bridge.js'"
      for entry in windows/*.mjs browser/*.mjs connection/*.mjs quark/*.mjs quark/*.js; do node --check "$entry"; done
      cp -R dist package-lock.json /stage/worker/
      chown --reference=/stage -R /stage/worker/dist /stage/worker/package-lock.json
    `], { stdio: 'inherit' });

  const locked = JSON.parse(readFileSync(join(work, 'package-lock.json'), 'utf8')).packages;
  const shipped = JSON.parse(readFileSync(join(worker, 'package-lock.json'), 'utf8')).packages;
  for (const [name, entry] of Object.entries(shipped)) {
    if (!name) continue;
    if (entry.dev || !entry.integrity || entry.integrity !== locked[name]?.integrity ||
        entry.version !== locked[name].version) throw Error('采集端依赖与锁文件不一致 ' + name);
  }
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(output);
  for (const file of files) copy(join(work, file), join(output, file));
  console.log('Windows 采集包已生成', output);
} finally {
  rmSync(work, { recursive: true, force: true });
}
