// Windows x64 release builder. Run with the signed Node.js 24 distribution.
// Only the listed files from pack-windows.mjs can cross into the installer.
import { files } from './windows-files.mjs';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const [dir, output, site, setup] = process.argv.slice(2);
if (!dir || !output || !/^[a-z]:[\\/][^:]+\.exe$/i.test(output) || process.argv.length > 6)
  throw Error('Usage: node scripts/pack-windows-exe.mjs <package-dir> <absolute-output.exe> [site.json|-] [Setup.cs]');
if (process.platform !== 'win32' || process.arch !== 'x64' || !process.versions.node.startsWith('24.'))
  throw Error('Run on Windows with Node.js 24 x64.');

function checked(path, directory = false) {
  const file = resolve(path);
  for (let entry = file; ; entry = dirname(entry)) {
    const stat = lstatSync(entry);
    if (stat.isSymbolicLink() || (entry === file && !directory ? !stat.isFile() : !stat.isDirectory()))
      throw Error('Invalid or redirected build path: ' + path);
    if (entry === dirname(entry)) return file;
  }
}
const out = resolve(output);
if (existsSync(out)) throw Error('Output already exists. Choose a new name.');
checked(dirname(out), true);
const packageDir = checked(dir, true);
const source = checked(setup || join(import.meta.dirname, '../apps/geo-worker/installer/Setup.cs'));
const desktop = setup ? join(dirname(source),'desktop') : join(dirname(source),'../desktop');
const node = checked(process.execPath);
const npm = checked(join(dirname(node), 'node_modules/npm/bin/npm-cli.js'));
const license = checked(join(dirname(node), 'LICENSE'));
const csc = checked(join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'));
const powershell = checked(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'));
execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
  "$sig = Get-AuthenticodeSignature -LiteralPath $env:GEO_VERIFY_NODE; " +
  "if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '(^|,\\s*)CN=OpenJS Foundation(,|$)') { throw 'Invalid Node.js signature.' }"],
  { env: { ...process.env, GEO_VERIFY_NODE: node }, stdio: 'inherit', timeout: 60_000 });

// Only public settings. Never include the operator's original file or any other fields.
function publicSite(file) {
  try {
    if (lstatSync(checked(file)).size > 16384) throw Error();
    const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (Object.keys(data).some(k => !['url','platforms','ca'].includes(k)) ||
        typeof data.url !== 'string' || !/^wss:\/\/[a-zA-Z0-9.-]+(:[0-9]+)?\/device\/v1$/.test(data.url) ||
        !URL.canParse(data.url) || !Array.isArray(data.platforms) || !data.platforms.length ||
        new Set(data.platforms).size !== data.platforms.length ||
        !data.platforms.every(p => ['qwen','doubao','yuanbao','kimi','wenxin'].includes(p))) throw Error();
    if (data.ca !== undefined && typeof data.ca !== 'string') throw Error();
    if (data.ca) {
      if (!/^-----BEGIN CERTIFICATE-----[A-Za-z0-9+=/\r\n]+-----END CERTIFICATE-----\s*$/.test(data.ca)) throw Error();
      data.ca = new X509Certificate(data.ca).toString();
    }
    return JSON.stringify(data);
  } catch {
    throw Error('Invalid public site. Only WSS url, platforms and an optional public certificate are allowed.');
  }
}

// .NET Framework 4.x may use backslashes by default. Write portable names explicitly.
const zipSource = String.raw`
using System;
using System.IO;
using System.IO.Compression;
using System.Text.RegularExpressions;
class Archive {
    static void Main() {
        string root = Path.GetFullPath("payload") + Path.DirectorySeparatorChar;
        using (var zip = ZipFile.Open("payload.zip", ZipArchiveMode.Create)) {
            foreach (var file in Directory.GetFiles(root, "*", SearchOption.AllDirectories)) {
                string name = file.Substring(root.Length).Replace('\\', '/');
                if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0 ||
                    Regex.IsMatch(name, @"(^|/)(\.env[^/]*|\.npmrc|device\.json|worker\.key|[^/]+\.(key|pfx|p12|pem))$", RegexOptions.IgnoreCase))
                    throw new InvalidDataException("Private or redirected file in payload.");
                zip.CreateEntryFromFile(file, name, CompressionLevel.Optimal);
            }
        }
    }
}`;

const stage = mkdtempSync(join(tmpdir(), 'geo-'));
try {
  const payload = join(stage, 'payload');
  const worker = join(payload, 'worker');
  const build = { cwd: stage, stdio: 'inherit' };
  function copy(from, relative) {
    const target = join(payload, relative);
    mkdirSync(dirname(target), {recursive:true});
    copyFileSync(checked(from), target, constants.COPYFILE_EXCL);
  }
  // The portable package retains the legacy CLI. A desktop installation only exposes the GUI.
  for (const name of files.filter(name => name.startsWith('worker/') && !['worker/windows/start.mjs','worker/windows/desktop.mjs'].includes(name))) copy(join(packageDir, name), name);
  copy(node, 'node-runtime/node.exe');
  copy(license, 'node-runtime/LICENSE');
  if (site && site !== '-') writeFileSync(join(payload, 'site.json'), publicSite(site), {flag:'wx'});
  const pkg = JSON.parse(readFileSync(join(worker, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(worker, 'package-lock.json'), 'utf8'));
  if (pkg.name !== 'geo-windows-worker' || lock.name !== pkg.name) throw Error('Expected the Windows-only package.');
  for (const [key, value] of Object.entries(lock.packages)) {
    if (!key) continue;
    const u = URL.parse(value.resolved);
    if (value.dev || value.link || !value.integrity || u?.origin !== 'https://registry.npmjs.org' ||
        u.username || u.password || u.search || u.hash) throw Error('Invalid release lock.');
  }
  execFileSync(node, [npm, 'ci', '--omit=dev', '--ignore-scripts', '--no-bin-links', '--no-audit', '--no-fund',
    ...(process.env.GEO_NPM_OFFLINE === '1' ? ['--offline'] : [])], {cwd:worker, stdio:'inherit'});
  execFileSync(node, ['--input-type=module', '-e',
    "import './browser/chrome.mjs'; import './connection/link.mjs'; import './dist/packages/shared/quark/server.js'"],
    {cwd:worker, stdio:'inherit'});

  const compiler = ['/nologo', '/codepage:65001', '/platform:x64', '/optimize+'];
  const wpf = join(dirname(csc),'WPF');
  const gui = ['System.Drawing.dll','System.Windows.Forms.dll','System.Web.Extensions.dll','System.Xaml.dll',
    ...['WindowsBase','PresentationCore','PresentationFramework'].map(name=>checked(join(wpf,name+'.dll')))];
  for(const file of ['Client.cs','Controls.cs','History.cs','Main.xaml','Desktop.ico'])
    copyFileSync(checked(join(desktop,file)), join(stage,file), constants.COPYFILE_EXCL);
  execFileSync(csc, [...compiler,'/target:winexe','/reference:' + gui.join(','),'/win32icon:Desktop.ico',
    '/resource:Main.xaml,Main.xaml','/out:payload/LianwenGEO.exe','Client.cs','Controls.cs','History.cs'],build);
  const compression = ['System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll'];
  writeFileSync(join(stage, 'Archive.cs'), zipSource);
  execFileSync(csc, [...compiler, '/reference:' + compression.join(','), 'Archive.cs'], build);
  execFileSync(join(stage, 'Archive.exe'), [], build);

  const refs = [...compression, 'System.Windows.Forms.dll', 'System.Drawing.dll', 'System.Web.Extensions.dll', 'System.Security.dll','Microsoft.CSharp.dll'];
  if (existsSync(join(dirname(csc), 'System.Net.Http.dll'))) refs.push('System.Net.Http.dll');
  copyFileSync(source, join(stage, 'Setup.cs'));
  execFileSync(csc, [...compiler, '/target:winexe', '/win32icon:Desktop.ico', '/reference:' + refs.join(','),
    '/resource:payload.zip,payload.zip', '/out:GEO-Setup.exe', 'Setup.cs'], build);
  const exe = join(stage, 'GEO-Setup.exe');
  execFileSync(exe, ['--verify-only'], {...build, timeout:120_000});
  copyFileSync(exe, out, constants.COPYFILE_EXCL);
  console.log('SHA256', createHash('sha256').update(readFileSync(out)).digest('hex'), out);
} finally {
  rmSync(stage, {recursive:true, force:true, maxRetries:5, retryDelay:300});
}
