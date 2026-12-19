import { Button, Checkbox, Popover } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import { labels, platforms, type Platform } from './data';
import { PlatformIcon } from './Shared';
import './platformPicker.css';

export function PlatformPicker({ selected, change }: { selected: Platform[]; change: (p: Platform[]) => void }) {
  const all = selected.length === platforms.length;
  return <Popover trigger="click" placement="bottomLeft" content={<div className="mention-picker">
    <Checkbox checked={all} indeterminate={!all} onChange={() => change(platforms)}>全部平台</Checkbox>
    {platforms.map(p => <Checkbox key={p} checked={selected.includes(p)}
      disabled={selected.length === 1 && selected[0] === p}
      onChange={e => change(platforms.filter(key => key === p ? e.target.checked : selected.includes(key)))}>
      <PlatformIcon platform={p} /> {labels[p]}
    </Checkbox>)}
  </div>}>
    <Button aria-label="筛选 AI 平台" className="mention-picker-button">
      <span>{selected.map(p => <PlatformIcon key={p} platform={p} />)}</span>
      {selected.length === 1 ? labels[selected[0]] : selected.length + ' 个平台'} <DownOutlined />
    </Button>
  </Popover>;
}
