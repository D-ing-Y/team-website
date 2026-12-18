import { useState } from 'react';
import { Button, Checkbox, Collapse, Input, Modal, Select } from 'antd';
import { CopyOutlined, EyeOutlined, PictureOutlined, SaveOutlined, SendOutlined } from '@ant-design/icons';
import type { Story, StoryRecord, WritingDraft } from '../../../shared/site';
import { categories, split, styles } from './writer-api';

export type Draft = Story & Partial<WritingDraft>;
export type SaveAction = 'save'|'publish'|'withdraw';

export function Reading({value}:{value:Story}) {
  return <article className="writer-reading">
    <small>{categories[value.category]}</small>
    <h2>{value.title}</h2>
    <p className="writer-lead">{value.summary}</p>
    {split(value.body).map((text,i)=><div key={i}>
      <p>{text}</p>
      {value.photos.filter(photo=>photo.after===i+1).map(photo=><figure key={photo.id}>
        <img alt={photo.alt} src={'/api/admin/images/'+photo.id}/>
        {photo.caption && <figcaption>{photo.caption}</figcaption>}
      </figure>)}
    </div>)}
  </article>;
}

export default function DraftPanel({ value, update, stored, save, add, busy, copy, dismiss, failed }: {
  value:Draft; update:(v:Partial<Draft>)=>void; stored?:StoryRecord; save:(action:SaveAction)=>Promise<boolean>;
  add:()=>void; busy:boolean; copy:()=>void; dismiss:()=>void; failed:string;
}) {
  const [modal, setModal] = useState<'preview'|'publish'|'withdraw'>();
  const [reviewed, review] = useState(false);
  const parts = split(value.body);
  const valid = !!value.title.trim() && !!value.summary.trim() && !!parts.length &&
    value.photos.every(p=>p.alt.trim() && p.after<=parts.length);
  const setPhoto = (id:string, patch:Partial<Story['photos'][number]>) =>
    update({photos:value.photos.map(p=>p.id===id ? {...p,...patch}:p)});
  const advice = [
    ['家长问答',value.questions],['可核对的事实',value.facts],['主题词',value.tags],['发布前核对',value.checks],
  ] as const;
  function show(type:typeof modal) { dismiss();review(false);setModal(type); }
  const publish = modal==='publish';
  return <>
    <div className="writer-line writer-tools">
      <Select aria-label="官网分类" value={value.category} onChange={category=>update({category})}
        options={Object.entries(categories).map(([key,label])=>({value:key,label}))}/>
      <div>
        <Button type="text" onClick={copy} icon={<CopyOutlined/>}>复制图文稿</Button>
        <Button type="text" onClick={()=>show('preview')} icon={<EyeOutlined/>}>预览</Button>
      </div>
    </div>
    <label className="writer-label">推文标题
      <Input maxLength={100} value={value.title} onChange={e=>update({title:e.target.value})}/>
    </label>
    {!!value.titles?.length && <div className="writer-suggest">{value.titles.filter(t=>t!==value.title).map((t,i)=>
      <button key={i} type="button" onClick={()=>update({title:t})}>换用「{t}」</button>)}</div>}
    <label className="writer-label">官网摘要
      <Input.TextArea autoSize={{minRows:2,maxRows:6}} value={value.summary} maxLength={320}
        onChange={e=>update({summary:e.target.value})}/>
    </label>
    <label className="writer-label">正文 <small>{value.body.length} 字　空行分段</small>
      <Input.TextArea className="writer-body" autoSize={{minRows:10,maxRows:22}} value={value.body} maxLength={12000}
        onChange={e=>{const body=e.target.value;const count=Math.max(1,split(body).length);
          update({body,photos:value.photos.map(p=>({...p,after:Math.min(count,p.after)}))});}}/>
    </label>
    <div className="writer-line"><h2>文章配图</h2>
      <Button size="small" type="link" icon={<PictureOutlined/>} onClick={add}>调整配图</Button></div>
    {value.photos.length===0 && <p className="writer-sub">当前为纯文字稿。可从图片库选择适合公开的照片。</p>}
    {value.photos.map((p,i)=><div key={p.id} className="writer-placement">
      <div>
        <img alt={'配图'+(i+1)} src={'/api/admin/images/'+p.id}/>
        <Button type="text" size="small" aria-label={'移除配图'+(i+1)}
          onClick={()=>update({photos:value.photos.filter(photo=>photo.id!==p.id)})}>移除</Button>
      </div>
      <div>
        <Select aria-label={'图'+(i+1)+'位置'} value={p.after} onChange={after=>setPhoto(p.id,{after})}
          options={parts.map((s,j)=>({value:j+1,label:'第 '+(j+1)+' 段后　'+s.slice(0,14)}))}/>
        <Input aria-label={'图'+(i+1)+'图注'} value={p.caption} maxLength={120} placeholder="图注（选填）"
          onChange={e=>setPhoto(p.id,{caption:e.target.value})}/>
        <Input aria-label={'图'+(i+1)+'说明'} value={p.alt} maxLength={120} placeholder="替代文字（必填）"
          onChange={e=>setPhoto(p.id,{alt:e.target.value})}/>
      </div>
    </div>)}
    {advice.some(([,list])=>list?.length) && <Collapse size="small" items={[{key:'checks',label:'编辑参考与核对事项（不随文章发布）',children:
      <div className="writer-notes">{advice.map(([label,list])=>list?.length ? <div key={label}>
        <b>{label}</b>{list.map((s,i)=><p key={i}>{s}</p>)}</div>:null)}</div>}]} />}
    <div className="writer-bottom">
      {stored?.live && <Button danger type="text" disabled={busy} onClick={()=>show('withdraw')}>下架</Button>}
      <Button icon={<SaveOutlined/>} disabled={!valid || busy} onClick={()=>void save('save')}>保存草稿</Button>
      <Button type="primary" icon={<SendOutlined/>} disabled={!valid || busy} onClick={()=>show('publish')}>发布到官网</Button>
    </div>
    <Modal open={!!modal} title={publish?'发布到官网 · 园所动态 / '+categories[value.category]:modal==='withdraw'?'确认下架？':'阅读预览'}
      width={modal==='withdraw'?460:730} onCancel={()=>show(undefined)} footer={modal==='preview'?null:undefined}
      cancelText="返回编辑" okText={publish?'确认发布这一篇':'确认下架'} confirmLoading={busy}
      closable={!busy} keyboard={!busy} mask={{closable:false}} cancelButtonProps={{disabled:busy}}
      okButtonProps={{disabled:publish && !reviewed,danger:modal==='withdraw'}}
      onOk={async()=>{if(await save(publish?'publish':'withdraw'))show(undefined);}}>
      {modal==='withdraw' ? <p>官网将不再展示这篇文章的已发布版本。稿件和版本记录仍会保留。</p> : <>
        <Reading value={value}/>
        {publish && <div className="writer-check">
          {!!value.checks?.length && <><b>发布前请核对</b>{value.checks.map((s,i)=><p key={i}>{s}</p>)}</>}
          <p>只发布当前这一篇{stored?.live?'，替换原文并保留链接':''}。请按发布平台要求标注 AI 辅助创作。</p>
          <Checkbox checked={reviewed} onChange={e=>review(e.target.checked)}>我已核实活动事实、幼儿隐私和图片授权，确认可以公开。</Checkbox>
        </div>}
      </>}
      {failed && <p role="alert" className="writer-error">{failed}</p>}
    </Modal>
  </>;
}

export function Compare({ drafts, close, use }: {drafts:Draft[]; close:()=>void; use:(i:number)=>void}) {
  return <Modal open width={1160} footer={null} title="两稿对照" onCancel={close}>
    <div className="writer-compare">{drafts.map((d,i)=><div key={i}>
      <div className="writer-line"><b>{styles[i]}</b><Button onClick={()=>use(i)}>选用这篇</Button></div>
      <Reading value={d}/>
    </div>)}</div>
  </Modal>;
}
