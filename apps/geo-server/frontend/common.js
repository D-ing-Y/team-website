const paths = {
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01',
  refresh:'M20 11a8 8 0 0 0-14-4L3 10m0-6v6h6 M4 13a8 8 0 0 0 14 4l3-3m0 6v-6h-6',
  x:'M6 6l12 12M6 18 18 6', check:'M4 13l5 5L20 6',
  shield:'M12 2 4 5v6q0 7 8 11 8-4 8-11V5z M8.5 12l2.5 2.5 5-5',
  key:'M14 14a6 6 0 1 0-4-4l-8 8v4h4v-3h3v-3h3z M16.5 7.5h.01',
  login:'M15 3h4q2 0 2 2v14q0 2-2 2h-4M3 12h13m-5-5 5 5-5 5',
  qr:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4h-3M14 18v3m7-7h.01',
  bulb:'M9 17q0-2-2-4a7 7 0 1 1 10 0q-2 2-2 4z M10 21h4',
  play:'M6 4a1 1 0 0 1 1.5-.8l13 8a1 1 0 0 1 0 1.6l-13 8A1 1 0 0 1 6 20Z',
  clear:'M3 6h18m-13 0 1-3h6l1 3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  eye:'M2 12q10-15 20 0-10 15-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  hide:'M3 3 21 21M5 7q-2 2-3 5 6 9 14 7m-7-14q8-2 13 7l-3 4M10 10a3 3 0 0 0 4 4',
  down:'M6 9l6 6 6-6', copy:'M9 9h11v12H9z M5 15H3V3h12v2',
};
export function icon(name) {
  const node = document.createElementNS('http://www.w3.org/2000/svg','svg');
  node.setAttribute('class','ico');
  node.setAttribute('viewBox','0 0 24 24');
  node.setAttribute('aria-hidden','true');
  const path = document.createElementNS(node.namespaceURI,'path');
  path.setAttribute('d',paths[name]);
  node.append(path);
  return node;
}
export const $ = id => document.getElementById(id);
export function element(tag, cls='', text='') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
export function logo(id) {
  const img = element('img');
  img.src = '/images/' + id + '.svg';
  img.alt = '';
  return img;
}
export function button(text, cls, handler, symbol) {
  const node = element('button',cls,text);
  node.type = 'button';
  node.onclick = handler;
  if (symbol) node.prepend(icon(symbol));
  return node;
}

function workspace() {
  const slot = 'lianwen.workspace.v1';
  let id = localStorage.getItem(slot);
  if (!id) {
    id = [...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,'0')).join('');
    localStorage.setItem(slot,id);
  }
  return id;
}

export async function call(path, method='GET', data) {
  let res;
  try {
    res = await fetch('/site/' + path, {
      method, cache:'no-store', redirect:'error', signal:AbortSignal.timeout(50_000),
      headers:{'Content-Type':'application/json','X-Workspace':workspace()},
      body:data == null ? undefined : JSON.stringify(data),
    });
  } catch {
    throw new Error('无法连接本机测试站，请检查 Docker 和浏览器站点存储设置。');
  }
  if (res.ok) return res.json();
  const message = ({
    400:'请检查输入内容或平台设置。', 401:'请使用 http://127.0.0.1:3000 打开工作区。',
    404:'没有找到该批次，可能已过期或服务已重启。', 413:'内容太长，请缩短后重试。',
  })[res.status];
  const error = new Error(res.status===409 ? (await res.json()).message : message || '服务暂不可用，请稍后再试。');
  error.status = res.status;
  throw error;
}
export function message(id, text='') {
  $(id).textContent = text;
  $(id).hidden = !text;
}
let timer;
export function toast(text) {
  clearTimeout(timer);
  message('toast',text);
  timer=setTimeout(()=>message('toast'),3000);
}
export const names = { doubao:'豆包', yuanbao:'腾讯元宝', qwen:'千问', deepseek:'DeepSeek' };
export const web = id => ['doubao','yuanbao','qwen'].includes(id);
