import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Empty, Input, Modal, Segmented, Select, Spin, Tag } from 'antd';
import type { Lessons, Person, Roster, RosterEdit } from '../../../shared/classroom';
import { label, message, options, pupils } from './classroom-logic';
import { writerApi } from './writer-api';

export function Directory({data,teacherId,close,changed}:{
  data:Roster; teacherId:string; close:()=>void; changed:(r:Roster,teacherId:string)=>void;
}){
  const [dialog,context]=Modal.useModal();
  const [tab,setTab]=useState('教师');
  const [teacher,setTeacher]=useState(teacherId||data.teachers[0]?.id||'');
  const [edit,setEdit]=useState('');
  const [name,setName]=useState('');
  const [group,setGroup]=useState('');
  const [alias,setAlias]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const isChild=tab==='幼儿';
  const items=isChild?data.children:data.teachers;
  const linked=pupils(data,teacher);
  function fill(person?:Person){
    setName(person?.name??'');setGroup(person?.group??'');setEdit(person?.id??'');
    setAlias(data.children.find(c=>c.id===person?.id)?.alias??'');setError('');
  }
  async function submit(input:RosterEdit){
    setBusy(true);setError('');
    try{
      const result=await writerApi<{id:string;roster:Roster}>('/classroom/roster',input);
      const target=input.kind==='teacher'?result.id:teacher;
      changed(result.roster,target);
      setTeacher(target);
      if(input.kind!=='link'){
        fill();
        if(input.kind==='teacher'&&!input.id){setTab('幼儿');setGroup(group);}
        if(input.kind==='child')setGroup(group);
      }
    }catch(e){setError(message(e));}finally{setBusy(false);}
  }
  function save(){
    const input:RosterEdit={kind:isChild?'child':'teacher',name,group,id:edit||undefined,alias,teacherId:teacher};
    const duplicate=items.some(x=>x.id!==edit&&x.name===name.trim()&&x.group===group.trim());
    if(duplicate||edit)dialog.confirm({
      title:duplicate?'班内已有同名记录，确认是不同的人？':'确认更正名册信息？',
      content:duplicate?'同名幼儿需人工指定归属。若是已有幼儿，请在下方关联老师。':'改名会同步改变历史记录显示的姓名。人员替换时请新增条目。',
      okText:'确认',cancelText:'取消',onOk:()=>submit(input),
    });
    else void submit(input);
  }
  return <Drawer open title="师生名册" size={520} onClose={close} closable={!busy} mask={{closable:!busy}}>
    {context}
    <div className="class-library" inert={busy}>
      <p className="writer-sub">先添加教师，再为这位教师添加或关联幼儿。名册仅用于校对归属，不会创建登录账号。</p>
      <Segmented options={['教师','幼儿']} value={tab} onChange={v=>{setTab(v);fill();}}/>
      {isChild&&<label>带班教师<Select value={teacher||undefined} placeholder="请先添加教师" options={options(data.teachers)}
        onChange={setTeacher} disabled={!!edit} aria-label="名册带班教师"/></label>}
      <label>{isChild?'幼儿姓名':'教师姓名'}<Input value={name} maxLength={40} onChange={e=>setName(e.target.value)}/></label>
      <label>班级<Input value={group} maxLength={40} onChange={e=>setGroup(e.target.value)}/></label>
      {isChild&&<label>常用称呼（选填）<Input value={alias} maxLength={24} onChange={e=>setAlias(e.target.value)} placeholder="课堂上老师使用的小名"/></label>}
      <div className="writer-line">
        <Button type="primary" onClick={save} loading={busy} disabled={!name.trim()||!group.trim()||(isChild&&!teacher&&!edit)}>
          {edit?'保存更正':isChild?'添加并关联幼儿':'添加教师'}</Button>
        {edit&&<Button onClick={()=>fill()}>取消编辑</Button>}
      </div>
      {error&&<Alert type="error" title={error}/>}
      <div className="writer-sub">全园{tab} · {items.length} 位{isChild&&teacher?'，当前教师带班 '+linked.length+' 位':''}</div>
      {items.map(item=>{
        const active=linked.some(x=>x.id===item.id);
        const toggle=()=>submit({kind:'link',teacherId:teacher,childId:item.id,active:!active});
        return <div className="writer-line class-person" key={item.id}>
          <b className="writer-grow">{label(item,items)}</b>
          <Button type="link" size="small" onClick={()=>fill(item)}>更正</Button>
          {isChild&&<Button size="small" disabled={!teacher||!!edit} onClick={()=>active?dialog.confirm({
            title:'解除这位幼儿与所选教师的带班关系？',content:'已归档记录会保留，当前课稿中涉及该幼儿的片段需重新核对。',
            okText:'解除',cancelText:'取消',onOk:toggle}):void toggle()}>{active?'解除关联':'关联到该教师'}</Button>}
        </div>;
      })}
    </div>
  </Drawer>;
}

export function Archive({data,close,load}:{data:Roster;close:()=>void;load:(id:string)=>void}){
  const [child,setChild]=useState<string>();
  const [page,setPage]=useState(1);
  const [list,setList]=useState<Lessons>();
  const [error,setError]=useState('');
  useEffect(()=>{
    let current=true;setList(undefined);setError('');
    writerApi<Lessons>('/classroom/lessons?page='+page+(child?'&childId='+child:''))
      .then(v=>{if(current)setList(v);}).catch(e=>{if(current)setError(message(e));});
    return ()=>{current=false;};
  },[child,page]);
  return <Drawer open title="课堂记录与成长档案" onClose={close} size={550}>
    <div className="class-library">
      <Select allowClear showSearch={{optionFilterProp:'label'}} value={child} aria-label="按幼儿查看成长档案"
        options={options(data.children)} onChange={v=>{setChild(v);setPage(1);}} placeholder="全部课堂 · 选择幼儿查看成长档案"/>
      <div className="writer-sub">{child?'以下是这位幼儿已确认归档的记录，按课堂日期排列。':'最近修改的课堂记录，包括未归档的草稿。'}</div>
      {error?<Alert type="error" title={error}/>:!list?<Spin/>:!list.items.length?<Empty description={child?'该幼儿还没有归档记录':'暂无课堂记录'}/>:
        list.items.map(v=><article key={v.id} className="class-archive">
          <div className="writer-line"><b>{v.topic}</b><Tag>{v.live?'已展示':v.archived?'已归档':'草稿'}</Tag></div>
          <span className="writer-sub">{v.date}　{v.teacher}</span>
          {child&&<><p>行为与表达　{v.behavior}</p>{v.feedback&&<p>教师回应　{v.feedback}</p>}<p>观察记录　{v.note}</p></>}
          <Button onClick={()=>load(v.id)}>打开课堂</Button>
        </article>)}
      {(page>1||list?.more)&&<div className="writer-line">
        <Button disabled={page===1} onClick={()=>setPage(page-1)}>上一页</Button>
        <span>第 {page} 页</span><Button disabled={!list?.more} onClick={()=>setPage(page+1)}>下一页</Button>
      </div>}
    </div>
  </Drawer>;
}
