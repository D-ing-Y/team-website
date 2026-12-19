import { useEffect, useState } from 'react';
import { Dropdown } from 'antd';
import { CheckOutlined, DownOutlined } from '@ant-design/icons';
import siteMark from './site-mark.svg';
import geoMark from './geo-mark.svg';
import './workspace-switch.css';

const spaces = [
  { key: 'site', name: '官网工作台', detail: '编辑页面 · 管理图片 · 发布官网', icon: siteMark, href: '/admin/' },
  { key: 'geo', name: 'GEO 工作台', detail: '检测分析 · 查看引用 · 优化内容', icon: geoMark, href: '/admin/dashboard' },
] as const;

export default function WorkspaceSwitch({ geo = false, disabled = false }: { geo?: boolean; disabled?: boolean }) {
  const current = spaces[geo ? 1 : 0];
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) favicon.href = current.icon;
  }, [current]);

  return <Dropdown trigger={['click']} placement="bottomLeft" disabled={disabled}
    open={open} onOpenChange={setOpen} autoFocus destroyOnHidden
    classNames={{ root: 'workspace-options' }}
    menu={{
      selectable: true, selectedKeys: [current.key],
      items: spaces.map(s => ({
        key: s.key, className: 'workspace-item-' + s.key,
        label: <div className="workspace-choice">
          <img src={s.icon} alt="" />
          <div><strong>{s.name}</strong><small>{s.detail}</small></div>
          {s === current && <CheckOutlined aria-label="当前工作台" />}
        </div>,
      })),
      onClick: ({ key }) => {
        setOpen(false);
        const next = spaces.find(s => s.key === key);
        if (next && next !== current) location.assign(next.href);
      },
    }}>
    <button type="button" className={'workspace-switch is-' + current.key} disabled={disabled}
      aria-label={'切换工作台，当前为' + current.name} aria-haspopup="menu" aria-expanded={open}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); }
      }}>
      <img src={current.icon} alt="" />{current.name}<DownOutlined />
    </button>
  </Dropdown>;
}
