import { z } from 'zod';

export const webPlatformSchema = z.enum(['doubao', 'yuanbao', 'qwen']);
export const officialPlatform = z.enum(['deepseek']);
// Legacy workers and the standalone /v1 route retain their original platform set.
export const legacyPlatforms = [...webPlatformSchema.options, ...officialPlatform.options] as const;
const desktopOnly = ['kimi', 'wenxin'] as const;
export const platforms = [...legacyPlatforms, ...desktopOnly] as const;
export const browserPlatformSchema = z.enum([...webPlatformSchema.options, ...desktopOnly]);
export type BrowserPlatform = z.infer<typeof browserPlatformSchema>;
export type Platform = typeof platforms[number];
export type WebPlatform = z.infer<typeof webPlatformSchema>;
export type OfficialPlatform = z.infer<typeof officialPlatform>;
export const isWeb = (p: Platform): p is BrowserPlatform => Object.hasOwn(browserPlatformSchema.enum, p);

// Validation must not trim or otherwise rewrite the caller's prompt.
export const questionSchema = z.string().min(1).regex(/\S/);
export const requestSchema = z.strictObject({ questions: z.array(questionSchema).min(1).max(10) });
export const sourceSchema = z.object({ title: z.string(), url: z.string(), site: z.string() });
export type Source = z.infer<typeof sourceSchema>;
export const outcomeSchema = z.object({
  answer_status: z.enum(['completed', 'partial', 'failed', 'needs_login']),
  search_status: z.enum(['verified', 'unverified', 'failed']),
  answer: z.string(),
  search_evidence: z.enum(['source_panel', 'search_completed', 'tool_result']).nullable(),
  sources: z.array(sourceSchema),
  citations: z.array(z.unknown()).optional(),
  error: z.string().nullable(),
});
export type Outcome = z.infer<typeof outcomeSchema>;
export const resultSchema = outcomeSchema.extend({
  question_index: z.number().int().min(0).max(9),
  question: z.string(),
  platform: z.enum(platforms),
  channel: z.enum(['official_api', 'consumer_web']),
});
export type Result = z.infer<typeof resultSchema>;
export const createdSchema = z.object({
  run_id: z.string(),
  status: z.literal('running'),
  total: z.number().int().min(1).max(platforms.length * 10),
});
export const runSchema = createdSchema.extend({
  status: z.enum(['running', 'completed']),
  finished: z.number().int().min(0).max(platforms.length * 10),
  paused_platforms: z.array(browserPlatformSchema),
  results: z.array(resultSchema),
});
export type Run = z.infer<typeof runSchema>;
// Managed workers only. An opaque per-run/per-platform/per-question key, never
// derived from the prompt (two equal questions are distinct turns).
export const continuationSchema = z.strictObject({ key: z.string().min(1).max(200), resume: z.boolean() });
export type Continuation = z.infer<typeof continuationSchema>;
export type Ask = (platform: Platform, question: string, signal: AbortSignal, continuation?: Continuation) => Promise<Outcome>;
// An unknown error (including a lost HTTP response) must default to read-only recovery.
const beforeSend = new Set([
  'needs_login', 'worker_busy', 'worker_not_configured', 'browser_unavailable', 'manual_control',
  'new_chat_failed', 'qwen_mode_conflict', 'qwen_mode_switch_failed', 'qwen_mode_unknown',
  'native_not_ready', 'native_capacity', 'native_draft', 'native_mode_unavailable',
  'quick_mode_unavailable', 'internet_toggle_unavailable', 'input_failed', 'timeout_before_send',
]);
export const retryBeforeSend = (error: string | null) => !!error && beforeSend.has(error);
export function failure(error: string, status: Outcome['answer_status'] = 'failed'): Outcome {
  return {
    answer_status: status, search_status: 'unverified', answer: '', search_evidence: null,
    sources: [], error,
  };
}
