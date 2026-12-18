// This is an explicit live check. Without a file or a run ID it makes no request.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

async function liveCheck() {
  const [input, previous] = process.argv.slice(2);
  if (!input || (input === '--run-id' ? !previous : previous)) {
    throw new Error('请指定问题 JSON 文件或 --run-id <已有批次 ID>。提交文件会向四个平台真实提问。');
  }
  if (existsSync('.env')) process.loadEnvFile();
  if (!process.env.API_TOKEN) throw new Error('缺少 API_TOKEN');
  const base = new URL(process.env.GEO_QA_URL || 'http://127.0.0.1:3000');
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))) {
    throw new Error('远程地址请使用 HTTPS');
  }
  async function call(path, body) {
    const r = await fetch(new URL('/v1/runs' + path, base), {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { authorization: 'Bearer ' + process.env.API_TOKEN, 'content-type': 'application/json' },
      body,
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  let id = previous;
  if (input !== '--run-id') {
    const raw = await readFile(input, 'utf8');
    if (!Array.isArray(JSON.parse(raw)?.questions)) throw new Error('JSON 需要 questions 数组');
    id = (await call('', raw)).run_id;
  }
  console.log('run_id', id);
  let lastProgress = '';
  while (true) {
    const run = await call('/' + encodeURIComponent(id));
    const progress = run.finished + '/' + run.total + '  等待登录 ' + (run.paused_platforms.join(', ') || '无');
    if (progress !== lastProgress) console.log(progress);
    lastProgress = progress;
    if (run.status === 'completed') {
      console.table(run.results.map(r => ({
        题号: r.question_index + 1, 平台: r.platform, 回答: r.answer_status, 联网: r.search_status,
        证据: r.search_evidence, 来源数: r.sources.length, 错误: r.error,
      })));
      const valid = run.results.filter(r => r.answer_status === 'completed' && r.search_status === 'verified');
      console.log('有效联网回答', valid.length, '/', run.total);
      if (valid.length !== run.total) process.exitCode = 2;
      return;
    }
    await wait(2000);
  }
}

liveCheck().catch(error => {
  console.error(error instanceof SyntaxError ? '输入或响应不是有效 JSON' : error.message);
  process.exitCode = 1;
});
