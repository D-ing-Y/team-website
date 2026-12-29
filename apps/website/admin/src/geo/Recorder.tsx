import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Input } from 'antd';
import { AudioOutlined, CloseOutlined, UploadOutlined } from '@ant-design/icons';
import { importText } from './writer-api';

type Recording = {file:File; url:string};
type Props = {
  text:string; change:(text:string)=>void;
  reviewed?:boolean; review?:(value:boolean)=>void;
  // 接入时由调用者提供授权上传函数，返回可人工校对的逐行文本。
  transcribe?:(files:File[])=>Promise<string>;
};

export default function Recorder({text,change,reviewed,review,transcribe}:Props) {
  const [files,setFiles]=useState<Recording[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const urls=useRef(new Set<string>());
  const limit=review?8000:30000;
  useEffect(()=>{
    const active=urls.current;
    return ()=>{active.forEach(url=>URL.revokeObjectURL(url));active.clear();};
  },[]);
  function add(list:File[]){
    setError('');
    if(list.length+files.length>6)return setError('一次最多选择 6 段录音。');
    if(list.some(f=>!f.size||!/\.(mp3|m4a|aac|wav|ogg|webm|flac)$/i.test(f.name)))return setError('请选择非空的 MP3、WAV、M4A、AAC、OGG、WebM 或 FLAC 录音。');
    setFiles([...files,...list.map(file=>{
      const url=URL.createObjectURL(file);
      urls.current.add(url);
      return {url,file};
    })]);
  }
  function remove(url:string){
    URL.revokeObjectURL(url);urls.current.delete(url);
    setFiles(files.filter(f=>f.url!==url));
  }
  async function append(load:()=>Promise<string>){
    setBusy(true);setError('');
    try{
      const result=(await load()).trim();
      const next=[text,result].filter(Boolean).join('\n');
      if(!result||next.length>limit)throw new Error('转写内容为空或超出字数限制，请粘贴需要的部分。');
      change(next);
    }catch(e){setError(e instanceof Error?e.message:'无法读取转写。');}
    finally{setBusy(false);}
  }
  return <div className="recording">
    <div className="writer-line"><h2><AudioOutlined/> 录音豆 <small>{review?'选填':'课堂录音'}</small></h2>
      <span>{transcribe?'可转写':'语音转写待接入'}</span>
    </div>
    <div className="writer-import writer-line">
      <label><UploadOutlined/> 选择录音文件<input type="file" multiple aria-label="选择录音文件" disabled={busy}
        accept=".mp3,.wav,.m4a,.aac,.ogg,.webm,.flac" onChange={e=>{add(Array.from(e.target.files??[]));e.target.value='';}}/></label>
      <Button size="small" disabled={!transcribe||!files.length||busy}
        onClick={()=>transcribe&&void append(()=>transcribe(files.map(f=>f.file)))}>转为文字</Button>
    </div>
    <p className="writer-sub">{transcribe?'核对授权后再转写。':'目前录音仅在本机试听，不上传、不随草稿保存。可粘贴或导入已有转写。'}</p>
    {files.map(({file,url})=><div key={url} className="recording-file">
      <div className="writer-line"><span>{file.name}</span>
        <Button type="text" size="small" icon={<CloseOutlined/>} aria-label={'移除'+file.name} disabled={busy} onClick={()=>remove(url)}/></div>
      <audio src={url} controls preload="metadata" onError={()=>setError('浏览器无法试听该文件，请检查格式或换用 MP3、WAV。')}/>
    </div>)}
    <Input.TextArea aria-label={review?'活动录音转写':'课堂录音转写'} autoSize={{minRows:review?3:6,maxRows:12}} maxLength={limit}
      placeholder={review?'填写已脱敏的现场原话或活动片段。留空时使用原有活动素材。':'每行一个片段，例如\n老师：小禾，你刚才扶住了壶底。\n小禾：我想慢慢倒。\n观察：小禾把水壶放回托盘。'}
      value={text} disabled={busy} onChange={e=>change(e.target.value)}/>
    <div className="writer-line writer-import">
      <label><UploadOutlined/> 导入转写文字<input aria-label="导入转写文字" disabled={busy} type="file" accept=".docx,.txt,.md"
        onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void append(()=>importText(f));}}/></label>
      <span>{text.length} / {limit}</span>
    </div>
    {error&&<p role="alert" className="writer-error">{error}</p>}
    {review&&!!text.trim()&&<>
      <Checkbox checked={!!reviewed} onChange={e=>review(e.target.checked)}>我已校对并脱敏，允许将文字作为活动佐证交给模型</Checkbox>
      <p className="writer-sub">{reviewed?'两篇稿件将同时参考书面记录和录音佐证。':'请先确认转写，或清空转写后按原方式生成。'}</p>
    </>}
  </div>;
}
