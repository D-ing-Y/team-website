import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Drawer, Empty, Modal, Segmented, Skeleton, Spin, Tabs } from 'antd';
import { FileTextOutlined, FolderOpenOutlined, PlusOutlined, ReadOutlined, SwapOutlined } from '@ant-design/icons';
import type { StoryRecord, WriterDesk, WritingDraft, WritingInput } from '../../../shared/site';
import { time } from '../api';
import { categories, copyOf, split, styles, writerApi } from './writer-api';
import Materials, { PhotoPicker } from './WriterMaterials';
import DraftPanel, { Compare, type Draft, type SaveAction } from './WriterDraft';
import './writer.css';
import Classroom from './Classroom';
import './classroom.css';

const example = {
  topic:'一壶水，两个杯子',
  record:'老师在木托盘上放了两只透明杯子，示范了一次倒水。一个孩子拿起水壶，水洒到了托盘上。他先把水壶放回去，取来一块布擦干。第二次，他用另一只手扶住壶底，慢慢地把水倒进杯子。结束时，他把托盘放回架子。',
};
const blank = {topic:''};
const errorText = (e:unknown) => e instanceof Error ? e.message : '暂时无法处理，请稍后重试。';

function Samples() {
  return <div className="writer-examples">
    <div className="writer-line"><h2>同一场活动，两种写法</h2><span>写法示例</span></div>
    <section>
      <b><ReadOutlined/> {styles[0]}</b>
      <h3>水洒了，为什么先让孩子自己擦？</h3>
      <p>倒水时，托盘边上放着一块小布。水洒出来，孩子可以放下水壶，拿起布把水擦干，再试一次。</p>
      <p>这块布让孩子有机会把一件事从头做到尾。家里也可以给小水壶配一块孩子拿得到的抹布。</p>
    </section>
    <section>
      <b><FileTextOutlined/> {styles[1]}</b>
      <h3>一壶水，两个杯子，一块布</h3>
      <p>水从杯沿溜了出去。<br/>小手放下了壶。<br/>这一次，他先去拿了那块布。</p>
      <p>不妨把目光多停留一会儿。第二次端起壶的时候，他的另一只手，轻轻扶住了壶底。</p>
    </section>
    <div className="writer-sub">生成后可对照两篇全文，选用一篇再修改。只有确认发布的版本会出现在官网。</div>
  </div>;
}

export default function Writer() {
  const [mode,setMode]=useState(()=>new URLSearchParams(location.search).get('mode')==='classroom'?'classroom':'activity');
  const [opened,setOpened]=useState(mode==='classroom');
  return <div className="writer">
    <div className="writer-line writer-head">
      <h1>内容优化</h1>
      <Segmented value={mode} options={[{label:'活动记录',value:'activity',icon:<FileTextOutlined/>},
        {label:'课堂记录',value:'classroom',icon:<ReadOutlined/>}]} onChange={value=>{
        setMode(value);
        if(value==='classroom')setOpened(true);
        document.querySelectorAll<HTMLAudioElement>('.recording audio').forEach(a=>a.pause());
        const url=new URL(location.href);
        if(value==='classroom')url.searchParams.set('mode',value);else url.searchParams.delete('mode');
        history.replaceState(history.state,'',url);
      }}/>
    </div>
    <div hidden={mode!=='activity'}><ActivityWriter/></div>
    {opened&&<div hidden={mode!=='classroom'}><Classroom/></div>}
  </div>;
}

function ActivityWriter() {
  const [dialog,context] = Modal.useModal();
  const [desk,setDesk] = useState<WriterDesk>();
  const [input,setInput] = useState<WritingInput>(blank);
  const [drafts,setDrafts] = useState<Draft[]>([]);
  const [active,select] = useState(0);
  const [record,setRecord] = useState<StoryRecord>();
  const [id,setId] = useState<string>(()=>crypto.randomUUID());
  const [busy,setBusy] = useState<''|'generate'|'save'|'desk'>('desk');
  const [error,setError] = useState('');
  const [hint,setHint] = useState('');
  const [show,setShow] = useState<'images'|'photos'|'compare'|'desk'>();
  const [page,setPage] = useState(1);
  const [edited,setEdited] = useState(false);
  const [source,setSource] = useState('');
  const result = useRef<HTMLDivElement>(null);
  const item = drafts[active];
  const waiting = busy==='generate';
  const stale = !!source && source!==JSON.stringify(input);
  const differs = record && item && JSON.stringify(copyOf(item))!==JSON.stringify(copyOf(record.value));
  const pending = edited || !!differs || (!!input.topic && !record) || (!!drafts.length && !record);
  useEffect(()=>{
    if(!pending) return;
    const before=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};
    window.addEventListener('beforeunload',before);
    return ()=>window.removeEventListener('beforeunload',before);
  },[pending]);

  async function refresh(n=1) {
    setBusy('desk'); setError('');
    try { setDesk(await writerApi<WriterDesk>('?page='+n));setPage(n); }
    catch(e){setError(errorText(e));}
    finally{setBusy('');}
  }
  useEffect(()=>{void refresh();},[]);
  function focus() {
    if (window.matchMedia('(max-width: 900px)').matches) requestAnimationFrame(()=>result.current?.scrollIntoView());
  }
  function confirm(title:string,fn:()=>void,necessary:boolean) {
    if (!necessary) return fn();
    dialog.confirm({title,content:'未保存的输入和候选稿会离开编辑区，已保存的稿件不受影响。',okText:'继续',cancelText:'取消',onOk:fn});
  }
  function change(next:Partial<WritingInput>) {
    setInput(old=>({...old,...next}));setHint('');setEdited(true);
  }
  function reset(doc?:StoryRecord, sample=false) {
    setShow(undefined);setSource('');setError('');setHint('');
    setRecord(doc);setId(doc?.id ?? crypto.randomUUID());setEdited(false);
    setInput(sample?example:blank);setDrafts(doc?[doc.value]:[]);select(0);
    if(doc)focus();
  }
  async function generate() {
    if (busy || !input.topic.trim()) return;
    setBusy('generate');setHint('');setError('');focus();
    try {
      const data=await writerApi<{drafts:WritingDraft[]}>('/generate',input);
      setSource(JSON.stringify(input));setDrafts(data.drafts);select(0);setEdited(true);
      if(record) setHint('当前正在改写已有稿件。发布后将更新这篇文章，新增活动请点「新建」。');
      focus();
    } catch(e){setError(errorText(e));}
    finally{setBusy('');}
  }
  function update(patch:Partial<Draft>){
    setDrafts(old=>old.map((d,i)=>i===active?{...d,...patch}:d));setEdited(true);setHint('');setError('');
  }
  async function save(action:SaveAction){
    if(busy || !item)return false;
    setBusy('save');setHint('');setError('');
    try {
      const doc=await writerApi<StoryRecord>('/articles/'+id,{
        action,base:record?.version??0,live:record?.live??null,
        reviewed:action==='publish',value:action==='withdraw'?undefined:copyOf(item),
      });
      setRecord(doc);
      if(action!=='withdraw'){
        setEdited(false);
        setDrafts(old=>old.map((d,i)=>i===active?{...d,...doc.value}:d));
      }
      setHint(action==='publish'?'已发布到官网「园所动态」。':action==='save'?'已保存当前稿。未选稿和原始素材仅保留在本页。':'已从官网下架，稿件仍在稿件箱。');
      return true;
    } catch(e){setError(errorText(e));return false;}
    finally{setBusy('');}
  }
  async function copy() {
    if(!item)return;
    const body=split(item.body).map((text,i)=>[text,...item.photos.filter(p=>p.after===i+1)
      .map(p=>'【配图 '+(item.photos.indexOf(p)+1)+'】'+p.caption)].join('\n')).join('\n\n');
    try { await navigator.clipboard.writeText(item.title+'\n\n'+body);setHint('已复制标题、正文和图注，照片需另行插入。'); }
    catch {setError('浏览器未允许复制，请在预览中选择正文后复制。');}
  }

  if(!desk) return busy ? <Skeleton active/> : <Alert type="error" title={error}
    action={<Button onClick={()=>void refresh()}>重试</Button>}/>;
  return <div>
    {context}
    <div className="writer-line writer-head">
      <span className="writer-grow">根据活动素材撰写家长解读稿和公众号纪实稿</span>
      {!item&&<Button disabled={!!busy} onClick={()=>{
        setDrafts([{category:'review',title:input.topic,summary:'',body:'',photos:[]}]);setEdited(true);focus();
      }}>手动写稿</Button>}
      <Button disabled={!!busy} icon={<PlusOutlined/>} onClick={()=>confirm('新建一篇活动推文？',()=>reset(),pending)}>新建</Button>
      <Button disabled={!!busy} icon={<FolderOpenOutlined/>} onClick={()=>{setShow('desk');void refresh();}}>稿件箱</Button>
    </div>
    {!desk.ready && <Alert type="info" showIcon title="写作服务尚未配置，可手动写稿或维护已有文章。"/>}
    <div className="writer-grid">
      <div inert={!!busy}>
        <Materials key={id} input={input} set={change} disabled={!desk.ready || !!busy} open={()=>setShow('images')}
          again={!!drafts.length} example={()=>confirm('使用一份虚构活动记录？',()=>reset(undefined,true),pending || !!record)}
          submit={()=>confirm('根据当前素材重新生成两篇？',()=>void generate(),!!drafts.length)}/>
      </div>
      <div className="panel writer-result" ref={result} aria-live="polite">
        {error && <Alert showIcon type="error" title={error} closable={{onClose:()=>setError('')}}/>}
        {hint && <Alert showIcon type="success" title={hint} closable={{onClose:()=>setHint('')}}/>}
        {record && <div className="writer-line writer-version">
          <span>稿件箱 · 第 {record.version} 版　{!record.live?'草稿':record.version===record.live?'已发布':'有新草稿'}</span>
          {record.live && <a href={'/activities/'+record.id} target="_blank" rel="noreferrer">查看官网文章 ↗</a>}
        </div>}
        {waiting ? <div className="writer-wait"><Spin size="large"/><h2>正在写两篇推文</h2><p>正在整理素材、撰写正文与配图说明，请保留此页面。</p></div> :
          item ? <>
            {differs && <p className="writer-sub">当前稿尚未保存。两篇候选稿共用一个官网链接，保存或发布会更新同一篇文章。</p>}
            {stale && <Alert type="warning" title="素材已修改，现有稿件仍基于上次的内容。"/>}
            {drafts.length===2 && <div className="writer-line writer-choose">
              <Tabs activeKey={String(active)} onChange={k=>{select(Number(k));setError('');setHint('');}}
                items={styles.map((label,i)=>({label,key:String(i),disabled:!!busy}))}/>
              <Button type="link" icon={<SwapOutlined/>} disabled={!!busy} onClick={()=>setShow('compare')}>两稿对照</Button>
            </div>}
            <div inert={!!busy}><DraftPanel key={active+'-'+id} value={item} update={update} stored={record}
              busy={!!busy} failed={error} dismiss={()=>setError('')} save={save} copy={()=>void copy()} add={()=>setShow('photos')}/></div>
          </> : <Samples/>}
      </div>
    </div>
    {(show==='photos'||show==='images') && <PhotoPicker images={desk.images} selected={show==='images'?input.images??[]:item.photos.map(p=>p.id)}
      close={()=>setShow(undefined)} add={asset=>setDesk(old=>old && {...old,images:[asset,...old.images]})}
      change={ids=>{
        if(show==='images') change({images:ids,allowImages:false});
        else update({photos:ids.map(id=>item.photos.find(p=>p.id===id)??{id,caption:'',alt:'',after:Math.max(1,split(item.body).length)})});
      }}/>}
    {show==='compare' && <Compare drafts={drafts} close={()=>setShow(undefined)} use={i=>{select(i);setShow(undefined);setHint('');}}/>}
    <Drawer title="稿件箱" open={show==='desk'} onClose={()=>setShow(undefined)} size={460}>
      {error && <Alert type="error" title={error}/>}
      {busy==='desk'? <Skeleton active/> : <>
        {!desk.articles.length && <Empty description="还没有保存的稿件"/>}
        {desk.articles.map(d=><section className="writer-record" key={d.id}>
          <small>{categories[d.value.category]}　{time(d.updated)}　{d.live===d.version?'已发布':d.live?'线上有旧版':'草稿'}</small>
          <h3>{d.value.title}</h3>
          <Button size="small" onClick={()=>confirm('打开这篇稿件？',()=>reset(d),pending)}>继续编辑</Button>
          {!!d.live && <Button size="small" type="link" target="_blank" href={'/activities/'+d.id}>查看官网</Button>}
        </section>)}
        {(page>1||desk.more) && <div className="writer-line">
          <Button disabled={page<=1} onClick={()=>void refresh(page-1)}>上一页</Button>
          <span>第 {page} 页</span><Button disabled={!desk.more} onClick={()=>void refresh(page+1)}>下一页</Button></div>}
      </>}
    </Drawer>
  </div>;
}
