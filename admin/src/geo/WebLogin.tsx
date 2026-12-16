import { useEffect, useRef, useState } from 'react';
import { Button, Modal } from 'antd';
import { call, labels, type Platform } from './data';

type Command = { action: string; [key: string]: string | number };
type Frame = { state: string; image?: string; width?: number; height?: number; error?: string };
type Point = { x: number; y: number };

export function WebLogin({ token, platform, close }: {
  token: string; platform: Platform; close: (ready: boolean) => void;
}) {
  const [frame, display] = useState<Frame>({ state: 'loading' });
  const send = useRef<(cmd: Command) => void>(() => {});
  const start = useRef<Point | null>(null);
  const finish = useRef(close);
  finish.current = close;

  useEffect(() => {
    const path = 'qa/login/' + platform;
    let live = true, chain = Promise.resolve();
    let timer: ReturnType<typeof setTimeout>;
    send.current = command => {
      clearTimeout(timer);
      chain = chain.then(async () => {
        if (!live) return;
        const status = await call<Frame>(token, path, 'POST', command);
        if (!live) return;
        if (status.state === 'ready') { finish.current(true); return; }
        display(status);
        clearTimeout(timer);
        if (!['offline','idle'].includes(status.state)) {
          timer = setTimeout(() => send.current({ action: 'frame' }), 1300);
        }
      }).catch(() => { if (live) display({ state: 'offline' }); });
    };
    send.current({ action: 'start' });
    return () => {
      live = false;
      clearTimeout(timer);
      void chain.then(() => call(token, path, 'POST', { action: 'close' })).catch(() => {});
    };
  }, [token, platform]);

  function point(e: React.PointerEvent<HTMLImageElement>): Point {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (offset: number, length: number, n: number) =>
      Math.max(0, Math.min(n - 1, Math.floor(offset * n / length)));
    return { x: px(e.clientX - rect.left, rect.width, frame.width!),
      y: px(e.clientY - rect.top, rect.height, frame.height!) };
  }

  return <Modal open width={980} title={'登录' + labels[platform]} onCancel={() => close(false)}
    footer={<><Button onClick={() => send.current({ action: 'refresh' })}>重新加载</Button>
      <Button type="primary" onClick={() => send.current({ action: 'frame' })}>检查登录</Button></>}>
    {frame.image && frame.width && frame.height && <div className="login-screen">
      <img tabIndex={0} alt="平台登录画面" src={frame.image} draggable={false}
        onPointerDown={e => {
          if (e.button !== 0) return;
          e.currentTarget.focus();
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = point(e);
        }}
        onPointerCancel={() => { start.current = null; }}
        onPointerUp={e => {
          const from = start.current, to = point(e);
          if (!from) return;
          start.current = null;
          send.current(Math.hypot(from.x - to.x, from.y - to.y) > 5 ?
            { action: 'drag', ...from, toX: to.x, toY: to.y } : { action: 'click', ...to });
        }}
        onKeyDown={e => {
          if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
          if (e.key.length === 1) { e.preventDefault(); send.current({ action: 'text', text: e.key }); }
          else if (['Enter','Delete','Backspace','ArrowLeft','ArrowRight','Home','End'].includes(e.key)) {
            e.preventDefault(); send.current({ action: 'key', key: e.key });
          }
        }}
        onPaste={e => {
          e.preventDefault();
          const text = e.clipboardData.getData('text/plain');
          if (text.length && text.length <= 128 && !/[\r\n]/.test(text)) send.current({ action: 'text', text });
        }} />
    </div>}
    <div aria-live="polite">{frame.error === 'input_blocked' ? '仅可操作官方登录区域' :
      ({ offline: '登录服务暂时不可用', busy: '浏览器忙，请稍候', idle: '请重新加载登录页',
        loading: '正在打开登录页…' } as Record<string,string>)[frame.state] || '请本人扫码或在画面中完成验证。'}</div>
  </Modal>;
}
