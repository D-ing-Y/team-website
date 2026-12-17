import { useEffect, useState } from 'react';
import { Alert, Button, Empty, Modal, Popconfirm } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { Asset } from '../../shared/site';
import { api } from './api';
import { Field, type Slot } from './fields';

export default function Library({ slot, images, update, choose, close, fail }: {
  slot: Slot | 'all' | 'entry'; images: Asset[]; update: (next: Asset[]) => void;
  choose: (image: Asset) => void; close: () => void; fail: (e: unknown) => void;
}) {
  const [add, setAdd] = useState(!images.length);
  const [file, setFile] = useState<File>();
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [permission, setPermission] = useState('');
  const [until, setUntil] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!file) { setUrl(''); return; }
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await operation(); }
    catch (error) {
      fail(error);
      setError(error instanceof Error ? error.message : '请稍后重试。');
    } finally { setBusy(false); }
  }

  function upload() {
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    form.append('title', title);
    form.append('permission', permission);
    if (until) form.append('until', until);
    void run(async () => {
      const image = await api<Asset>('images', 'POST', form);
      update([image, ...images]);
      if (slot !== 'all') choose(image);
      setFile(undefined);
      setPermission('');
      setTitle('');
      setUntil('');
      setAdd(false);
    });
  }

  function withdraw(image: Asset) {
    return run(async () => {
      await api('images/' + image.id, 'DELETE');
      update(images.map(item => item.id !== image.id ? item :
        { ...item, usable: false, withdrawnAt: new Date().toISOString() }));
    });
  }

  return <Modal title={add ? '上传图片' : slot === 'all' ? '图片库' : slot === 'entry' ? '选择栏目图片' : slot === 'hero' ? '选择首页主图' : '选择园徽'}
    open width={680} footer={null} mask={{ closable: false }} onCancel={busy ? undefined : close}>
    {error && <Alert showIcon type="error" title={error} />}
    {add ? <div className="upload fields">
      <label className="upload-area">
        {url ? <img src={url} alt="待上传图片" /> : <><PlusOutlined /><b>选择本机图片</b></>}
        <span>{file?.name || 'JPG、PNG、WebP，最大 5 MB'}</span>
        <input aria-label="选择本机图片" type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (f.size > 5 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
            setFile(undefined); setError('请选择不超过 5 MB 的 JPG、PNG 或 WebP 图片。'); return;
          }
          setError('');
          setTitle(f.name.replace(/\.[^.]+$/, '').slice(0, 80));
          setFile(f);
        }} />
      </label>
      <Field label="图片名称" value={title} max={80} onChange={setTitle} />
      <Field label="公开使用授权依据" placeholder="如园方授权记录编号，请勿填写幼儿姓名" value={permission}
        max={160} onChange={setPermission} />
      <label className="field"><span>允许使用至（选填，含当日）</span>
        <input type="date" value={until} onChange={e => setUntil(e.target.value)} /></label>
      <p className="hint">仅上传已获准公开的素材。选用并发布对应页面后才对外展示。教师照片需本人同意，请勿上传儿童或家庭证件。</p>
      <div className="line spread">
        <Button disabled={busy} onClick={() => { setAdd(false); setError(''); }}>返回图片库</Button>
        <Button type="primary" loading={busy} disabled={!file || !title.trim() || !permission.trim()} onClick={upload}>
          {slot === 'all' ? '上传到图片库' : '上传并选用'}
        </Button>
      </div>
    </div> : <>
      <div className="line spread library-bar"><span>共 {images.length} 张，{images.filter(i => i.usable).length} 张可用</span>
        <Button type="primary" disabled={busy} icon={<PlusOutlined />} onClick={() => setAdd(true)}>上传图片</Button>
      </div>
      {!images.length && <Empty description="图片库里还没有素材" />}
      <div className="gallery">
        {images.map(img => <article key={img.id}>
          {img.usable ? <img alt={img.title} loading="lazy" src={'/api/admin/images/' + img.id} /> :
            <div className="no-image">{img.withdrawnAt ? '已撤回' : '授权已失效'}</div>}
          <b>{img.title}</b>
          {img.usable && img.validUntil && <span>有效至 {new Date(+new Date(img.validUntil) - 1)
            .toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}</span>}
          <div className="line spread">
            {slot !== 'all' && img.usable && <Button size="small" type="primary" disabled={busy} onClick={() => choose(img)}>选用</Button>}
            {img.usable && <Popconfirm title="立即撤回这张图片的公开授权？"
              description="所有版本将停止展示这张图。重新使用须重新上传并登记授权。"
              okText="确认撤回" cancelText="取消" onConfirm={() => withdraw(img)}>
              <Button type="text" size="small" danger disabled={busy}>撤回授权</Button>
            </Popconfirm>}
          </div>
        </article>)}
      </div>
    </>}
  </Modal>;
}
