import test from 'node:test';
import assert from 'node:assert/strict';
import {groupObservations, mask, options, parseTranscript, pupils} from '../src/geo/classroom-logic.ts';

const teacher={id:'teacher',name:'周老师',group:'青芽班'};
const child={id:'child1',name:'李禾',alias:'小禾',group:'青芽班'};
const other={id:'child2',name:'张青',alias:'小青',group:'青芽班'};
const same={...child,id:'child3'};
const roster={teachers:[teacher],children:[child,other,same],
  links:[child,other].map(c=>({teacherId:teacher.id,childId:c.id}))};

test('仅使用当前带班名单，保留时间和原话，不将重名或多人片段自动指派',()=>{
  const text='[10:20] 周老师：小禾，扶住了。\n小青：我来试试。\n观察：李禾扶住了壶底。\n老师：小禾、小青，慢慢来。\n我来。';
  const clips=parseTranscript(text,teacher,pupils(roster,teacher.id));
  assert.deepEqual(clips.map(c=>c.childId),[child.id,other.id,child.id,null,null]);
  assert.deepEqual(clips.map(c=>c.speaker),['teacher','child','other','teacher','unknown']);
  assert.ok(clips.every(c=>!c.verified));
  assert.equal(clips.map(c=>c.text).join('\n'),text);
  assert.equal(parseTranscript('老师：小禾。',teacher,[child,same])[0].childId,null);
  const labels=options([child,same]);
  assert.notEqual(labels[0].label,labels[1].label);
  assert.throws(()=>parseTranscript('片'.repeat(1001),teacher,[]));
});

test('教师评价单列，未确认和不归档的原话不生成记录，已有人工稿不被覆盖',()=>{
  const clips=parseTranscript('老师：小禾，你真细心。\n小禾：我再试一次。\n观察：小青收好了杯子。',teacher,roster.children.slice(0,2));
  assert.deepEqual(groupObservations(clips,[]),[]);
  clips.forEach(c=>{c.verified=true;});
  clips[2].skip=true;
  const result=groupObservations(clips,[]);
  assert.equal(result.length,1);assert.equal(result[0].behavior,clips[1].text);
  assert.equal(result[0].feedback,clips[0].text);assert.equal(result[0].checked,false);
  assert.equal(groupObservations(clips.slice(0,1),[])[0].behavior,'');
  result[0].note='人工修改';
  assert.equal(groupObservations(clips,result)[0].note,'人工修改');
});

test('脱敏只处理副本，覆盖姓名、小名、班级和联系信息',()=>{
  const text='青芽班周老师回应了小禾和张青，电话 138-0000-0000，ab@example.org';
  assert.ok(!/青芽班|小禾|张青|周老师|138|example/.test(mask(text,roster)));
  assert.equal(roster.children[0].alias,'小禾');
});
