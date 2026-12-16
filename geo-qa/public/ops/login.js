import { $, call, message } from './common.js';

const statusText = {
  loading: '正在检查登录。请留意后续验证。',
  login: '请在上方完成登录或图形验证。',
  ready: '平台已就绪。确认验证完成后请结束接管。',
  busy: '正在检查平台状态…',
  offline: '暂时无法确认登录，请查看平台页面。',
  idle: '尚未登录，请查看平台页面。',
};

// noVNC owns input and rendering. Neither a successful SMS submission nor a
// transient "ready" can close the desktop while the operator is using it.
export function openLogin(platform, onFinish) {
  const url = 'takeover/' + platform;
  const desktop = $('desktop'), done = $('done'), retry = $('reconnect'), zoom = $('zoom');
  let stopped = false, connecting = false, current, poll, handshake;

  async function check(client) {
    const {state} = await call('login/' + platform).catch(() => ({state:'offline'}));
    if (current?.client !== client) return;
    message('login-status', statusText[state] || statusText.offline);
    poll = setTimeout(() => check(client), 2500);
  }

  // Close only the lease we opened, even if another tab has taken over.
  function release(path) {
    return call(url, 'DELETE', {path});
  }

  async function close() {
    const lease = current;
    current = undefined;
    clearTimeout(poll);
    clearTimeout(handshake);
    zoom.hidden = true;
    done.disabled = true;
    lease?.client?.disconnect();
    desktop.replaceChildren();
    if (lease) await release(lease.path);
  }

  function disconnected(lease, error) {
    if (stopped || current !== lease) return;
    void close().catch(() => {});
    message('loading', error ? '未能连接平台浏览器' : '连接已断开');
    message('login-status', error?.status ? error.message : '请检查连接后重试。');
    retry.hidden = false;
  }

  async function connect() {
    if (stopped || connecting || current) return;
    connecting = true;
    retry.hidden = zoom.hidden = done.disabled = true;
    message('loading', '正在连接平台浏览器…');
    message('login-status', '首次连接可能需要几秒');
    try {
      const {default:RFB} = await import('/novnc.js');
      if (stopped) return;
      const lease = await call(url, 'POST');
      if (!/^\/ops\/live\/[A-Za-z0-9_-]+$/.test(lease.path)) throw new Error('接管地址无效。');
      if (stopped) return void release(lease.path).catch(() => {});
      current = lease;
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const client = new RFB(desktop, protocol + '//' + location.host + lease.path);
      lease.client = client;
      client.scaleViewport = true;
      client.resizeSession = false;
      client.clipViewport = false;
      client.focusOnClick = true;
      handshake = setTimeout(() => disconnected(lease), 15_000);
      client.addEventListener('connect', () => {
        if (current !== lease) return;
        clearTimeout(handshake);
        message('loading');
        message('login-status', '已连接，请在上方完成操作。');
        done.disabled = zoom.hidden = false;
        zoom.textContent = '原始大小';
        zoom.onclick = () => {
          client.scaleViewport = !client.scaleViewport;
          zoom.textContent = client.scaleViewport ? '原始大小' : '适应窗口';
        };
        void check(client);
      });
      for (const event of ['disconnect','securityfailure','credentialsrequired']) {
        client.addEventListener(event, () => disconnected(lease));
      }
    } catch (error) {
      disconnected(current, error);
    } finally {
      connecting = false;
    }
  }

  done.onclick = async () => {
    message('login-status', '正在交还浏览器…');
    try {
      await close();
      if (!stopped) onFinish();
    } catch {
      if (stopped) return;
      message('loading', '未能确认接管已结束');
      message('login-status', '请重新连接并检查平台状态。');
      retry.hidden = false;
    }
  };
  retry.onclick = connect;
  void connect();
  return () => {
    stopped = true;
    done.onclick = retry.onclick = zoom.onclick = null;
    void close().catch(() => {});
  };
}
