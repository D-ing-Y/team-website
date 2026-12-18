import type { Outcome } from '../../../../packages/contracts/types.js';
import type { Credential } from '../vault.js';
import { isObject, objects, search, source } from './shared.js';

export function deepseekRequest(question: string, { key, model }: Credential) {
  return {
    url: 'https://api.deepseek.com/anthropic/v1/messages',
    headers: { 'x-api-key': key },
    body: {
      model,
      thinking: { type: 'disabled' },
      tools: [{ type: 'deepseek_web_search', name: 'deepseek_web_search' }],
      safety_check: { level: 'high' },
      messages: [{ role: 'user', content: question }],
      stream: false,
    },
  };
}

export async function readDeepSeek(response: Response, out: Outcome): Promise<string | null> {
  const message: unknown = await response.json();
  if (!isObject(message)) return 'invalid_response';
  if (message.type === 'error' || message.error) return 'provider_error';
  if (!Array.isArray(message.content)) return 'invalid_response';

  for (const block of objects(message.content)) {
    if (block.type === 'text' && typeof block.text === 'string') {
      out.answer += block.text;
      for (const citation of objects(block.citations)) (out.citations ??= []).push(citation);
      continue;
    }
    if (block.type !== 'web_search_tool_result') continue;
    const entries = isObject(block.content) ? [block.content] : objects(block.content);
    if (entries.some(item => item.type === 'web_search_tool_result_error')) {
      search(out, false);
      continue;
    }
    // The API explicitly permits an empty successful result list. A tool request
    // alone, free-text links and unknown payloads do not establish that it ran.
    if (!Array.isArray(block.content)) continue;
    const count = out.sources.length;
    for (const item of entries) {
      if (item.type === 'web_search_result') source(out, item);
    }
    if (out.sources.length > count || block.content.length === 0) search(out, true);
  }
  return message.stop_reason === 'end_turn' ? null : 'incomplete_response';
}
