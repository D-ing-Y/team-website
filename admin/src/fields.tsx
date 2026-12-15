import { useState } from 'react';
import { Button, Input, Popconfirm, Radio, Select, Switch, Tooltip } from 'antd';
import {
  ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PictureOutlined, PlusOutlined, UndoOutlined,
} from '@ant-design/icons';
import type { Admissions, Asset, Home } from '../../shared/site';
import { picture } from './api';

type TextField = {
  label: string; value: string; onChange: (v: string) => void; max: number;
  rows?: number; placeholder?: string;
};

export function Field({ label, value, onChange, max, rows, placeholder }: TextField) {
  const props = { value, maxLength: max, placeholder, 'aria-label': label,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  return (
    <label className="field">
      <span>{label}</span>
      {rows ? <Input.TextArea {...props} autoSize={{ minRows: rows, maxRows: 14 }} showCount /> :
        <Input {...props} />}
    </label>
  );
}

type Actions = { index: number; count: number; move: (step: number) => void; remove: () => void };

function Order({ index, count, move, remove }: Actions) {
  return <div className="line controls">
    <Tooltip title="上移"><Button disabled={!index} type="text" aria-label="上移"
      icon={<ArrowUpOutlined />} onClick={() => move(-1)} /></Tooltip>
    <Tooltip title="下移"><Button disabled={index === count - 1} type="text" aria-label="下移"
      icon={<ArrowDownOutlined />} onClick={() => move(1)} /></Tooltip>
    <Popconfirm title="从本次编辑中移除这一项？" onConfirm={remove} okText="移除" cancelText="取消">
      <Button type="text" danger aria-label="移除" icon={<DeleteOutlined />} />
    </Popconfirm>
  </div>;
}

function swap<T>(list: T[], i: number, step: number) {
  const copy = list.slice();
  [copy[i], copy[i + step]] = [copy[i + step], copy[i]];
  return copy;
}

export type Slot = 'hero' | 'logo';
type Props = {
  home: Home; set: (change: Partial<Home>) => void; images: Asset[];
  choose: (slot: Slot) => void;
};

function PictureField({ home, images, choose, set, slot }: Props & { slot: Slot }) {
  const current = home[slot];
  const url = picture(current, slot, images);
  const label = slot === 'hero' ? '首页主图' : '园徽';
  return <div className={'picture field ' + slot}>
    <span>{label}</span>
    {url ? <img src={url} alt={label} style={{ objectPosition: 'center ' + home.position }} /> :
      <div className="no-image">{current === 'none' ? '已隐藏图片' : '图片已失效，请更换或移除'}</div>}
    <div className="line">
      <Button icon={<PictureOutlined />} onClick={() => choose(slot)}>{url ? '更换图片' : '选择图片'}</Button>
      {current !== 'default' && <Button type="text" icon={<UndoOutlined />}
        onClick={() => set({ [slot]: 'default' })}>恢复默认</Button>}
      {current !== 'none' && <Button type="text" onClick={() => set({ [slot]: 'none' })}>不显示</Button>}
    </div>
  </div>;
}

const tabs = ['首页主图', '园所信息', '入园问答', '导航与页脚'];

export function HomeFields(props: Props) {
  const { home: h, set } = props;
  const [tab, setTab] = useState(tabs[0]);
  const qs = h.questions;
  const changeQuestion = (i: number, partial: Partial<Home['questions'][number]>) =>
    set({ questions: qs.map((q, index) => i === index ? { ...q, ...partial } : q) });
  const text = (key: Exclude<keyof Home, 'faqFirst' | 'questions'>, label: string, max: number, rows?: number, placeholder?: string) =>
    <Field label={label} value={h[key]} onChange={v => set({ [key]: v })} max={max} rows={rows} placeholder={placeholder} />;
  return <>
    <nav className="subnav" aria-label="首页编辑区域">
      {tabs.map(t => <button type="button" key={t} aria-pressed={t === tab} onClick={() => setTab(t)}>{t}</button>)}
    </nav>
    <div className="fields" key={tab}>
      {tab === '首页主图' && <>
        <PictureField {...props} slot="hero" />
        {h.hero !== 'default' && h.hero !== 'none' && <div className="line spread">
          <span>裁切时保留</span>
          <Radio.Group value={h.position} onChange={e => set({ position: e.target.value })}
            optionType="button" options={[{ label: '顶部', value: 'top' }, { label: '居中', value: 'center' }, { label: '底部', value: 'bottom' }]} />
        </div>}
        <div className="pair">
          {text('headline', '主标题', 12)}
          {text('accent', '第二行', 12, undefined, '留空只显示一行')}
        </div>
        <div className="pair">
          {text('action', '按钮文字', 16, undefined, '留空隐藏按钮')}
          <div className="field"><span>点击后前往</span>
            <Select value={h.target} aria-label="点击后前往" onChange={target => set({ target })}
              options={[{ label: '招生简章', value: '/admissions' }, { label: '入园问答', value: '/#questions', disabled: !qs.length }]} />
          </div>
        </div>
        {h.hero !== 'none' && text('heroAlt', '图片说明', 100, undefined, '描述画面，方便使用读屏软件的家长')}
      </>}
      {tab === '园所信息' && <>
        {text('name', '幼儿园名称', 40)}
        {text('description', '网站简介', 180, 3, '用一两句话向家长介绍园所')}
        <p className="hint">名称会出现在页头、页脚和浏览器标题中。网站简介可供搜索引擎读取。</p>
        <PictureField {...props} slot="logo" />
        {text('badge', '页头标记', 12, undefined, '留空不显示')}
        <p className="hint">演示期间请保留标记，正式发布前请逐项核实图文与页脚说明。</p>
      </>}
      {tab === '入园问答' && <>
        {text('navQuestions', '栏目与导航标题', 10)}
        <div className="line spread"><span>把问答排在招生简章前面</span>
          <Switch aria-label="优先展示问答" checked={h.faqFirst} onChange={faqFirst => set({ faqFirst })} /></div>
        {qs.map((q, i) => <section className="item" key={i}>
          <div className="line spread"><b>问答 {i + 1}</b>
            <Order index={i} count={qs.length} move={step => set({ questions: swap(qs, i, step) })}
              remove={() => set({ questions: qs.filter((_, j) => i !== j), ...(qs.length === 1 ? { target: '/admissions' } : {}) })} />
          </div>
          <Field label="问题" value={q.question} max={80} onChange={question => changeQuestion(i, { question })} />
          <Field label="回答" value={q.answer} max={800} rows={3} onChange={answer => changeQuestion(i, { answer })} />
        </section>)}
        {!qs.length && <p className="hint">留空将隐藏问答栏目与导航链接。</p>}
        <Button block type="dashed" icon={<PlusOutlined />} disabled={qs.length >= 20}
          onClick={() => set({ questions: [...qs, { question: '', answer: '' }] })}>添加问答</Button>
      </>}
      {tab === '导航与页脚' && <>
        <div className="pair">{text('navHome', '首页导航', 8)}{text('navAdmissions', '招生导航', 10)}</div>
        {text('navQuestions', '问答导航与标题', 10)}
        {text('readMore', '招生摘要下方的链接文字', 12)}
        {text('footer', '页脚说明', 300, 4, '可填写园址、联系电话、办公时间等')}
        <p className="hint">页头和页脚会同时更新到招生详情页。招生内容请在上方「招生简章」中编辑。</p>
      </>}
    </div>
  </>;
}

export function BulletinFields({ value, set }: {
  value: Admissions; set: (data: Admissions) => void;
}) {
  const { paragraphs } = value;
  function update(next: string[]) { set({ ...value, paragraphs: next }); }
  return <div className="fields">
    <Field label="简章标题" value={value.title} max={80} onChange={title => set({ ...value, title })} />
    <p className="hint">前两段将作为首页摘要，详情页显示全文。发布日期由系统在发布时填写。</p>
    {paragraphs.map((p, i) => <section className="item" key={i}>
      <div className="line spread"><b>第 {i + 1} 段{i < 2 && <small>首页摘要</small>}</b>
        <Order index={i} count={paragraphs.length} move={step => update(swap(paragraphs, i, step))}
          remove={() => update(paragraphs.filter((_, j) => i !== j))} />
      </div>
      <Field label="正文" rows={4} max={2000} value={p}
        onChange={text => update(paragraphs.map((item, j) => i === j ? text : item))} />
    </section>)}
    <Button type="dashed" block icon={<PlusOutlined />} disabled={paragraphs.length >= 40}
      onClick={() => update([...paragraphs, ''])}>添加段落</Button>
  </div>;
}
