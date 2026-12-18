const paths = {
  profile:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21a8 6 0 0 1 16 0',
  customers:'M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M3 21a7 6 0 0 1 14 0 M17 4a4 4 0 0 1 0 8 M18 15a6 6 0 0 1 4 6',
  add:'M5 12h14M12 5v14',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  overview:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  platform:'M3 5h9v6H3zM16 5h5v6h-5zM3 15h5v5H3zM12 15h9v5h-9z',
  tasks:'M5 3h14q1 0 1 1v16q0 1-1 1H5q-1 0-1-1V4q0-1 1-1 M8 8h.1 M12 8h4 M8 12h.1 M12 12h4 M8 16h.1 M12 16h4',
  usage:'M3 4v17h18 M8 16v-4m5 4V5m5 11V9',
  test:'M9 3h6M10 3v6l-6 10q-1 2 1 2h14q2 0 1-2L14 9V3M8 14h8',
  exit:'M10 3H5q-2 0-2 2v14q0 2 2 2h5M9 12h12m-5-5 5 5-5 5',
  arrow:'M4 12h16M14 6l6 6-6 6',
  clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  alert:'M12 3 2 21h20z M12 9v5m0 3h.01',
  refresh:'M20 11a8 8 0 0 0-14-4L3 10m0-6v6h6 M4 13a8 8 0 0 0 14 4l3-3m0 6v-6h-6',
  x:'M6 6l12 12M6 18 18 6', check:'M4 13l5 5L20 6',
  key:'M14 14a6 6 0 1 0-4-4l-8 8v4h4v-3h3v-3h3z M16.5 7.5h.01',
  qr:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4h-3M14 18v3m7-7h.01',
  play:'M6 4a1 1 0 0 1 1.5-.8l13 8a1 1 0 0 1 0 1.6l-13 8A1 1 0 0 1 6 20Z',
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

export async function call(path, method = 'GET', data) {
  let response;
  try {
    response = await fetch('/ops/' + path, {
      method, cache:'no-store', credentials:'same-origin', redirect:'error',
      signal:AbortSignal.timeout(55_000),
      headers: { 'Content-Type':'application/json' },
      body:data == null ? undefined : JSON.stringify(data),
    });
  } catch {
    throw new Error('无法连接 GEO 检测服务，请检查连接后重试。');
  }
  const result = await response.json().catch(() => null);
  if (response.ok) return result;
  const { status } = response;
  if (status === 401 && path !== 'login' && path !== 'session') {
    window.dispatchEvent(new Event('session-ended'));
  }
  const fallback = {
    400: '输入内容有误，请检查后重试。',
    401: path === 'login' ? '账号或密码错误，请重试。' : '登录已过期。',
    403: '无权访问，请从维护站入口重新登录。',
    404: '记录不存在或已过期，请刷新后重试。',
    405: '此操作暂不受支持，请检查服务版本。',
    409: '平台尚未就绪或已有检测执行中，请稍后再试。',
    413: '内容过长，请缩短后再试。',
    429: '请求过于频繁，请稍后再试。',
  };
  const reason = [400,409].includes(status) && typeof result?.message === 'string' && /[一-龥]/.test(result.message)
    ? result.message : fallback[status];
  throw Object.assign(new Error(reason || '服务暂不可用，请稍后重试。'), {status});
}

export const names = {deepseek:'DeepSeek', doubao:'豆包', qwen:'千问', yuanbao:'腾讯元宝', kimi:'Kimi', wenxin:'百度文心'};
export const ids = Object.keys(names);

export function message(id, text='') {
  const node = $(id);
  if (node.textContent !== text) node.textContent = text;
  node.hidden = !text;
}
let timer;
export function toast(text) {
  clearTimeout(timer);
  message('toast', text);
  timer = setTimeout(() => message('toast'), 3000);
}
