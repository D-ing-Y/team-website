import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { Runs } from '../backend/runs.js';
import { failure,type Outcome,type Result } from '../../../packages/contracts/types.js';

const good:Outcome={answer_status:'completed',search_status:'verified',answer:'虚构结果',
  search_evidence:'search_completed',sources:[],error:null};
async function until(ok:()=>boolean) {
  for(let i=0;i<500;i++){ if(ok()) return; await sleep(5); }
  assert.fail('timed out');
}
test('并行暂停三平台，接管期间不发送，交还后仅补发未发题并续读原题',async t=>{
  let held=false,ready=false;
  const calls=new Map<string,boolean[]>(), results:Result[]=[];
  const runs=new Runs({timeoutMs:500,recoveryMs:3000,pollMs:6,held:()=>held,ready:async()=>ready,
    ask:async(p,_,_signal,continuation)=>{
      if(!continuation) throw Error('missing continuation');
      const list=calls.get(continuation.key) ?? [];
      calls.set(continuation.key,list);
      list.push(continuation.resume);
      if (list.length===1 && continuation.key.endsWith(':0')) {
        if(p==='qwen') return failure('login_after_send','needs_login');
        if(p==='doubao') return failure('needs_login','needs_login');
        throw Error('lost acknowledgement');
      }
      if(p==='yuanbao' && list.length===2) return failure('worker_busy');
      if(p==='qwen' && list.length===2) return failure('qwen_retry_required','partial');
      return good;
    }});
  t.after(()=>runs.onModuleDestroy());
  const selected=['doubao','yuanbao','qwen'] as const;
  runs.submit(['虚构题','虚构题'],selected,async r=>{results.push(r);},async()=>{held=true;});
  await until(()=>runs.alerts.length===3);
  ready=true;
  const count=[...calls.values()].flat().length;
  await sleep(45);
  assert.equal([...calls.values()].flat().length,count);
  assert.equal(results.length,0);
  held=false;
  await until(()=>results.length===6);
  assert.equal(runs.alerts.length,0);
  assert.equal(calls.size,6);
  for(const [key,attempts] of calls) {
    assert.deepEqual(attempts, key.endsWith(':1') ? [false] : key.includes(':doubao:') ? [false,false] : [false,true,true]);
  }
});
test('一次十分钟等待预算按比例缩短，超时保留其他结果，未完成项不计有效',async t=>{
  let attempts=0;
  const runs=new Runs({timeoutMs:1000,recoveryMs:120,pollMs:8,ready:async()=>false,
    ask:async p=>{if(p==='qwen'){attempts++;return failure('needs_login','needs_login');} return good;}});
  t.after(()=>runs.onModuleDestroy());
  const {run_id}=runs.submit(['甲','乙','丙'],['qwen','doubao']);
  await until(()=>!runs.running);
  assert.equal(attempts,1);
  assert.equal(runs.get(run_id)?.finished,6);
  assert.equal(runs.get(run_id)?.results.filter(r=>r.error==='recovery_timeout').length,3);
  assert.equal(runs.get(run_id)?.results.filter(r=>r.answer_status==='completed').length,3);
  assert.deepEqual(runs.get(run_id)?.paused_platforms,[]);
});
test('来源延迟、原页丢失、数据库重复写入均不再次发送',async t=>{
  const submissions:boolean[]=[];
  const results:Result[]=[];
  const runs=new Runs({timeoutMs:1000,recoveryMs:2000,pollMs:5,ready:async()=>true,
    ask:async(_,q,_signal,c)=>{
      submissions.push(c!.resume);
      if(q==='甲')return c!.resume ? good : {...good, search_status:'unverified'};
      return failure(c!.resume?'continuation_lost':'send_uncertain');
    }});
  t.after(()=>runs.onModuleDestroy());
  let fail=true;
  runs.submit(['甲','乙'],['qwen'],async r=>{
    if(fail && r.question==='乙') {fail=false;throw Error('temporary');}
    results.push(r);
  });
  await until(()=>!fail);
  assert.deepEqual(submissions,[false,true,false,true]);
  assert.equal(results[0].search_status,'verified');
  await sleep(3150);
  assert.equal(results[1].error,'send_uncertain');
  assert.equal(submissions.length,4);
});

test('千问发送后人工验证未通过，持续等待且不重发，不影响豆包和元宝结果',async t=>{
  let held=false, probes=0;
  const calls:boolean[]=[];
  const runs=new Runs({timeoutMs:1000,recoveryMs:420,pollMs:10,
    held:p=>p==='qwen' && held,
    ready:async()=>{probes++;return false;},
    ask:async(p,_,_signal,c)=>{
      if (p!=='qwen') return good;
      calls.push(c!.resume);
      return {...failure('login_after_send','needs_login'),answer:'不完整片段'};
    }});
  t.after(()=>runs.onModuleDestroy());
  const {run_id}=runs.submit(['虚构问题'],['qwen','doubao','yuanbao']);
  await until(()=>runs.alerts.length===1);
  held=true;
  await until(()=>runs.get(run_id)?.finished===2);
  const deadline=runs.alerts[0].deadline;
  const count=probes;
  await sleep(50);
  assert.equal(probes,count);
  assert.equal(runs.alerts[0].stage,'after_send');
  held=false;
  await until(()=>probes>count);
  assert.equal(runs.alerts[0].deadline,deadline);
  await until(()=>!runs.running);
  assert.deepEqual(calls,[false]);
  const final=runs.get(run_id)!;
  assert.equal(final.finished,3);
  assert.equal(final.results.filter(r=>r.search_status==='verified').length,2);
  const qwen=final.results.find(r=>r.platform==='qwen')!;
  assert.equal(qwen.error,'recovery_timeout');
  assert.equal(qwen.answer_status,'partial');
  assert.equal(qwen.search_status,'unverified');
  assert.equal(runs.alerts.length,0);
});
