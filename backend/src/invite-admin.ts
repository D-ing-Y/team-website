import { invite, loginName } from './accounts.js';

// 仅在后端容器内运行。输出是一次性私人链接，不要写入部署日志。
const [command, origin] = process.argv.slice(2);
try {
  if (!origin || !['init', 'reset'].includes(command ?? '')) throw new Error();
  const url = new URL('/admin/', origin);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error();
  const { token } = invite('admin', command === 'reset');
  url.hash = 'activate=' + loginName('admin') + '.' + token;
  process.stdout.write(url.toString() + '\n');
} catch {
  console.error('请核对 init / reset、访问地址与账号状态。已有账号不得重复初始化。');
  process.exitCode = 1;
}
