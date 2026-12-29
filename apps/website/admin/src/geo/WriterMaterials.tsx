import { useState } from 'react';
import { Button, Checkbox, Input, Modal, Segmented, Tabs } from 'antd';
import { CloseOutlined, FileAddOutlined, PictureOutlined, UploadOutlined } from '@ant-design/icons';
import type { Asset, WritingInput } from '../../../shared/site';
import { api } from '../api';
import { importText } from './writer-api';
import Recorder from './Recorder';

const fields = {
  plan: { label:'策划案', limit:16000, tip:'粘贴活动方案，或导入 Word 文件。仅有方案时会写成活动预告。' },
  record: { label:'活动记录', limit:12000, tip:'记录活动中发生的事。孩子做了什么？用了哪些材料？老师怎样回应？' },
  notes: { label:'快速记录', limit:4000, tip:'随手记几句话、一个动作，或现场听到的原话。每行一个片段即可。' },
};
type Field = keyof typeof fields;
const picture = (id:string) => '/api/admin/images/' + id;

export function PhotoPicker({ images, selected, change, add, close }: {
  images:Asset[]; selected:string[]; change:(ids:string[])=>void; add:(image:Asset)=>void; close:()=>void;
}) {
  const [tab, setTab] = useState(images.some(a=>a.usable) ? '图片库' : '本地上传');
  const [permission, setPermission] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [picked, setPicked] = useState(()=>selected.filter(id=>images.some(a=>a.id===id && a.usable)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function upload() {
    setBusy(true); setError('');
    const next = [...picked];
    try {
      for (const file of files) {
        const form = new FormData();
        form.append('file',file);
        form.append('title','活动配图 ' + (next.length + 1));
        form.append('permission',permission);
        const asset = await api<Asset>('images','POST',form);
        add(asset); next.push(asset.id);
        setPicked([...next]); setFiles(prev=>prev.slice(1));
      }
      change(next); close();
    } catch (e) { setError(e instanceof Error ? e.message : '上传失败，请重试。'); }
    finally { setBusy(false); }
  }
  const local = tab === '本地上传';
  const valid = !!files.length && files.length + picked.length <= 6 && files.every(f=>f.size<=5*1024*1024);
  return <Modal title="选择活动照片" open onCancel={close} closable={!busy} mask={{closable:false}}
    keyboard={!busy} cancelButtonProps={{disabled:busy}} okText={local?'上传并选用':'确认选用'}
    okButtonProps={{disabled:local && (!valid || !permission.trim()), loading:busy}}
    onOk={()=>local ? void upload() : (change(picked),close())}>
    <Segmented value={tab} disabled={busy} options={['图片库','本地上传']} onChange={setTab}/>
    <p>已选 {picked.length} / 6 张。只选可公开使用的照片，避开姓名牌、名单和证件。</p>
    {selected.some(id=>!images.some(a=>a.id===id && a.usable)) && <p role="alert">部分旧照片已不可用，确认选用时会移除。</p>}
    {local ? <>
      <input type="file" multiple aria-label="选择本地活动照片" disabled={busy} accept="image/jpeg,image/webp,image/png"
        onChange={e=>setFiles(Array.from(e.target.files ?? []))}/>
      <p>支持 JPG、PNG、WebP，单张最多 5 MB。上传后存入官网图片库，发布文章前不会因本次上传而公开。</p>
      {!!files.length && !valid && <p role="alert">请核对照片数量和文件大小。</p>}
      <Input aria-label="图片授权依据" placeholder="本批照片的公开授权依据或内部记录编号" maxLength={160}
        value={permission} onChange={e=>setPermission(e.target.value)} disabled={busy}/>
    </> : <div className="writer-library">
      {images.filter(a=>a.usable).map(asset=>{
        const index = picked.indexOf(asset.id);
        return <button type="button" key={asset.id} aria-pressed={index>=0} disabled={index<0 && picked.length>=6}
          onClick={()=>setPicked(index<0 ? [...picked,asset.id] : picked.filter(id=>id!==asset.id))}>
          <img src={picture(asset.id)} alt="" loading="lazy"/>{index>=0 && <b>{index+1}</b>}{asset.title}
        </button>;
      })}
      {!images.some(a=>a.usable) && <p>暂无可用照片。</p>}
    </div>}
    {error && <p role="alert">{error}</p>}
  </Modal>;
}

export default function Materials({ input, set, open, disabled, submit, again, example }: {
  input:WritingInput; set:(v:Partial<WritingInput>)=>void; open:()=>void; disabled:boolean;
  submit:()=>void; again:boolean; example:()=>void;
}) {
  const [kind, choose] = useState<Field>('record');
  const [error, setError] = useState('');
  const [loading, wait] = useState(false);
  const field = fields[kind];
  const photos = input.images ?? [];
  async function read(file: File) {
    wait(true); setError('');
    try {
      const text = await importText(file);
      const combined = [input[kind],text].filter(Boolean).join('\n');
      if (!text) throw new Error('文件中没有可提取的文字，请粘贴文字或单独添加照片。');
      if (combined.length>field.limit) throw new Error('导入后超过本栏字数上限，请只粘贴需要的段落。');
      set({[kind]:combined});
    } catch(e) { setError(e instanceof Error ? e.message : '读取文件失败。'); }
    finally { wait(false); }
  }
  return <div className="panel writer-materials">
    <div className="writer-line"><h2>活动素材</h2><Button type="link" size="small" onClick={()=>{choose('record');example();}}>填入示例</Button></div>
    <label className="writer-label">活动主题 <em>必填</em>
      <Input maxLength={100} value={input.topic} onChange={e=>set({topic:e.target.value})} placeholder="例如，孩子们的第一场春日市集"/>
    </label>
    <Tabs activeKey={kind} onChange={key=>{choose(key as Field);setError('');}} tabBarGutter={21}
      items={(Object.keys(fields) as Field[]).map(k=>({key:k,disabled:loading,label:<span>{fields[k].label}
        {input[k]?.trim() && <i className="writer-dot" aria-label="已有文字"/>}</span>}))}/>
    <Input.TextArea key={kind} aria-label={field.label} maxLength={field.limit} value={input[kind] ?? ''}
      autoSize={{minRows:6,maxRows:14}} placeholder={field.tip} disabled={loading}
      onChange={e=>set({[kind]:e.target.value})}/>
    <div className="writer-line writer-import">
      <label><UploadOutlined/> 导入文字<input type="file" disabled={loading} aria-label={'导入'+field.label} accept=".docx,.txt,.md"
        onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void read(f);}}/></label>
      <span>{(input[kind]??'').length} / {field.limit}</span>
    </div>
    {error && <p className="writer-error" role="alert">{error}</p>}
    <div className="writer-sub">支持 Word（.docx）、TXT 和 Markdown，导入后可直接修改。</div>
    <div className="writer-rule"/>
    <Recorder text={input.audioEvidence??''} change={audioEvidence=>set({audioEvidence,audioReviewed:false})}
      reviewed={input.audioReviewed} review={audioReviewed=>set({audioReviewed})}/>
    <div className="writer-rule"/>
    <div className="writer-line"><h2>活动照片 <small>选填</small></h2><span>{photos.length} / 6</span></div>
    <div className="writer-thumbs">
      {photos.map((id,i)=><div key={id}><img src={picture(id)} alt={'活动图'+(i+1)}/><b>{i+1}</b>
        <button aria-label={'移除图'+(i+1)} onClick={()=>set({images:photos.filter(p=>p!==id),allowImages:false})}><CloseOutlined/></button></div>)}
      {photos.length<6 && <button type="button" onClick={open}><PictureOutlined/>{photos.length?'添加':'上传或从图片库选择'}</button>}
    </div>
    {!!photos.length && <Checkbox checked={!!input.allowImages} onChange={e=>set({allowImages:e.target.checked})}>确认所选照片可以交给模型分析</Checkbox>}
    <Button className="writer-generate" block type="primary" size="large" onClick={submit} icon={<FileAddOutlined/>}
      disabled={disabled || loading || !input.topic.trim() || (!!input.audioEvidence?.trim()&&!input.audioReviewed) || (!!photos.length&&!input.allowImages)}>{again?'重新生成两篇':'生成两篇推文'}</Button>
    <div className="writer-sub">三个标签下的文字会一起使用。只填主题也能生成教育随笔。请勿填写幼儿姓名和家庭信息。</div>
  </div>;
}
