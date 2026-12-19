import { $, call, icon, message } from './common.js';
import { initDevices, refreshPlatforms, restoreTest, setCustomerTask, monitorPlatforms } from './platforms.js';
import { clearUsage, filterQuery, resetFilters, showOverview, showTasks, showUsage } from './reporting.js';
import { closeCustomerEditor, showCustomers } from './customers.js';

for (const node of document.querySelectorAll('[data-icon]')) node.replaceWith(icon(node.dataset.icon));
const links = [...document.querySelectorAll('nav a')];
let view, page = 1, revision = 0, pollTimer, ready = 0;

function expired() {
  ++revision;
  closeCustomerEditor();
  showCustomers([]);
  clearUsage();
  sessionStorage.removeItem('geo.test.id');
  // Discard test output and all application state.
  history.replaceState(null,'','/');
  location.reload();
}
window.addEventListener('session-ended', expired, {once:true});

async function refresh(automatic = false) {
  clearTimeout(pollTimer);
  const current = ++revision;
  $('refresh').disabled = $('apply').disabled = true;
  message('error');
  try {
    if (view === 'customers') {
      const data = await call('customers');
      if (current !== revision) return;
      showCustomers(data.customers);
    } else if (view === 'usage') {
      if (!$('device-stats').hidden) await refreshPlatforms();
      const query = filterQuery();
      const data = await call('usage?' + query);
      if (current !== revision || query !== filterQuery()) return;
      showUsage(data);
    } else {
      const [tasks, usage, available] = await Promise.all([
        call('tasks?page=' + (view === 'tasks' ? page : 1)),
        view === 'overview' ? call('usage') : null,
        !$('fleet').hidden || (view !== 'tasks' && !automatic) ? refreshPlatforms() : ready,
      ]);
      if (current !== revision) return;
      ready = available;
      const active = tasks.items.find(t => t.status === 'running');
      setCustomerTask(active);
      if (view === 'tasks') showTasks(tasks, page);
      if (view === 'overview') showOverview(ready, tasks, usage, active);
    }
    $('updated').textContent = '更新于 ' + new Date().toLocaleTimeString('zh-CN',{hour12:false});
  } catch (error) {
    if (current === revision) {
      message('error',error.message);
      $('updated').textContent = '未更新';
      if (view === 'customers') showCustomers([]);
      if (view === 'usage') {
        $('totals').replaceChildren();
        $('breakdown').replaceChildren();
      }
    }
  } finally {
    if (current === revision) {
      $('refresh').disabled = $('apply').disabled = false;
      if (view !== 'usage' && view !== 'customers') {
        pollTimer = setTimeout(() => {
          if (!document.hidden && !$('modal').open && !$('device-editor').open) void refresh(true);
        }, view === 'tasks' || !$('fleet').hidden ? 5000 : 15000);
      }
    }
  }
}

$('device-editor').addEventListener('close', () => { if (!$('console').hidden) void refresh(); });
$('customer-editor').addEventListener('close', () => { if (view === 'customers') void refresh(); });

function updateTitle() {
  const count = $('alerts').childElementCount;
  document.title = (count ? '（' + count + ' 项待处理）' : '') + $('title').textContent + ' · GEO 检测中心';
}

function navigate() {
  if ($('console').hidden) return;
  const active = links.find(link => link.hash === location.hash) || links[0];
  for (const link of links) {
    $(link.hash.slice(1)).hidden = link !== active;
    if (link === active) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  view = active.hash.slice(1);
  if (view !== 'customers' && $('customer-editor').open) closeCustomerEditor();
  $('title').textContent = active.textContent;
  updateTitle();
  $('updated').textContent = '正在更新…';
  page = 1;
  window.scrollTo(0,0);
  void refresh();
}

$('refresh').onclick = () => refresh();
$('prev').onclick = () => { if (page > 1) { page--; void refresh(); } };
$('next').onclick = () => { page++; void refresh(); };
$('filters').onsubmit = event => { event.preventDefault(); void refresh(); };
$('reset').onclick = () => { resetFilters(); void refresh(); };
window.addEventListener('hashchange', navigate);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !$('console').hidden && !$('modal').open && !$('customer-editor').open) void refresh();
});
$('modal').addEventListener('close', () => { if (view !== 'usage') void refresh(); });
window.addEventListener('pagehide', () => { if ($('modal').open) $('modal').close(); });

function enter(session) {
  if(session.fleet)initDevices();
  $('checking').hidden = $('entry').hidden = true;
  $('console').hidden = false;
  monitorPlatforms(updateTitle, count => {
    ready = count;
    if (view === 'overview' && !$('modal').open) void refresh(true);
  });
  restoreTest();
  navigate();
}

$('signin').onsubmit = async event => {
  event.preventDefault();
  $('enter').disabled = true;
  message('auth-error');
  const username = $('username').value.trim();
  const password = $('password').value;
  $('password').value = '';
  try {
    await call('login','POST',{username,password});
    $('signin').reset();
    enter(await call('session'));
  } catch (error) {
    message('auth-error', error.message);
    $('password').focus();
  } finally { $('enter').disabled = false; }
};

$('logout').onclick = async () => {
  $('logout').disabled = true;
  try {
    await call('logout','POST',{});
    expired();
  } catch (error) {
    message('error', '退出失败，请重试。' + error.message);
    $('logout').disabled = false;
  }
};

try {
  const session=await call('session');
  if (session.authenticated) enter(session);
} catch (error) {
  if (error.status !== 401) message('auth-error', error.message);
}
if ($('console').hidden) {
  sessionStorage.removeItem('geo.test.id');
  $('checking').hidden = true;
  $('entry').hidden = false;
  $('password').focus();
}
