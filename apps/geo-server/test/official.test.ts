import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askOfficial } from '../backend/official/index.js';

// The node:test runner isolates test files. No request leaves this process.
process.env.DEEPSEEK_API_KEY = 'deepseek-test-key';
delete process.env.DEEPSEEK_MODEL;
const prompt = '  原始问题？\n第二行  ';
const url = 'https://example.com/story';
const source = { title: '报道', url, site: '示例' };

async function invoke(response: Response) {
  const calls: Request[] = [];
  const out = await askOfficial('deepseek', prompt, new AbortController().signal, async (input, init) => {
    calls.push(new Request(input, init));
    return response;
  });
  assert.equal(calls.length, 1);
  const request = calls[0];
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');
  return { request, out };
}

const text = { type: 'text', text: '回答。' };
const search = (content: object[]) => ({ type: 'web_search_tool_result', content });
const deepseek = (content: object[], stop_reason = 'end_turn') =>
  Response.json({ type: 'message', content, stop_reason });

test('DeepSeek uses the chatbot tool, keeps original citations and only returns public source fields', async () => {
  const citation = { type: 'web_search_result_location', url, cited_text: '回答。' };
  const response = deepseek([
    search([{ type: 'web_search_result', url, title: '报道', site_name: '示例', encrypted_content: 'opaque' }]),
    { ...text, citations: [citation] }, { type: 'text', text: '\n第二段' },
  ]);
  const { request, out } = await invoke(response);
  assert.equal(request.url, 'https://api.deepseek.com/anthropic/v1/messages');
  assert.equal(request.headers.get('x-api-key'), 'deepseek-test-key');
  assert.deepEqual(await request.json(), {
    model: 'deepseek-flash', stream: false, thinking: { type: 'disabled' },
    messages: [{ role: 'user', content: prompt }], safety_check: { level: 'high' },
    tools: [{ type: 'deepseek_web_search', name: 'deepseek_web_search' }],
  });
  assert.deepEqual(out, {
    answer: '回答。\n第二段', answer_status: 'completed', error: null,
    search_status: 'verified', search_evidence: 'tool_result', sources: [source], citations: [citation],
  });
});

test('DeepSeek distinguishes search intent, search completed with zero results, and search failure', async () => {
  const intent = { type: 'server_tool_use', name: 'deepseek_web_search' };
  const noSearch = await invoke(deepseek([intent, { type: 'text', text: '已检索 ' + url }]));
  assert.equal(noSearch.out.answer_status, 'completed');
  assert.equal(noSearch.out.search_status, 'unverified');
  const empty = await invoke(deepseek([intent, search([]), text]));
  assert.equal(empty.out.search_evidence, 'search_completed');
  const invalid = await invoke(deepseek([search([{ type: 'web_search_result', url: 'data:,text' }]), text]));
  assert.equal(invalid.out.search_status, 'unverified');
  assert.deepEqual(invalid.out.sources, []);
  const failed = await invoke(deepseek([search([{ type: 'web_search_tool_result_error' }]), text]));
  assert.equal(failed.out.answer_status, 'completed');
  assert.equal(failed.out.search_status, 'failed');
  assert.equal(failed.out.error, 'search_failed');
});

test('DeepSeek truncated text and HTTP 200 error envelopes never pass as complete', async () => {
  const truncated = await invoke(deepseek([text], 'max_tokens'));
  assert.equal(truncated.out.answer_status, 'partial');
  assert.equal(truncated.out.answer, text.text);
  const error = await invoke(Response.json({ type: 'error', error: { message: 'sensitive' } }));
  assert.equal(error.out.answer_status, 'failed');
  assert.equal(error.out.error, 'provider_error');
  assert.ok(!JSON.stringify(error.out).includes('sensitive'));
});

test('DeepSeek never resends or echoes provider details on HTTP failures', async () => {
  const { out } = await invoke(new Response('sensitive', { status: 429 }));
  assert.equal(out.answer_status, 'failed');
  assert.equal(out.error, 'http_429');
  assert.ok(!JSON.stringify(out).includes('sensitive'));
});

test('Web platforms, missing credentials and expired deadlines do not send API requests', async () => {
  let calls = 0;
  const fetchMock = async () => { calls++; return Response.json({}); };
  const signal = new AbortController().signal;
  // An untyped caller must not redirect a web request to the configured DeepSeek account.
  // @ts-expect-error Doubao is only accessible through its own browser worker.
  const rejected = await askOfficial('doubao', prompt, signal, fetchMock);
  assert.equal(rejected.error, 'unsupported_platform');
  const expired = await askOfficial('deepseek', prompt, AbortSignal.abort(), fetchMock);
  assert.equal(expired.error, 'timeout');
  const saved = process.env.DEEPSEEK_API_KEY!;
  delete process.env.DEEPSEEK_API_KEY;
  try {
    const missing = await askOfficial('deepseek', prompt, signal, fetchMock);
    assert.equal(missing.error, 'missing_api_key');
    assert.equal(calls, 0);
  } finally {
    process.env.DEEPSEEK_API_KEY = saved;
  }
});
