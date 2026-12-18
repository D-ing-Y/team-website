// Local, offline acceptance of a trusted site-specific release. Never takes a live installation path.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
const [installer,checksum] = process.argv.slice(2);
if(process.platform!=='win32'||!installer||!/^[a-f0-9]{64}$/i.test(checksum))
  throw Error('Usage: node scripts/check-windows-exe.mjs <site-specific.exe> <expected SHA256>');
const exe=resolve(installer);
const digest=data=>createHash('sha256').update(data).digest('hex');
assert.equal(digest(readFileSync(exe)),checksum.toLowerCase());
const run=(file,args,opts={})=>spawnSync(file,args,{timeout:120000,...opts});
assert.equal(run(exe,['--verify-only']).status,0);
const dir=mkdtempSync(join(tmpdir(),'geo-check-'));
try {
  const digests=new Set();
  for(const name of ['A','With space']){
    const root=join(dir,name);
    const read=path=>readFileSync(join(root,path),'utf8');
    const install=()=>run(exe,['--install-only',root]).status;
    assert.equal(install(),0);
    assert(!existsSync(join(root,'.installing')));
    const key=read('data/worker.key');
    const device=JSON.parse(read('data/device.json'));
    for(const value of [key,device.token]){
      assert(/^[a-f0-9]{64}$/.test(value));
      digests.add(digest(value));
    }
    assert(digest(device.token)===read('device-id.txt').trim());
    assert(device.url.startsWith('wss://') && device.platforms.length>0);
    assert(!existsSync(join(root,'GEO-Start.cmd')));
    const check=run(join(root,'LianwenGEO.exe'),['--self-test'],{
      cwd:join(root,'worker'),env:{...process.env,NODE_PATH:'',NODE_OPTIONS:''}
    });
    assert.equal(check.status,0,existsSync(join(root,'data/desktop-check.txt')) ? read('data/desktop-check.txt') : 'No WPF diagnostics');
    assert.match(read('data/desktop-check.txt'),/six views OK/);
    assert.match(read('data/desktop-check.txt'),/settings saved/);
    const saved=JSON.parse(read('data/desktop.json'));
    assert.equal(saved.url,device.url);
    assert.deepEqual(saved.platforms,device.platforms);
    assert(!saved.token);
    for (const item of ['data/events.json','data/desktop-check.txt']) {
      assert(!read(item).includes(device.token) && !read(item).includes(key));
    }
    assert(!existsSync(join(root,'worker/windows/desktop.mjs')));
    const acl=run(join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',`
        $ErrorActionPreference='Stop'
        $dir=Get-Acl -LiteralPath $env:TEST_GEO_ROOT
        if (!$dir.AreAccessRulesProtected) { exit 1 }
        $id=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $allow=@($id,'S-1-5-18','S-1-5-32-544')
        foreach ($name in 'device.json','worker.key') {
          $file=Get-Acl -LiteralPath (Join-Path $env:TEST_GEO_ROOT ('data\\'+$name))
          if ($file.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) |
            Where-Object { $_.IdentityReference.Value -notin $allow }) { exit 1 }
        }
      `],{env:{...process.env,TEST_GEO_ROOT:root}});
    assert.equal(acl.status,0);
    assert.equal(install(),1);
    assert(read('data/worker.key')===key && JSON.parse(read('data/device.json')).token===device.token);
  }
  assert.equal(digests.size,4);
  console.log('Two independent installs, permissions, runtime checks and overwrite protection passed.');
} finally {
  rmSync(dir,{recursive:true,force:true,maxRetries:12,retryDelay:300});
}
