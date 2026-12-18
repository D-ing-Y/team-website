import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import SwaggerParser from '@apidevtools/swagger-parser';
import { detectionRequest } from '../backend/site-contract.js';
import { managedOpenapi } from '../backend/managed-contract.js';
import { isValid } from '../backend/ledger.js';
import { platforms, runSchema, type Result } from '../../../packages/contracts/types.js';

test('管理版契约与静态文件一致，拒绝切换客户和跨权限调用', async () => {
  const doc=JSON.parse(await readFile('openapi.v2.json','utf8'));
  await SwaggerParser.validate('openapi.v2.json');
  assert.deepEqual(doc.security,[{service:[]}]);
  assert.deepEqual(doc.paths['/ops/config'].get.security,[{adminSession:[]}]);
  assert.deepEqual(doc,managedOpenapi);
  const dto={requestId:randomUUID(),questions:['重复','重复'],platforms:['qwen','yuanbao']};
  assert.deepEqual(detectionRequest.parse(dto),dto);
  for(const invalid of [{customerId:randomUUID()},{platforms:['qwen','qwen']},{questions:[' ']},
    {questions:['a'.repeat(4001)]},{questions:['\0']},{questions:Array(11).fill('题')}]){
    assert.equal(detectionRequest.safeParse({...dto,...invalid}).success,false);
  }
});
test('有效用量只接受完整、可入库的非空联网回答',()=>{
  const item: Result={answer:'答案',question:'问题',platform:'qwen',question_index:0,
    channel:'consumer_web',search_evidence:'source_panel',answer_status:'completed',
    search_status:'verified',error:null,sources:[]};
  assert.ok(isValid(item));
  assert.ok(isValid({...item,answer:'🌿'}));
  for(const answer of [' ','\t\n','\u0000','\ud800']) assert.ok(!isValid({...item,answer}));
  for(const answer_status of ['needs_login','failed','partial'] as const) assert.ok(!isValid({...item,answer_status}));
  for(const search_status of ['failed','unverified'] as const) assert.ok(!isValid({...item,search_status}));
});

test('六平台接受十道同文问题，拒绝重复平台、未知平台和第 61 项',()=>{
  const input={requestId:randomUUID(),questions:Array(10).fill('虚构题'),platforms:[...platforms]};
  assert.equal(input.platforms.length,6);
  assert.deepEqual(detectionRequest.parse(input),input);
  for(const selected of [['kimi','kimi'],['wenxin','unknown'],[...platforms,'doubao']])
    assert.ok(!detectionRequest.safeParse({...input,platforms:selected}).success);
  const snapshot={run_id:input.requestId,status:'running',total:60,finished:58,paused_platforms:['kimi','wenxin'],results:[]};
  assert.deepEqual(runSchema.parse(snapshot),snapshot);
  assert.ok(!runSchema.safeParse({...snapshot,total:61}).success);
});
