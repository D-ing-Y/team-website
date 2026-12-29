import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { generate, material } from '../dist/geo/generate.js';
import { composeLesson, modelState } from '../dist/geo/classroom-generation.js';

// 不使用真实凭据、网络或部署配置。检查实际成立的两种请求和各自的服务端规则。
test('活动佐证替换通用提示，课堂独立密钥按用途开关，模型仅返回候选文字',async t=>{
  const classroom={key:'classroom-fixture',observation:'observation-rule',showcase:'showcase-rule'};
  const config={key:'activity-fixture',shared:'base-rule',audioShared:'evidence-rule',guide:'guide-rule',story:'story-rule'};
  const reader=t.mock.method(fs,'readFile',async path=>{
    assert.equal(path,'/run/secrets/activity_writer');
    return JSON.stringify(config);
  });
  syncBuiltinESMExports();
  t.after(()=>{reader.mock.restore();syncBuiltinESMExports();});
  const requests=[];
  const draft=title=>({titles:[title],summary:'活动小结',paragraphs:[title+'内容'],photos:[]});
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'https://api.deepseek.com/chat/completions');
    const {messages}=JSON.parse(options.body);
    const authorization=options.headers.Authorization;
    requests.push({messages,authorization});
    const content=authorization==='Bearer '+classroom.key?'观察候选稿':
      JSON.stringify({category:'review',guide:draft('家长稿'),story:draft('纪实稿')});
    return Response.json({choices:[{finish_reason:'stop',message:{content}}]});
  });
  assert.deepEqual(await modelState(),{observation:false,showcase:false});
  await assert.rejects(composeLesson('observation','测试材料'),e=>e.getStatus()===503);
  await generate('演示园',material({topic:'活动',record:'文字记录'}));
  const result=await generate('演示园',material({topic:'活动',audioEvidence:'教师原话',audioReviewed:true}));
  assert.equal(result.drafts.length,2);
  assert.equal(result.drafts[0].category,'review');
  assert.match(requests[0].messages[0].content,/base-rule/);
  assert.doesNotMatch(requests[0].messages[0].content,/evidence-rule/);
  assert.match(requests[1].messages[0].content,/evidence-rule/);
  assert.doesNotMatch(requests[1].messages[0].content,/base-rule/);
  assert.equal(JSON.parse(requests[1].messages[1].content[0].text).audioEvidence,'教师原话');
  assert.ok(!JSON.stringify(result).includes('evidence-rule'));
  config.classroom=classroom;
  assert.deepEqual(await modelState(),{observation:true,showcase:true});
  for(const kind of ['observation','showcase']){
    assert.equal(await composeLesson(kind,'脱敏文本'),'观察候选稿');
    const call=requests.at(-1);
    assert.equal(call.authorization,'Bearer '+classroom.key);
    assert.ok(call.messages[0].content.startsWith(classroom[kind]));
    assert.deepEqual(JSON.parse(call.messages[1].content),{material:'脱敏文本'});
  }
  assert.equal(requests.length,4);
});
