import { useState } from 'react';
import { Button, Popconfirm, Select, Switch } from 'antd';
import { PictureOutlined, PlusOutlined } from '@ant-design/icons';
import type { Admissions, Asset, GuideItem, GuideSchema, InfoKey } from '../../shared/site';
import { BulletinFields, Field, Order, swap } from './fields';
import { picture } from './api';

const domains = ['日常生活', '感官', '语言', '数学', '文化'];
const sample = (id: string) => ['creative-hands', 'hero-classroom', 'learning-blocks'].includes(id);
export default function GuideFields({ page, schema, value, set, images, choose }: {
  page: InfoKey; schema: GuideSchema; value: Admissions; set: (v: Admissions) => void;
  images: Asset[]; choose: (fn: (picture: Asset) => void) => void;
}) {
  const { name, groups } = schema[page];
  const admissions = page === 'admissions';
  const [tab, select] = useState('summary');
  const group = groups.find(g => g.kind === tab);
  const guide = value.guide ?? { demo: false, visible: true, items: [] };
  const items = guide.items;
  const update = (changes: Partial<typeof guide>) => set({ ...value, guide: { ...guide, ...changes } });
  const indices = items.flatMap((entry,i) => entry.kind === tab ? [i] : []);
  const edit = (index: number, patch: Partial<GuideItem>) =>
    update({ items: items.map((item,i) => i === index ? { ...item, ...patch } : item) });
  function add() {
    const domain = domains.find(s => !items.some(i => i.kind === 'domain' && i.values.name === s));
    update({ items: [...items, { kind: tab, values: { name: tab === 'domain' ? (domain || '') : '' }, image: 'none', alt: '' }] });
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.editor .entry-form:last-of-type input')?.focus());
  }
  return <>
    <div className="guide-choice">
      <Select aria-label="编辑内容" value={tab} onChange={select} options={[
        { value: 'summary', label: admissions ? '简章原文' : '标题与简介' },
        ...groups.map(g => ({ value:g.kind, label: g.label + '　' + items.filter(i => i.kind === g.kind).length + ' 项' })),
      ]} />
      {!admissions && <label className="line"><Switch aria-label="展示栏目" checked={guide.visible}
        onChange={visible => update({ visible })} size="small" />{guide.visible ? '展示' : '隐藏'}</label>}
    </div>
    {guide.demo && <div className="example-bar">
      <span>当前含演示资料</span>
      <Popconfirm title="清空本页示例和本次编辑的内容？" description="只重置编辑区，已发布页面保持不变。"
        onConfirm={() => { set({ title:name, paragraphs:[], guide:{visible:guide.visible,demo:false,items:[]} }); select('summary'); }}
        okText="清空本页" cancelText="取消">
        <Button type="link" size="small">清空示例后录入</Button>
      </Popconfirm>
    </div>}
    {!guide.visible && <p className="guide-note">发布后会从官网导航和首页隐藏本栏，保留内容供再次启用。</p>}
    {!group && <div className="fields" key="summary">
    <div className="guide-summary">
      <div className="example-options line spread">
        <span>标注为演示资料</span>
        <Switch aria-label="标注为演示资料" checked={guide.demo} size="small" disabled={guide.demo && items.some(i => sample(i.image))}
          onChange={demo => update({demo})}/>
      </div>
      {guide.demo && items.some(i => sample(i.image)) && <p className="guide-note">替换或移除场景示意图后，才可取消演示标记。</p>}
    </div>
    {admissions ?
      <BulletinFields value={value} set={set}/> :
      <>
        <Field label="页面标题" max={80} value={value.title} onChange={title => set({...value,title})} />
        <p className="hint">第一段也会显示在首页。请在上方选择具体分组，录入图文。留空的项目不会显示。</p>
        {value.paragraphs.map((text,i) => <div className="item" key={i}>
          <div className="line spread"><b>第 {i+1} 段</b>
            <Order index={i} count={value.paragraphs.length} move={step => set({...value,paragraphs: swap(value.paragraphs,i,step)})}
              remove={() => set({...value,paragraphs:value.paragraphs.filter((_,j)=>j!==i)})}/>
          </div>
          <Field label={i ? '正文' : '栏目简介'} rows={3} value={text} max={2000}
            onChange={t => set({...value,paragraphs:value.paragraphs.map((p,j)=>i===j?t:p)})} />
        </div>)}
        <Button type="dashed" block icon={<PlusOutlined />} disabled={value.paragraphs.length>=40}
          onClick={() => set({...value,paragraphs:[...value.paragraphs,'']})}>添加段落</Button>
      </>}
    <div className="group-index">
      {groups.map(g => <button type="button" key={g.kind} onClick={()=>select(g.kind)}>
        <span>{g.label}</span><span>{items.filter(i=>i.kind===g.kind).length} 项　→</span>
      </button>)}
    </div></div>}
    {group && <div className="fields" key={tab}>
      <p className="hint">{tab === 'material' ? '只填材料名称和要求，不上传真实证件。' : tab === 'staff' ? '只登记同意公开的称呼、照片与专业经历。' :
        tab === 'contact' || tab === 'apply' ? '请核对电话、二维码和链接。只接受完整的 HTTPS 地址。' :
        '发布时每项需填写名称，其余内容按实际情况选填。可调整同组内的顺序。'}</p>
      {indices.map((index,position) => {
        const entry = items[index];
        const fields = entry.values;
        const url = sample(entry.image) ? '/examples/' + entry.image + '.jpg' : picture(entry.image, 'hero', images);
        return <section className="item entry-form" key={index}>
          <div className="line spread"><b>{group.label} {position+1}</b>
            <Order count={indices.length} index={position} move={step => update({items:swap(items,index,indices[position+step]-index)})}
              remove={() => update({items:items.filter((_,i)=>i!==index)})} />
          </div>
          {group.fields.map(([key,label,type]) => {
            const change = (text: string) => edit(index,{values:{...fields,[key]:text}});
            return <div key={key}>
              <Field label={label} value={fields[key] || ''} onChange={change} rows={type==='area'?3:undefined}
                max={type==='area'?2000:type==='link'?1024:type==='phone'?32:type==='color'?7:160}
                placeholder={type==='link'?'https://':type==='color'?'如 #15533e，留空沿用默认配色':key==='name'?'发布时必填':undefined}/>
              {type==='color' && <input type="color" aria-label="选择品牌色" value={/^#[0-9a-f]{6}$/i.test(fields[key])?fields[key]:'#15533e'}
                onChange={e=>change(e.target.value)} />}
            </div>;
          })}
          {group.photo && <div className="picture field guide-picture">
            <span>{group.photo}{sample(entry.image) ? '（场景示意）' : ''}</span>
            {url ? <img src={url} alt={entry.alt} /> : entry.image !== 'none' && <p>图片已失效，请更换或移除。</p>}
            <div className="line">
              <Button icon={<PictureOutlined/>} onClick={()=>choose(a=>edit(index,{image:a.id,alt:a.title}))}>{url?'更换图片':'选择图片'}</Button>
              {entry.image!=='none' && <Button type="text" onClick={()=>edit(index,{image:'none',alt:''})}>移除图片</Button>}
            </div>
            {url && <Field label="图片说明" max={100} value={entry.alt} onChange={alt=>edit(index,{alt})}/>}
          </div>}
        </section>;
      })}
      {indices.length < (group.limit ?? 40) && <Button type="dashed" block icon={<PlusOutlined/>} disabled={items.length>=80} onClick={add}>
        添加{group.label}
      </Button>}
    </div>}
  </>;
}
