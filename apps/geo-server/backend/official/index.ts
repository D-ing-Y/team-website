import type { OfficialPlatform, Outcome } from '../../../../packages/contracts/types.js';
import { credentialSchema, defaultModel, type Credential } from '../vault.js';
import { deepseekRequest, readDeepSeek } from './deepseek.js';

export async function askOfficial(
  platform: OfficialPlatform,
  question: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  credential?: Credential | null,
): Promise<Outcome> {
  const out: Outcome = {
    answer_status: 'failed', answer: '', search_status: 'unverified',
    search_evidence: null, sources: [], error: null,
  };
  if (platform !== 'deepseek') return { ...out, error: 'unsupported_platform' };
  // Only legacy /v1 callers may use server credentials. A missing UI key
  // explicitly passes null so it can never borrow another account's quota.
  if (credential === null) return { ...out, error: 'missing_api_key' };
  if (credential === undefined) {
    const key = process.env.DEEPSEEK_API_KEY?.trim();
    if (!key) return { ...out, error: 'missing_api_key' };
    credential = { key, model: process.env.DEEPSEEK_MODEL || defaultModel(platform) };
  } else if (!credentialSchema.safeParse(credential).success) {
    return { ...out, error: 'invalid_credential' };
  }
  const request = deepseekRequest(question, credential);
  try {
    signal.throwIfAborted();
    const response = await fetchImpl(request.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...request.headers },
      body: JSON.stringify(request.body),
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return { ...out, error: `http_${response.status}` };
    }
    out.error = await readDeepSeek(response, out);
  } catch (error) {
    // Do not propagate request bodies, provider messages, headers or tokens.
    out.error = error instanceof SyntaxError ? 'invalid_response' : 'request_failed';
  }
  if (signal.aborted) out.error = 'timeout';
  if (out.error) {
    if (out.answer.trim() || out.error === 'timeout') out.answer_status = 'partial';
  } else if (out.answer.trim()) {
    out.answer_status = 'completed';
    if (out.search_status === 'failed') out.error = 'search_failed';
  } else {
    out.error = 'invalid_response';
  }
  return out;
}
