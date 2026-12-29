import type { Child, Clip, LessonRecord, Observation, Person, Roster, Speaker } from '../../../shared/classroom';

export const message=(e:unknown)=>e instanceof Error?e.message:'暂时无法处理，请稍后重试。';
export function newRecord(teacherId=''):LessonRecord{
  return {id:crypto.randomUUID(),version:0,live:false,archived:false,
    value:{topic:'',date:new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}),teacherId,
      clips:[],observations:[],display:{title:'',text:''}}};
}
export function pupils(data:Roster,teacherId:string){
  const ids=new Set(data.links.filter(v=>v.teacherId===teacherId).map(v=>v.childId));
  return data.children.filter(c=>ids.has(c.id));
}
export function label(item:Person,all:Person[]){
  const namesakes=all.some(x=>x.id!==item.id&&x.name===item.name&&x.group===item.group);
  const alias='alias' in item&&item.alias?'（'+item.alias+'）':'';
  return item.name+alias+' · '+item.group+(namesakes?' · '+item.id.slice(0,6):'');
}
export const options=(all:Person[])=>all.map(x=>({value:x.id,label:label(x,all)}));

// 解析已有说话人标注，不声称从音色辨认身份。多名候选、重名与无称呼都保持待核对。
export function parseTranscript(text:string,teacher:Person,children:Child[]):Clip[]{
  const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(lines.some(s=>s.length>1000))throw new Error('单个片段最多 1000 字，请换行分段。');
  return lines.map(line=>{
    const plain=line.replace(/^\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s*/,'');
    const tag=plain.match(/^([^:：]{1,40})[:：]/)?.[1]?.trim()??'';
    const role=tag.replace(/^【|】$/g,'');
    const isTeacher=role===teacher.name||/^(?:.{0,4}老师|教师|主班|配班)$/.test(role);
    const content=isTeacher?plain.slice(plain.indexOf(tag)+tag.length+1):plain;
    const hits=children.filter(c=>content.includes(c.name)||!!c.alias&&content.includes(c.alias));
    const speaker:Speaker=isTeacher?'teacher':
      /^(幼儿|孩子|小朋友)$/.test(role)||children.some(c=>role===c.name||role===c.alias&&!!role)?'child':
      /^(观察|旁白|记录|现场)$/.test(role)?'other':'unknown';
    return {text:line,speaker,childId:hits.length===1?hits[0]!.id:null,skip:false,verified:false};
  });
}
export const readyClip=(c:Clip)=>!!c.text.trim()&&!!c.childId&&!c.skip&&c.speaker!=='unknown';
export function groupObservations(clips:Clip[],previous:Observation[]):Observation[]{
  const grouped=new Map<string,Clip[]>();
  for(const c of clips){
    if(!c.childId||!c.verified||!readyClip(c))continue;
    if(!grouped.has(c.childId))grouped.set(c.childId,[]);
    grouped.get(c.childId)!.push(c);
  }
  return Array.from(grouped,([childId,rows])=>{
    const saved=previous.find(o=>o.childId===childId);
    if(saved)return saved;
    const select=(speaker:Speaker)=>rows.filter(r=>r.speaker===speaker).map(r=>r.text).join('\n');
    const behavior=rows.filter(r=>r.speaker!=='teacher').map(r=>r.text).join('\n');
    const feedback=select('teacher');
    const note=[behavior,feedback&&'教师回应\n'+feedback].filter(Boolean).join('\n\n');
    return {childId,behavior:behavior.length>1600?'':behavior,feedback:feedback.length>1600?'':feedback,
      note:note.length>3000?'':note,checked:false};
  });
}
export function mask(text:string,data:Roster){
  const terms=[...data.teachers.map(t=>[t.name,'老师']),...data.children.flatMap(c=>[[c.name,'孩子'],[c.alias,'孩子']]),
    ...[...data.children,...data.teachers].filter(c=>c.group.length>1).map(c=>[c.group,'班内'])]
    .filter(([name])=>!!name).sort(([a],[b])=>b.length-a.length);
  let result=text.normalize('NFKC');
  for(const [name,replacement] of terms)result=result.replaceAll(name.normalize('NFKC'),replacement);
  return result.replace(/[\w.+-]+@[\w.-]+/g,'[邮箱]').replace(/(?:\d[-.()\s]?){7,}/g,'[号码]');
}
