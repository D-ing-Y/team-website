import { z } from 'zod';
import { platforms, requestSchema } from './types.js';

export const siteRun = requestSchema.extend({
  platforms: z.array(z.enum(platforms)).min(1).max(4).refine(values => new Set(values).size === values.length),
});
export const loginCommand = z.strictObject({
  action: z.enum(['start', 'frame', 'click', 'key', 'text', 'scroll', 'drag', 'refresh', 'close', 'disconnect']),
  x: z.number().int().optional(), y: z.number().int().optional(),
  toX: z.number().int().optional(), toY: z.number().int().optional(),
  key: z.string().max(18).optional(), text: z.string().max(256).optional(),
  deltaY: z.number().int().optional(),
});
export const loginState = z.object({
  state: z.enum(['idle', 'login', 'loading', 'ready', 'busy', 'offline']),
  image: z.string().startsWith('data:image/jpeg;base64,').optional(),
  width: z.number().positive().optional(), height: z.number().positive().optional(),
  error: z.string().optional(),
});
export const workerState = loginState.extend({
  transport: z.literal('quark').optional(),
  held: z.boolean().optional(),
  reason: z.enum(['offline','login','verification','manual','interrupted']).nullable().optional(),
});
export type LoginCommand = z.infer<typeof loginCommand>;
export type LoginState = z.infer<typeof workerState>;

export const runId = z.string().regex(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
export const detectionRequest = siteRun.extend({
  requestId:runId,
  questions:z.array(z.string().max(4000).regex(/\S/).refine(v => !v.includes('\0') && !/[\uD800-\uDFFF]/u.test(v))).min(1).max(10),
});
