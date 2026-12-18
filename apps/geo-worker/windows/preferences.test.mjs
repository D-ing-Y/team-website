import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync,writeFileSync,readFileSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { preferences,siteSchema } from './preferences.mjs';

test('站点切换不复用设备令牌，返回原站点恢复登记，不覆盖旧配置',t=>{
  const root=mkdtempSync(join(tmpdir(),'wpf-'));
  const prev=process.env.GEO_WINDOWS_ROOT;
  process.env.GEO_WINDOWS_ROOT=root;
  t.after(()=>{if(prev)process.env.GEO_WINDOWS_ROOT=prev;else delete process.env.GEO_WINDOWS_ROOT;rmSync(root,{force:true,recursive:true});});
  const base=join(root,'data');mkdirSync(base);
  const orig={url:'wss://example.com:18443/device/v1',platforms:['yuanbao'],token:'a'.repeat(64)};
  writeFileSync(join(base,'device.json'),JSON.stringify(orig));
  writeFileSync(join(base,'worker.key'),'b'.repeat(64));
  const cfg=preferences(base);
  const changes={name:'测试设备',auto:false,tray:true,platforms:['doubao','wenxin'],interval:20,url:orig.url};
  cfg.save(changes);
  assert.equal(cfg.active().token,orig.token);
  assert(!JSON.stringify(cfg.summary()).includes(orig.token));
  const target={...changes,url:'wss://other.example.com/device/v1'};
  cfg.save(target);
  assert.notEqual(cfg.active().token,orig.token);
  assert.deepEqual(preferences(base).summary(),cfg.summary());
  for(const url of ['ws://127.0.0.1:9/device/v1','wss://example.com/device/v1?debug','wss://user@host/device/v1'])
    assert.throws(()=>cfg.save({...changes,url}));
  assert.throws(()=>cfg.save({...changes,platforms:[]}));
  assert.throws(()=>siteSchema.parse(orig));
  cfg.save(changes);
  assert.equal(cfg.active().token,orig.token);
  assert.deepEqual(JSON.parse(readFileSync(join(base,'device.json'))),orig);
});
