import { useState } from 'react';
import { Button, Collapse, Drawer, Progress, Tag } from 'antd';
import { RightOutlined } from '@ant-design/icons';
import type { FactItem, FactReport } from '../../../shared/facts';
import { labels, pct } from './data';
import { PlatformIcon } from './Shared';
import { EvidenceList } from './Insights';

const states = {
  matched: ['已匹配', 'success'],
  review: ['待核对', 'warning'],
  missing: ['缺少资料', 'default'],
} as const;

export function FactPanel({ facts }: { facts: FactReport }) {
  const [open, setOpen] = useState<FactItem>();
  const [all, showAll] = useState(false);
  const { score, comparable, matched, items } = facts;
  const gaps = items.filter(item => item.claims.some(c => c.status !== 'matched'));
  const visible = all ? items : gaps;
  return <section className="panel facts-panel">
    <div className="facts-copy">
      <h2>AI 理解程度</h2>
      <p>用官网已发布的园所资料核对 AI 表述</p>
      <div className="facts-meter">
        <Progress type="circle" size={82} percent={score ?? 0} strokeWidth={9}
          strokeColor="#3864fa" format={() => score === null ? '—' : pct(score)} />
        <div><strong>{score === null ? '暂无可比信息' : matched + ' / ' + comparable + ' 项匹配'}</strong>
          <p>每条回答按信息点核对，官网缺少资料的项目不计入匹配率。</p>
        </div>
      </div>
    </div>
    <div className="facts-details">
      <div className="facts-heading">
        <h2>{all ? '全部信息点' : '信息差列表'}</h2><span>{visible.length} 项</span>
        {items.length > gaps.length && <Button size="small" type="link" onClick={() => showAll(!all)}>
          {all ? '只看信息差' : '查看全部'}</Button>}
      </div>
      {!visible.length ? <div className="facts-empty">
        {items.length ? '已核对的信息点均与官网资料匹配。' : '当前回答未明确说明本园的电话、地址、创办年份、教育理念或托育服务。'}
      </div> : visible.map(item => {
        const rows = item.claims.filter(c => all || c.status !== 'matched');
        return <button type="button" className="fact-row" key={item.label} onClick={() => setOpen(item)}>
          <strong>{item.label}</strong>
          <span>{[...new Set(rows.map(c => c.platform))].map(p =>
            <span title={labels[p]} key={p}><PlatformIcon platform={p} /></span>)}</span>
          <span>{rows.length} 次</span><RightOutlined />
        </button>;
      })}
    </div>
    <Drawer open={!!open} onClose={() => setOpen(undefined)} title={open?.label} size={560}>
      {open && <div className="facts-drawer">
        <h3>官网已发布资料</h3>
        {open.official.length ? open.official.map(value => <p key={value}>{value}</p>) : <p>暂无对应资料，请到
          <a href="/admin/" target="_blank" rel="noreferrer">官网后台</a>核对或补充。</p>}
        <h3>各平台表述 · {open.claims.length} 条</h3>
        <p>按规则匹配，措辞差异也可能需要核对。展开查看 AI 原话。</p>
        <Collapse accordion items={open.claims.map(c => ({
          key: c.id,
          label: <div className="fact-claim">
            <span><PlatformIcon platform={c.platform} /> {labels[c.platform]} · {c.day}
              <Tag color={states[c.status][1]}>{states[c.status][0]}</Tag></span>
            <strong>{c.excerpt}</strong><small>{c.question}</small>
          </div>,
          children: <EvidenceList ids={[c.id]} />,
        }))} />
      </div>}
    </Drawer>
  </section>;
}
