import { z } from 'zod';
import { legacyPlatforms, platforms, requestSchema } from '../../../packages/contracts/types.js';

const selection = <T extends readonly string[]>(allowed: T) =>
  z.array(z.enum(allowed)).min(1).max(allowed.length).refine(values => new Set(values).size === values.length);
export const siteRun = requestSchema.extend({ platforms: selection(legacyPlatforms) });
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
  transport: z.enum(['quark','native']).optional(),
  held: z.boolean().optional(),
  reason: z.enum(['offline','login','verification','manual','interrupted','capacity']).nullable().optional(),
});
export type LoginCommand = z.infer<typeof loginCommand>;
export type LoginState = z.infer<typeof workerState>;

export const runId = z.string().regex(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
export const managedRun = requestSchema.extend({
  platforms:selection(platforms),
  questions:z.array(z.string().max(4000).regex(/\S/).refine(v => !v.includes('\0') && !/[\uD800-\uDFFF]/u.test(v))).min(1).max(10),
});
export const internalRun = managedRun.extend({deviceId:runId.optional()});
export const detectionRequest = managedRun.extend({ requestId:runId });
