import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { ChangeLesson, Clip, Display, Lesson, LessonRecord, Lessons, Observation, Roster, RosterEdit } from '../../../shared/classroom.js';
import { field, uuid } from '../content.js';

function invalid(message:string):never { throw new BadRequestException(message); }
export function checkId(id:string) {
  if (typeof id!=='string' || !uuid.test(id)) invalid('记录编号无效。');
  return id;
}
const conflict=()=>new ConflictException('这堂课已在其他窗口更改，请先保留文字，再从课堂记录中重新打开。');

export async function roster(db:PoolClient):Promise<Omit<Roster,'models'>> {
  const teachers=await db.query('SELECT id,name,class_label AS "group" FROM education.teacher ORDER BY class_label,name,id');
  const children=await db.query('SELECT id,name,class_label AS "group",alias FROM education.child ORDER BY class_label,name,id');
  const links=await db.query('SELECT teacher_id AS "teacherId",child_id AS "childId" FROM education.teaching WHERE active');
  return {teachers:teachers.rows,children:children.rows,links:links.rows};
}
async function link(db:PoolClient,teacher:string,child:string,active:boolean) {
  if(typeof active!=='boolean')invalid('请选择带班状态。');
  const written=await db.query(`INSERT INTO education.teaching(teacher_id,child_id,active)
    SELECT t.id,c.id,$3 FROM education.teacher t CROSS JOIN education.child c WHERE t.id=$1 AND c.id=$2
    ON CONFLICT(teacher_id,child_id) DO UPDATE SET active=EXCLUDED.active`,[checkId(teacher),checkId(child),active]);
  if(!written.rowCount)invalid('未找到教师或幼儿。');
}
export async function editRoster(db:PoolClient,v:RosterEdit){
  if(v?.kind==='link'){
    await link(db,v.teacherId,v.childId,v.active);
    return v.childId;
  }
  if(v?.kind!=='teacher' && v?.kind!=='child') invalid('名册操作不正确。');
  const name=field(v.name,'姓名',40), group=field(v.group,'班级',40);
  const id=v.id===undefined?undefined:checkId(v.id);
  const result=v.kind==='teacher'
    ? await db.query(id?'UPDATE education.teacher SET name=$1,class_label=$2 WHERE id=$3 RETURNING id'
        :'INSERT INTO education.teacher(name,class_label) VALUES($1,$2) RETURNING id',[name,group,...id?[id]:[]])
    : await db.query(id?'UPDATE education.child SET name=$1,class_label=$2,alias=$3 WHERE id=$4 RETURNING id'
        :'INSERT INTO education.child(name,class_label,alias) VALUES($1,$2,$3) RETURNING id',
       [name,group,field(v.alias??'','常用称呼',24,true),...id?[id]:[]]);
  if(!result.rowCount)invalid('名册条目不存在，请刷新。');
  const key:string=result.rows[0].id;
  if(v.kind==='child' && !id)await link(db,checkId(v.teacherId!),key,true);
  return key;
}

export function checkDisplay(v:Display,required=false):Display{
  return {title:field(v?.title,'展示标题',80,!required),text:field(v?.text,'展示内容',3000,!required)};
}
export function checkLesson(v:Lesson,allowed:Set<string>,archive:boolean):Lesson{
  const teacherId=checkId(v?.teacherId), topic=field(v.topic,'课堂主题',100),date=field(v.date,'课堂日期',10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || date<'1900-01-01' || !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0,10)!==date) invalid('课堂日期不正确。');
  if(!Array.isArray(v.clips)||v.clips.length>100||!Array.isArray(v.observations)||v.observations.length>60)
    invalid('一节课最多记录 100 个片段和 60 位幼儿。');
  const used=new Set<string>();
  const clips=v.clips.map((line):Clip=>{
    if(!['teacher','child','other','unknown'].includes(line?.speaker)||typeof line.skip!=='boolean'||typeof line.verified!=='boolean')
      invalid('请核对片段中的说话人。');
    const childId=line.childId===null?null:checkId(line.childId);
    if(childId&&(!allowed.has(childId)||line.skip))invalid('片段只能关联这位老师带班的幼儿。');
    if(!line.skip && (!childId || line.speaker==='unknown' || !line.verified) && archive)
      invalid('请逐条核实说话人和幼儿，或将无关片段设为不归档。');
    if(childId)used.add(childId);
    return {text:field(line.text,'片段原文',1000),speaker:line.speaker,childId,skip:line.skip,verified:line.verified};
  });
  const seen=new Set<string>();
  const observations=v.observations.map((x):Observation=>{
    const childId=checkId(x?.childId);
    if(!allowed.has(childId)||seen.has(childId)||typeof x.checked!=='boolean')invalid('请核对带班关系和重复的幼儿记录。');
    if(archive && (!x.checked||!used.has(childId)))invalid('每篇观察记录都需要有已确认的依据，并经人工校对。');
    seen.add(childId);
    return {childId,checked:x.checked,behavior:field(x.behavior,'观察行为',1600,!archive),
      feedback:field(x.feedback,'教师回应',1600,true),note:field(x.note,'观察记录',3000,!archive)};
  });
  if(archive&&(!seen.size||[...used].some(id=>!seen.has(id))))invalid('每位参与归档的幼儿都需要一篇对应的观察记录。');
  return {teacherId,topic,date,clips,observations,display:checkDisplay(v.display)};
}

// 公开与送往外部模型的文字只允许经过检查的副本。登记称呼检查是人工复核以外的一层约束。
export function assertAnonymous(text:string,names:string[]) {
  const flat=text.normalize('NFKC').replace(/[\s\u200b-\u200d\uFEFF]/gu,'').toLowerCase();
  if(names.some(n=>n&&flat.includes(n.normalize('NFKC').replace(/\s/gu,'').toLowerCase())) ||
    /(?:\d[-().]?){7,}|[\w.+-]+@[\w.-]+|(?:微信号|身份证号|家庭住址|联系电话)/i.test(flat))
    invalid('文字含有登记的称呼、班级、联系方式或身份线索，请进一步脱敏。');
}
export async function privateNames(db:PoolClient) {
  const {rows}=await db.query<{name:string}>(`SELECT name FROM education.teacher UNION SELECT name FROM education.child
    UNION SELECT alias FROM education.child WHERE alias<>''
    UNION SELECT class_label FROM education.teacher WHERE length(class_label)>1
    UNION SELECT class_label FROM education.child WHERE length(class_label)>1`);
  return rows.map(x=>x.name);
}

const pageJoin="LEFT JOIN web.page p ON p.path='/day/teaching/'||l.display_key::text";
export async function lessons(db:PoolClient,index:number,childId?:string):Promise<Lessons>{
  const selected=childId!==undefined;
  if(selected)checkId(childId);
  const {rows}=await db.query(`SELECT l.id,l.topic,to_char(l.occurred,'YYYY-MM-DD') AS date,t.name AS teacher,
    l.archived,p.live_revision_id IS NOT NULL AS live ${selected?',o.note,o.behavior,o.feedback':''}
    FROM education.lesson l JOIN education.teacher t ON t.id=l.teacher_id ${pageJoin}
    ${selected?'JOIN education.observation o ON o.lesson_id=l.id WHERE o.child_id=$2 AND l.archived AND o.checked':''}
    ORDER BY ${selected?'l.occurred DESC,':''}l.updated DESC,l.id LIMIT 21 OFFSET $1`,selected?[index*20,childId]:[index*20]);
  return {items:rows.slice(0,20),more:rows.length>20};
}
export async function lesson(db:PoolClient,id:string):Promise<LessonRecord>{
  const {rows:[r]}=await db.query(`SELECT l.id,l.version,l.archived,p.live_revision_id IS NOT NULL AS live,
    l.teacher_id,l.topic,to_char(l.occurred,'YYYY-MM-DD') AS date,l.clips,l.display_title,l.display_text,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('childId',o.child_id,'behavior',o.behavior,'feedback',o.feedback,
    'note',o.note,'checked',o.checked) ORDER BY o.child_id) FROM education.observation o WHERE o.lesson_id=l.id),'[]') AS observations
    FROM education.lesson l ${pageJoin} WHERE l.id=$1`,[checkId(id)]);
  if(!r)throw new NotFoundException('课堂记录不存在。');
  return {id,version:r.version,archived:r.archived,live:r.live,value:{teacherId:r.teacher_id,topic:r.topic,date:r.date,
    clips:r.clips,observations:r.observations,display:{title:r.display_title,text:r.display_text}}};
}

// 展示稿单独建页。只向公开版本写标题和正文，不写名册、课次编号或原话。
async function showcase(db:PoolClient,key:string,author:string,display?:Display){
  const path='/day/teaching/'+key;
  if(!display){
    const result=await db.query('UPDATE web.page SET live_revision_id=NULL WHERE path=$1 AND live_revision_id IS NOT NULL',[path]);
    if(!result.rowCount)throw conflict();
    return;
  }
  assertAnonymous(display.title+'\n'+display.text,await privateNames(db));
  await db.query("INSERT INTO web.page(path,page_type) VALUES($1,'article') ON CONFLICT(path) DO NOTHING",[path]);
  const page=(await db.query("SELECT id FROM web.page WHERE path=$1 AND page_type='article' FOR UPDATE",[path])).rows[0];
  if(!page)throw conflict();
  const result=await db.query(`INSERT INTO content.revision(page_id,version_no,title,body,author_id)
    VALUES($1,(SELECT COALESCE(max(version_no),0)+1 FROM content.revision WHERE page_id=$1),$2,$3,$4) RETURNING id`,
    [page.id,display.title,{blocks:[{type:'teaching',text:display.text}]},author]);
  await db.query('SELECT content.publish_revision($1,$2)',[result.rows[0].id,author]);
}

export async function changeLesson(db:PoolClient,author:string,id:string,input:ChangeLesson) {
  checkId(id);
  if(!Number.isSafeInteger(input?.base)||input.base<0)invalid('课堂版本无效。');
  const {rows:[old]}=await db.query(`SELECT l.version,l.archived,l.display_key,p.live_revision_id IS NOT NULL AS live
    FROM education.lesson l ${pageJoin} WHERE l.id=$1 FOR UPDATE OF l`,[id]);
  if(input.base!==(old?.version??0))throw conflict();
  if(input.action==='publish'||input.action==='withdraw'){
    if(!old?.archived)invalid('请先完成课堂归档。');
    if(input.action==='publish' && input.reviewed!==true)invalid('请核对脱敏内容及公开授权。');
    const display=input.action==='publish'?checkDisplay(input.display,true):undefined;
    await showcase(db,old.display_key,author,display);
    await db.query(`UPDATE education.lesson SET version=version+1,updated=now(),editor_id=$2,
      display_title=COALESCE($3,display_title),display_text=COALESCE($4,display_text) WHERE id=$1`,
      [id,author,display?.title,display?.text]);
    return lesson(db,id);
  }
  if(input.action!=='draft'&&input.action!=='archive')invalid('课堂操作无效。');
  const archive=input.action==='archive';
  if(old?.live)invalid('请先撤下公开展示，再修改私有记录。');
  if(old?.archived&&!archive)invalid('已归档的记录须重新确认归档。');
  if(archive&&input.reviewed!==true)invalid('请确认归档。');
  const teacher=checkId(input.value?.teacherId);
  if(!(await db.query('SELECT id FROM education.teacher WHERE id=$1 FOR SHARE',[teacher])).rowCount)invalid('找不到这位老师。');
  const linked=await db.query('SELECT child_id FROM education.teaching WHERE teacher_id=$1 AND active FOR SHARE',[teacher]);
  const v=checkLesson(input.value,new Set(linked.rows.map(r=>r.child_id)),archive);
  const args=[id,teacher,v.topic,v.date,JSON.stringify(v.clips),archive,author,v.display.title,v.display.text];
  if(old){
    await db.query('DELETE FROM education.observation WHERE lesson_id=$1',[id]);
    await db.query(`UPDATE education.lesson SET teacher_id=$2,topic=$3,occurred=$4,clips=$5,archived=$6,editor_id=$7,
      display_title=$8,display_text=$9,version=version+1,updated=now() WHERE id=$1`,args);
  }else{
    const inserted=await db.query(`INSERT INTO education.lesson(id,teacher_id,topic,occurred,clips,archived,editor_id,
      display_title,display_text) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO NOTHING`,args);
    if(!inserted.rowCount)throw conflict();
  }
  if(v.observations.length)await db.query(`INSERT INTO education.observation(lesson_id,teacher_id,child_id,behavior,feedback,note,checked)
    SELECT $1,$2,"childId",behavior,feedback,note,checked FROM jsonb_to_recordset($3)
    AS x("childId" uuid,behavior text,feedback text,note text,checked boolean)`,[id,teacher,JSON.stringify(v.observations)]);
  return lesson(db,id);
}
