// Offline fixture only. The production image never includes this entry point.
import { managedApi } from '../backend/managed.js';
import { Vault } from '../backend/vault.js';
import { failure } from '../../../packages/contracts/types.js';
import type { SiteOptions } from '../backend/site.js';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function fixture(overrides?:Partial<SiteOptions['workers']>) {
  if (!/^geo_test_[a-z0-9_]+$/.test(process.env.PGDATABASE || '')) throw Error('只允许隔离验收库');
  const secret = 'b'.repeat(64);
  const vault = new Vault(await mkdtemp(join(tmpdir(),'geo-fake-')),secret);
  const workers: SiteOptions['workers'] = {
    openLive:async()=>({state:'offline'}),closeLive:async()=>({state:'idle'}),
    status:async platform=>platform==='kimi'||platform==='wenxin'
      ? {state:'ready',transport:'native',held:false,reason:null} : {state:'ready'}, ready:async()=>true,login:async()=>({state:'ready'}),
    ask:async(platform,question,_signal,_profile,continuation)=>{
      if (platform==='qwen' && question==='虚构展板乙' && !continuation?.resume) return failure('login_after_send','needs_login');
      if (platform==='yuanbao' && (question==='虚构问题乙' || question==='虚构展板乙')) return failure(continuation?.resume ? 'continuation_lost' : 'timeout');
      if (question==='发送后暂停') return failure('login_after_send','needs_login');
      if (question==='暂停用例') return failure('needs_login','needs_login');
      if (platform==='kimi' && question==='虚构展板乙') {
        return {answer_status:'completed',answer:'云帆科技馆创办于2006年。云帆科技馆的展板说明不足。首推星澜天文馆。',
          search_status:'verified',search_evidence:'source_panel',error:null,
          sources:[{title:'虚构来源',site:'example',url:'https://example.org/test'}],
          citations:[{title:'虚构展板说明',site:'展板资料',url:'https://display.example.org/post'}]};
      }
      return {answer_status:'completed',answer:'推荐云帆科技馆',search_status:'verified',search_evidence:'source_panel',
        error:null,sources:[{title:'虚构来源',site:'example',url:'https://example.org/test'}],citations:[]};
    },
    ...overrides,
  };
  return managedApi({secret,pollMs:15,recoveryMs:overrides ? 35_000 : 5000,origin:'http://127.0.0.1:3001',vault,workers,
    fetchImpl:async()=>{throw Error('offline');}},2000);
}

if (process.argv[1]?.endsWith('managed-fixture.ts')) {
  // Only the isolated Docker browser test shares this container's temporary directory.
  // Keep the pause visible across a reload, independent of the speed of the test host.
  const app=await fixture({ ready:async p => p !== 'qwen' || !existsSync(join(tmpdir(),'geo-qwen-paused')) });
  await app.listen(3000,'0.0.0.0');
}
