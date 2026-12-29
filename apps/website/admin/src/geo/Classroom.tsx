import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Select, Skeleton, Switch } from 'antd';
import { FolderOpenOutlined, PlusOutlined, TeamOutlined } from '@ant-design/icons';
import type { ChangeLesson, Display, Lesson, LessonRecord, Roster } from '../../../shared/classroom';
import { writerApi } from './writer-api';
import Recorder from './Recorder';
import { Archive, Directory } from './ClassroomLibrary';
import { ModelButton, Observations, Review } from './ClassroomReview';
import { mask, message, newRecord, options, parseTranscript, pupils } from './classroom-logic';

export default function Classroom(){
  const [dialog,context]=Modal.useModal();
  const [roster,setRoster]=useState<Roster>();
  const [record,setRecord]=useState<LessonRecord>(()=>newRecord());
  const [text,setText]=useState('');
  const [dirty,setDirty]=useState(false);
  const [publicEdit,setPublicEdit]=useState(false);
  const [reviewed,setReviewed]=useState(false);
  const [visible,setVisible]=useState(false);
  const [popup,setPopup]=useState<'archive'|'roster'>();
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [hint,setHint]=useState('');
  const [session,setSession]=useState(0);
  const pending=dirty||publicEdit||!!text.trim();
  useEffect(()=>{
    if(!pending)return;
    const stop=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};
    window.addEventListener('beforeunload',stop);
    return ()=>window.removeEventListener('beforeunload',stop);
  },[pending]);

  const {value:v,live,archived}=record;
  const {display}=v;
  function clear(){setError('');setHint('');}
  function update(patch:Partial<Lesson>){
    clear();setReviewed(false);setDirty(true);
    setRecord(old=>({...old,value:{...old.value,...patch}}));
  }
  function editDisplay(patch:Partial<Display>){
    clear();setReviewed(false);setPublicEdit(true);
    setRecord(old=>({...old,value:{...old.value,display:{...old.value.display,...patch}}}));
  }
  function reset(doc:LessonRecord){
    setRecord(doc);setPopup(undefined);setText('');setDirty(false);setPublicEdit(false);setReviewed(false);
    setSession(s=>s+1);setVisible(!!doc.value.display.text||doc.live);clear();
  }
  function leave(title:string,fn:()=>void){
    if(!pending)return fn();
    dialog.confirm({title,content:'尚未保存的修改和本页的录音选择将丢失。',okText:'继续',cancelText:'返回',onOk:fn});
  }
  async function load(id?:string){
    setBusy(true);clear();
    try{
      const data=await writerApi<Roster>('/classroom');
      const doc=id?await writerApi<LessonRecord>('/classroom/lessons/'+id):newRecord(data.teachers[0]?.id);
      setRoster(data);reset(doc);
    }catch(e){setPopup(undefined);setError(message(e));}
    finally{setBusy(false);}
  }
  useEffect(()=>{void load();},[]);

  async function save(action:ChangeLesson['action']){
    const base=record.version;
    const request:ChangeLesson=action==='publish'?{action,base,display,reviewed}:
      action==='withdraw'?{action,base}:{action,base,value:v,reviewed:action==='archive'};
    if(new Blob([JSON.stringify(request)]).size>512*1024){
      setBusy(false);setError('课稿超出单次保存上限 512 KB，请精简片段或拆成两份课稿。');return;
    }
    setBusy(true);clear();
    try{
      const doc=await writerApi<LessonRecord>('/classroom/lessons/'+record.id,request);
      setRecord(doc);setDirty(false);setPublicEdit(false);setReviewed(false);
      setHint({draft:'已保存课堂草稿。',archive:'已写入对应幼儿的成长档案，官网未变动。',
        publish:'展示稿已发布。官网的一日生活栏目需设为可见。',withdraw:'已撤下展示稿，保留内部记录。'}[action]);
    }catch(e){setError(message(e));}
    finally{setBusy(false);}
  }
  if(!roster)return busy?<Skeleton active/>:<Alert type="error" title={error} action={<Button onClick={()=>void load()}>重试</Button>}/>;
  const teacher=roster.teachers.find(t=>t.id===v.teacherId);
  const childrenList=pupils(roster,v.teacherId);
  const ids=new Set(v.clips.filter(c=>!c.skip).map(c=>c.childId));
  const canSave=!!teacher&&!!v.topic.trim()&&!!v.date&&!text.trim()&&v.clips.every(c=>c.text.trim());
  const complete=canSave&&ids.size>0&&ids.size===v.observations.length&&v.clips.every(c=>c.skip||c.verified)&&
    v.observations.every(o=>ids.has(o.childId)&&o.checked);
  function split(){
    if(!teacher)return;
    try{
      const lines=parseTranscript(text,teacher,childrenList);
      if(lines.length+v.clips.length>100)throw new Error('一节课最多保留 100 个片段，请分批选取相关原话。');
      update({clips:[...v.clips,...lines],observations:v.observations.map(o=>({...o,checked:false}))});
      setText('');
    }catch(e){setError(message(e));}
  }
  function extract(){
    const title=mask(v.topic,roster!);
    const body=mask(v.observations.filter(o=>o.checked).map(o=>o.note).join('\n\n'),roster!);
    if(body.length>3000||title.length>80)return setError('脱敏副本过长，请手动摘录需要展示的内容。');
    editDisplay({title,text:body});
  }
  const alert=error?<Alert showIcon type="error" title={error}/>:hint?<Alert showIcon type="success" title={hint}/>:null;
  return <div className="classroom">
    {context}
    <div className="writer-line writer-head">
      <span className="writer-grow">{record.version?'第 '+record.version+' 版 · ':''}
        {live?'官网已展示':archived?'内部已归档':'课堂草稿'}{pending?' · 有未保存内容':''}</span>
      <Button icon={<TeamOutlined/>} disabled={busy} onClick={()=>setPopup('roster')}>师生名册</Button>
      <Button icon={<FolderOpenOutlined/>} disabled={busy} onClick={()=>setPopup('archive')}>成长档案</Button>
      <Button icon={<PlusOutlined/>} disabled={busy} onClick={()=>leave('开始新课堂？',()=>reset(newRecord(v.teacherId)))}>新建课堂</Button>
    </div>
    {!childrenList.length&&!live&&<Alert type="info" showIcon
      title={teacher?'请在师生名册中为这位教师关联幼儿。':'首次使用请先添加带班教师和幼儿。'}
      action={<Button size="small" onClick={()=>setPopup('roster')}>管理名册</Button>}/>}
    {live&&<Alert type="info" title="当前展示稿已公开。若需修改内部观察记录，请先撤下展示稿。"
      action={<Button href="/day#teaching" target="_blank" rel="noreferrer">查看官网</Button>}/>}
    <div inert={busy}>
      <div className="writer-grid" inert={live}>
        <section className="panel class-source">
          <h2>课堂素材</h2>
          <label className="writer-label">课堂主题
            <Input value={v.topic} maxLength={100} placeholder="例如，日常生活中的倒水练习" onChange={e=>update({topic:e.target.value})}/>
          </label>
          <label className="writer-label">课堂日期<Input type="date" value={v.date} onChange={e=>update({date:e.target.value})}/></label>
          <label className="writer-label">带班教师
            <Select aria-label="课堂带班教师" value={teacher?.id} placeholder="从师生名册中选择" options={options(roster.teachers)}
              disabled={archived} onChange={teacherId=>{
                const apply=()=>update({teacherId,observations:[],clips:v.clips.map(c=>({...c,verified:false,childId:null}))});
                if(v.clips.length||v.observations.length)dialog.confirm({title:'切换带班教师？',content:'片段会保留，原有归属和观察稿会清空，请重新校对。',onOk:apply,okText:'切换',cancelText:'取消'});
                else apply();
              }}/>
          </label>
          <div className="writer-rule"/>
          <Recorder key={session} text={text} change={s=>{clear();setText(s);}}/>
          <Button type="primary" block disabled={!teacher||!text.trim()} onClick={split}>拆分片段并匹配幼儿</Button>
          <p className="writer-sub">每行一段。校对区会保留原话，未拆分的文字不会写入课稿。</p>
        </section>
        <div className="class-review">
          <section className="panel">
            <Review clips={v.clips} childrenList={childrenList} change={clips=>update({clips,observations:v.observations.map(o=>({...o,checked:false}))})}/>
          </section>
          <section className="panel">
            <Observations data={roster} items={v.observations} clips={v.clips} change={observations=>update({observations})}/>
          </section>
        </div>
      </div>
      <div className="panel class-public">
        <div className="writer-line">
          <h2>教学过程展示 <small>选填 · 官网一日生活</small></h2>
          <Switch aria-label="编辑教学过程展示" checked={visible} disabled={live} onChange={setVisible}/>
        </div>
        <p className="writer-sub">成长档案仅保存在园内管理端。公开展示需要独立审核，只发布以下标题和正文。</p>
        {visible&&<>
          <div className="writer-line">
            <Button disabled={!complete} onClick={()=>{
              if(display.title||display.text)dialog.confirm({title:'用观察记录的脱敏副本覆盖展示稿？',okText:'覆盖',cancelText:'取消',onOk:extract});
              else extract();
            }}>提取脱敏副本</Button>
            <ModelButton kind="showcase" data={roster} source={display.text} apply={s=>editDisplay({text:s})}/>
          </div>
          <label className="writer-label">展示标题<Input value={display.title} maxLength={80} onChange={e=>editDisplay({title:e.target.value})}/></label>
          <label className="writer-label">展示正文<Input.TextArea aria-label="展示正文" value={display.text} maxLength={3000} autoSize={{minRows:4,maxRows:16}}
            onChange={e=>editDisplay({text:e.target.value})} placeholder="只介绍教学过程和教师支持方式，请删去能辨认个人的细节。"/></label>
          <Checkbox checked={reviewed} onChange={e=>setReviewed(e.target.checked)}>我已删除姓名、班级和可辨认的情节，并确认具有公开授权</Checkbox>
          <div className="writer-line class-publish">
            <span>{!archived||dirty?'请先完成内部归档。':'发布前请再次核对公开内容。'}</span>
            {live&&<Button danger onClick={()=>dialog.confirm({title:'从官网撤下这篇展示稿？',content:publicEdit?'尚未保存的公开稿修改会丢失。':'成长档案不会被移除。',
              okText:'撤下',cancelText:'取消',onOk:()=>save('withdraw')})}>撤下展示</Button>}
            <Button disabled={!archived||dirty||!reviewed||!display.title.trim()||!display.text.trim()} type="primary"
              onClick={()=>dialog.confirm({title:'确认发布到官网「一日生活」？',content:<div className="class-copy"><b>{display.title}</b><p>{display.text}</p></div>,
                okText:'确认发布',cancelText:'返回修改',onOk:()=>save('publish')})}>{live?'更新展示稿':'发布展示稿'}</Button>
          </div>
        </>}
      </div>
    </div>
    <div className="class-actions">
      {alert}
      {!live&&<div className="writer-line">
        <span className="writer-grow">{text.trim()?'请先拆分转写文字。':!canSave?'请填写主题、日期、教师和已添加的片段。':!complete?'归档前请确认片段、整理并核对每位幼儿的记录。':'归档后可按幼儿查看，官网不会自动发布。'}</span>
        {!archived&&<Button disabled={!canSave||busy} onClick={()=>void save('draft')}>保存课稿</Button>}
        <Button disabled={busy||!complete} type="primary" onClick={()=>dialog.confirm({title:'确认写入成长档案？',
          content:'本次将'+(archived?'更新':'归档')+v.observations.length+' 位幼儿的观察记录。请确认已取得记录授权并核对归属。',
          okText:'确认归档',cancelText:'继续校对',onOk:()=>save('archive')})}>{archived?'更新归档':'归入成长档案'}</Button>
      </div>}
    </div>
    {popup==='roster'&&<Directory data={roster} teacherId={v.teacherId} close={()=>setPopup(undefined)} changed={(data,id)=>{
      setRoster(data);
      if(!v.teacherId||!record.version&&!v.clips.length&&!v.observations.length)update({teacherId:id});
    }}/>}
    {popup==='archive'&&<Archive data={roster} close={()=>setPopup(undefined)}
      load={id=>leave('打开已保存的课堂？',()=>void load(id))}/>}
  </div>;
}
