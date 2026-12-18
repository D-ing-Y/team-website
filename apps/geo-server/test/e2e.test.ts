import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createApi } from '../backend/api.js';
import { BrowserSession } from '../backend/browser.js';
import { askOfficial } from '../backend/official/index.js';
import { isWeb, legacyPlatforms, runSchema, type WebPlatform, type Run } from '../../../packages/contracts/types.js';
import { workerClient } from '../backend/worker-client.js';
import { createWorker } from '../backend/worker-http.js';
import { doubao, qwen, yuanbao } from '../../../packages/shared/testing/web-pages.js';

// The official API and all external page requests are intercepted. Never use a real account here.
test('10 题进入真实 HTTP 服务和三个 Chromium 上下文，四个适配器生成 40 条对应结果', { timeout: 90_000 }, async t => {
  process.env.DEEPSEEK_API_KEY = 'fixture-only';
  const browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' });
  const questions = ['重复题', '重复题', ...Array.from({ length: 8 }, (_, i) => '第' + (i + 3) + '题')];
  const recorded: Record<string, string[]> = { doubao: [], deepseek: [], yuanbao: [], qwen: [] };
  const urls: Record<WebPlatform, string> = { doubao: '', qwen: '', yuanbao: '' };
  t.after(() => browser.close());
  for (const platform of ['doubao', 'qwen', 'yuanbao'] as const) {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const html = ({ doubao, qwen, yuanbao })[platform];
    await ctx.exposeFunction('recordQuestion', (question: string) => { recorded[platform].push(question); });
    await ctx.route('**/*', route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: html + `<script>
        document.body.dataset.sources = 'yes';
        document.querySelector('button[aria-label="发送消息"],#yuanbao-send-btn,[data-testid="chat_input_send_button"]')
          .addEventListener("click", () => window.recordQuestion(document.querySelector("[contenteditable]").innerText), true);
      </script>`,
    }));
    const session = new BrowserSession(platform, ctx, 8000);
    await session.start();
    const worker = await createWorker('secret', session);
    await worker.listen(0, '127.0.0.1');
    t.after(() => worker.close());
    urls[platform] = await worker.getUrl();
  }
  const workers = workerClient('secret', urls);
  const fakeFetch: typeof fetch = async (url, init) => {
    const data = JSON.parse(String(init?.body));
    const hit = { title: '标题', url: 'https://source.example/' };
    assert.equal(new URL(String(url)).hostname, 'api.deepseek.com');
    recorded.deepseek.push(data.messages[0].content);
    return Response.json({
      stop_reason: 'end_turn',
      content: [
        { type: 'web_search_tool_result', content: [{ type: 'web_search_result', ...hit }] },
        { type: 'text', text: '完整答案', citations: [{ type: 'web_search_result_location', ...hit }] },
      ],
    });
  };
  const api = await createApi('api', {
    timeoutMs: 8000, ready: workers.ready,
    ask: (p, q, signal) => isWeb(p) ? workers.ask(p, q, signal) : askOfficial(p, q, signal, fakeFetch),
  });
  await api.listen(0, '127.0.0.1');
  t.after(() => api.close());
  const endpoint = await api.getUrl() + '/v1/runs';
  const headers = { authorization: 'Bearer api', 'content-type': 'application/json' };
  const r = await fetch(endpoint, { headers, method: 'POST', body: JSON.stringify({ questions }) });
  assert.equal(r.status, 202);
  const submitted = await r.json();
  assert.equal(submitted.total, 40);
  let run: Run;
  let progress = 0;
  do {
    await wait(200);
    const response = await fetch(endpoint + '/' + submitted.run_id, { headers });
    run = runSchema.parse(await response.json());
    assert.ok(run.finished >= progress);
    progress = run.finished;
    assert.deepEqual(run.paused_platforms, []);
    for (const item of run.results) assert.equal(item.error, null, item.platform + ' ' + item.error);
  } while (run.status !== 'completed');
  assert.equal(run.finished, 40);
  assert.equal(run.results.length, 40);
  for (const p of legacyPlatforms) assert.deepEqual(recorded[p], questions);
  for (const [index, item] of run.results.entries()) {
    assert.equal(item.question_index, Math.floor(index / 4));
    assert.equal(item.platform, legacyPlatforms[index % 4]);
    assert.equal(item.question, questions[item.question_index]);
    assert.equal(item.channel, item.platform === 'deepseek' ? 'official_api' : 'consumer_web');
    assert.equal(item.answer_status, 'completed');
    assert.equal(item.search_status, 'verified');
    assert.equal(item.sources.length, 1);
    assert.equal(item.search_evidence, isWeb(item.platform) ? 'source_panel' : 'tool_result');
    if (item.platform === 'deepseek') assert.equal(item.citations?.length, 1);
  }
});
