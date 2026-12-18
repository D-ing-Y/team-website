import { unzipSync } from 'fflate';
import type { Story } from '../../../shared/site';

export const categories = { review:'活动回顾', notice:'活动预告', insight:'教育随笔' };
export const styles = ['家长解读稿','公众号纪实稿'];
export const split = (body: string) => body.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
export function copyOf(draft: Story): Story {
  const { category,title,summary,body,photos } = draft;
  return { category,title,summary,body,photos };
}

export async function writerApi<T>(path = '', data?: unknown): Promise<T> {
  const method = data ? path === '/generate' ? 'POST' : 'PUT' : 'GET';
  const response = await fetch('/api/geo/writer' + path, {
    method, cache:'no-store', mode:'same-origin', redirect:'error', signal:AbortSignal.timeout(method==='POST' ? 112000 : 15000),
    headers:data ? { 'Content-Type':'application/json', 'X-Site-Editor':'1' } : undefined,
    body:data ? JSON.stringify(data) : undefined,
  }).catch(() => { throw new Error('连接超时或中断，请在重试前检查稿件箱。'); });
  if ([401,403].includes(response.status)) {
    window.dispatchEvent(new CustomEvent('geo-session-ended',{detail:response.status}));
  }
  if (!response.ok) {
    const e = await response.json().catch(()=>({}));
    throw new Error(typeof e.message === 'string' && /[\u4e00-\u9fff]/.test(e.message) ?
      e.message : '请求未完成，请稍后再试。');
  }
  return response.json();
}

// 只在本地读取正文和表格中的文字，不解析关系、宏、链接或传送原文件。
export async function importText(file: File) {
  if (file.size > 12*1024*1024) throw new Error('文件超过 12 MB，请只粘贴有关段落。');
  if (/\.(md|txt)$/i.test(file.name)) return (await file.text()).trim();
  if (!/\.docx$/i.test(file.name)) throw new Error('请选择 DOCX、TXT 或 Markdown 文件。');
  try {
    const part = 'word/document.xml';
    const xml = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter: f => f.name === part && f.originalSize <= 4*1024*1024,
    })[part];
    if (!xml) throw new Error();
    const raw = new TextDecoder().decode(xml);
    if (/<!DOCTYPE/i.test(raw)) throw new Error();
    const doc = new DOMParser().parseFromString(raw,'application/xml');
    const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    if (doc.querySelector('parsererror')) throw new Error();
    return Array.from(doc.getElementsByTagNameNS(w,'p'), p =>
      Array.from(p.getElementsByTagNameNS(w,'t'), n => n.textContent).join('').trim()
    ).filter(Boolean).join('\n');
  } catch { throw new Error('未能提取正文。请另存为普通 DOCX 或直接粘贴文字。'); }
}
