import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { assertAnonymous, checkLesson } from '../dist/geo/classroom.js';
import { material, writingRules } from '../dist/geo/generate.js';

const teacherId=randomUUID(), childId=randomUUID();
const allowed=new Set([childId]);
const clip={speaker:'teacher',text:'请慢一点。',childId,skip:false,verified:true};
const observation={childId,behavior:'幼儿扶着水壶。',feedback:'提醒慢一点。',note:'孩子调整了手的位置。',checked:true};
const record={topic:'倒水',date:'2026-03-12',teacherId,clips:[clip],observations:[observation],display:{title:'',text:''}};

test('课堂草稿可以暂缺归属，归档必须确认说话人、幼儿与对应观察',()=>{
  const check=(input,archive=true)=>checkLesson({...record,...input},allowed,archive);
  const pending={clips:[{...clip,childId:null,speaker:'unknown',verified:false}],observations:[]};
  assert.equal(check(pending,false).clips[0].childId,null);
  assert.throws(()=>check(pending));
  for(const edit of [{verified:false},{childId:null},{speaker:'unknown'},{skip:true,childId:null}]){
    assert.throws(()=>check({clips:[{...clip,...edit}]}));
  }
  for(const edit of [{checked:false},{behavior:''},{note:''}]){
    assert.throws(()=>check({observations:[{...observation,...edit}]}));
  }
  assert.throws(()=>check({observations:[observation,observation]}));
  assert.throws(()=>check({date:'2026-02-29'}));
  assert.throws(()=>check({clips:[{...clip,childId:randomUUID()}]},false));
  assert.throws(()=>check({observations:[]}));
  assert.deepEqual(check({clips:[{...clip,untrusted:'额外字段'}]}),record);
});

test('对外文字拦截登记姓名、变体、电话和邮箱',()=>{
  for(const text of ['小禾','小 禾','小\u200b禾','１３８００００００００','138-0000-0000','ab@example.org','家庭住址']){
    assert.throws(()=>assertAnonymous(text,['小禾']));
  }
  assert.doesNotThrow(()=>assertAnonymous('孩子试着用另一只手扶住壶底。',['小禾']));
});

test('活动双稿只有在非空转录已确认后才切换规则，原材料保持原格式',()=>{
  const data={topic:'倒水',record:'活动记录'};
  const original=material(data);
  assert.deepEqual(original,{...data,plan:'',notes:'',ids:[]});
  assert.deepEqual(material({...data,audioReviewed:true,audioEvidence:'  '}),original);
  for(const audioReviewed of [false,1,'true',undefined]){
    assert.throws(()=>material({...data,audioEvidence:'现场原话',audioReviewed}));
  }
  const source=material({...data,audioEvidence:' 现场原话 ',audioReviewed:true});
  assert.equal(source.audioEvidence,'现场原话');
  assert.equal(source.record,'活动记录');
  assert.ok(!('audioReviewed' in source));
  const rules={key:'test',shared:'A',guide:'B',story:'C',audioShared:'D-AUDIO'};
  assert.deepEqual(writingRules(rules,original),['A','B','C']);
  assert.ok(writingRules(rules,source)[0].includes('D-AUDIO'));
  assert.deepEqual(writingRules(rules,source).slice(1),['B','C']);
  assert.notEqual(writingRules({...rules,audioShared:undefined},source)[0],'A');
});
