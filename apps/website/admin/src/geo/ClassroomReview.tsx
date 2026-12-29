import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Select, Tag } from 'antd';
import { CheckOutlined, PlusOutlined } from '@ant-design/icons';
import type { Child, Clip, ComposeLesson, Observation, Roster, Speaker } from '../../../shared/classroom';
import { groupObservations, label, mask, message, options, readyClip } from './classroom-logic';
import { writerApi } from './writer-api';

const speakerOptions:{value:Speaker;label:string}[]=[
  {value:'unknown',label:'说话人待定'}, {value:'teacher',label:'教师'}, {value:'child',label:'幼儿'}, {value:'other',label:'现场观察'},
];

export function Review({clips,childrenList,change}:{clips:Clip[];childrenList:Child[];change:(clips:Clip[])=>void}){
  const pending=clips.filter(c=>!c.verified&&!c.skip).length;
  const choices=options(childrenList);
  function update(i:number,patch:Partial<Clip>){
    change(clips.map((c,j)=>i===j?{...c,verified:false,...patch}:c));
  }
  return <>
    <div className="writer-line">
      <h2>片段校对 <small>{clips.length?pending+' 条待核对':'按说话人分段'}</small></h2>
      <Button size="small" icon={<PlusOutlined/>} disabled={clips.length>=100} onClick={()=>change([...clips,
        {text:'',speaker:'other',childId:null,skip:false,verified:false}])}>手动补记</Button>
    </div>
    <p className="writer-sub">系统按文字中的发言标签、姓名和小名建议归属。请核对被评价的孩子，涉及多人时可复制片段分别编辑。</p>
    {!clips.length&&<div className="class-empty">录音转写或手动补记的片段会显示在这里。</div>}
    {clips.map((c,i)=><article className="class-clip" key={i}>
      <div className="writer-line">
        <span>片段 {i+1}</span>
        <Tag color={c.skip?'default':c.verified?'green':'orange'}>{c.skip?'仅留在课稿':c.verified?'已确认':'待校对'}</Tag>
        <Button type="link" size="small" disabled={clips.length>=100} onClick={()=>change([...clips.slice(0,i+1),
          {...c,childId:null,skip:false,verified:false},...clips.slice(i+1)])}>复制片段</Button>
        <Button type="text" size="small" onClick={()=>change(clips.filter((_,j)=>j!==i))}>移除</Button>
      </div>
      <Input.TextArea aria-label={'片段原文'+(i+1)} maxLength={1000} autoSize={{minRows:1,maxRows:6}}
        placeholder="写下可观察的动作、原话或教师回应" value={c.text} onChange={e=>update(i,{text:e.target.value})}/>
      <div className="class-assign">
        <Select aria-label={'说话人'+(i+1)} value={c.speaker} disabled={c.skip} options={speakerOptions} onChange={speaker=>update(i,{speaker})}/>
        <Select aria-label={'关联幼儿'+(i+1)} allowClear showSearch={{optionFilterProp:'label'}} disabled={c.skip}
          options={choices} value={c.childId??undefined} placeholder="选择相关幼儿" onChange={id=>update(i,{childId:id??null})}/>
        <Button type={c.verified?'default':'primary'} disabled={!readyClip(c)} icon={c.verified?<CheckOutlined/>:undefined}
          onClick={()=>update(i,{verified:!c.verified})}>{c.verified?'取消确认':'确认归属'}</Button>
        <Checkbox checked={c.skip} onChange={e=>update(i,{skip:e.target.checked,childId:null})}>不归档</Checkbox>
      </div>
    </article>)}
  </>;
}

export function ModelButton({kind,data,source,apply}:{kind:ComposeLesson['kind'];data:Roster;source:string;apply:(text:string)=>void}){
  const [text,setText]=useState('');
  const [ready,setReady]=useState(false);
  const [open,setOpen]=useState(false);
  const [result,setResult]=useState('');
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const name=kind==='observation'?'生成观察记录':'优化展示稿';
  async function request(){
    setLoading(true);setError('');
    try{
      const answer=await writerApi<{text:string}>('/classroom/compose',{kind,text,reviewed:ready});
      setResult(answer.text);
    }catch(e){setError(message(e));}finally{setLoading(false);}
  }
  return <>
    <Button size="small" disabled={!data.models[kind]||!source.trim()} onClick={()=>{
      setText(mask(source,data));setReady(false);setResult('');setError('');setOpen(true);
    }}>DeepSeek {name}{!data.models[kind]?' · 待配置':''}</Button>
    <Modal open={open} title={result?'复核候选稿':'确认交给 DeepSeek 的脱敏文字'} okText={result?'替换编辑区正文':name}
      cancelText="取消" confirmLoading={loading} cancelButtonProps={{disabled:loading}} closable={!loading} mask={{closable:false}}
      okButtonProps={{disabled:!result&&(!ready||!text.trim()||text.length>8000)}} onCancel={()=>{if(!loading)setOpen(false);}}
      onOk={()=>{if(result){apply(result);setOpen(false);}else void request();}}>
      {result?<p className="class-copy">{result}</p>:<>
        <Input.TextArea autoSize={{minRows:5,maxRows:12}} showCount maxLength={8000} value={text}
          disabled={loading} onChange={e=>{setText(e.target.value);setReady(false);}}/>
        <Checkbox disabled={loading} checked={ready} onChange={e=>setReady(e.target.checked)}>我已核对身份线索与授权，允许发送以上文字</Checkbox>
      </>}
      {error&&<Alert type="error" title={error}/>}
    </Modal>
  </>;
}

export function Observations({data,items,clips,change}:{data:Roster;items:Observation[];clips:Clip[];change:(v:Observation[])=>void}){
  const [dialog,context]=Modal.useModal();
  const grouped=groupObservations(clips,items);
  const pending=clips.some(c=>!c.skip&&!c.verified);
  const removed=items.some(o=>!grouped.some(g=>g.childId===o.childId));
  const rebuild=()=>change(grouped);
  function edit(index:number,patch:Partial<Observation>){
    change(items.map((v,i)=>i===index?{...v,checked:false,...patch}:v));
  }
  return <>
    {context}
    <div className="writer-line">
      <h2>儿童观察记录 <small>{items.length?items.length+' 位幼儿':'按幼儿整理'}</small></h2>
      <Button disabled={!grouped.length||pending} onClick={()=>removed?dialog.confirm({title:'更新幼儿名单？',
        content:'没有对应片段的观察稿会被移除，其余手写内容保留。',okText:'更新',cancelText:'取消',onOk:rebuild}):rebuild()}>
        {items.length?'同步幼儿名单':'整理观察草稿'}</Button>
    </div>
    <p className="writer-sub">确认片段后，系统按幼儿整理原话。老师的评价会单列，实际行为需要老师核实。更新名单时会保留已有手稿。</p>
    {!items.length&&<div className="class-empty">完成上方校对后，点击「整理观察草稿」。</div>}
    {items.map((v,i)=>{
      const person=data.children.find(c=>c.id===v.childId);
      const selected=clips.filter(c=>c.childId===v.childId&&c.verified&&!c.skip);
      const reset=()=>edit(i,groupObservations(selected,[])[0]!);
      return <article className="class-note" key={v.childId}>
        <div className="writer-line"><h3>{person?label(person,data.children):'名册已变动'}</h3>
          <Button type="link" disabled={!selected.length} onClick={()=>dialog.confirm({title:'用已确认片段重写这篇草稿？',
            content:'当前幼儿的手动修改会被替换。',okText:'重写',cancelText:'取消',onOk:reset})}>重新整理原话</Button></div>
        {selected.length?<details><summary>查看 {selected.length} 条已确认的依据</summary>
          {selected.map((c,n)=><p className="class-copy" key={n}>{c.text}</p>)}</details>:
          <Alert type="warning" title="目前没有已确认的对应片段，请核对上方归属，再同步幼儿名单。"/>}
        <label className="writer-label">行为与表达<Input.TextArea value={v.behavior} maxLength={1600}
          autoSize={{minRows:2,maxRows:8}} placeholder="请补充亲眼看到的行为或听到的表达" onChange={e=>edit(i,{behavior:e.target.value})}/></label>
        <label className="writer-label">教师回应与评价<Input.TextArea value={v.feedback} maxLength={1600}
          autoSize={{minRows:1,maxRows:8}} placeholder="没有教师回应时可以留空" onChange={e=>edit(i,{feedback:e.target.value})}/></label>
        <div className="writer-line"><b>观察记录</b><ModelButton kind="observation" data={data}
          source={[v.behavior,v.feedback&&'教师回应\n'+v.feedback].filter(Boolean).join('\n')} apply={note=>edit(i,{note})}/></div>
        <Input.TextArea aria-label="观察记录正文" value={v.note} maxLength={3000} autoSize={{minRows:4,maxRows:14}}
          onChange={e=>edit(i,{note:e.target.value})} placeholder="描述本次观察的情境、孩子的尝试和后续可提供的支持"/>
        <Checkbox checked={v.checked} disabled={!v.behavior.trim()||!v.note.trim()||!selected.length}
          onChange={e=>edit(i,{checked:e.target.checked})}>我已核对幼儿归属、行为与观察记录</Checkbox>
      </article>;
    })}
  </>;
}
