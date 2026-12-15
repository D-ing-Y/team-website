import { z } from 'zod';
import { officialPlatform, platforms, requestSchema, webPlatformSchema } from './types.js';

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
export type LoginCommand = z.infer<typeof loginCommand>;
export type LoginState = z.infer<typeof loginState>;

const json = (model: z.ZodType) => ({ 'application/json': { schema: z.toJSONSchema(model, { target: 'openapi-3.0' }) } });
const ok = (description: string, shape: z.ZodType) => ({ description, content: json(shape) });
const body = (shape: z.ZodType) => ({ required: true, content: json(shape) });
const platform = (values: string[]) => [{ in: 'path', name: 'platform', required: true, schema: { type: 'string', enum: values } }];
const secured = { security: [{ workspace: [] }] };
const errors = { 400: { description: '输入不合法' }, 401: { description: '无效的本机工作区或来源' } };
const summary = z.object({ configured: z.boolean(), model: z.string() });
const config = ok('返回 DeepSeek 配置状态和模型名，不返回密钥', z.object({ deepseek: summary }));
const apiParam = platform(officialPlatform.options);
const webParam = platform(webPlatformSchema.options);
export const sitePaths = {
  '/site/config': { get: { ...secured, summary: '当前浏览器的 API 设置', responses: { 200: config, ...errors } } },
  '/site/config/{platform}': {
    put: { ...secured, summary: '加密保存 API Key 和模型', parameters: apiParam,
      requestBody: body(z.strictObject({ key: z.string().meta({writeOnly:true}), model: z.string() })),
      responses: { 200: config, ...errors } },
    delete: { ...secured, summary: '移除密钥', parameters: apiParam, responses: { 200: config, ...errors } },
  },
  '/site/login/{platform}': {
    get: { ...secured, summary: '检查网页登录状态', parameters: webParam, responses: { 200: ok('登录状态', loginState), ...errors } },
    post: { ...secured, summary: '操作当前工作区的登录窗口，手动完成登录', parameters: webParam, requestBody: body(loginCommand),
      responses: { 200: ok('状态或登录窗口画面', loginState), ...errors } },
  },
  '/site/runs': { post: { ...secured, summary: '使用个人配置测试选定平台', requestBody: body(siteRun),
    responses: { 202: { description: '已接受', content: { 'application/json': { schema: { $ref:'#/components/schemas/Accepted' } } } },
      ...errors, 409: { description: '尚未就绪或已有测试执行中' } } } },
  '/site/runs/{run_id}': { get: { ...secured, summary: '查询自己的测试结果',
    parameters: [{ in:'path', name:'run_id', required:true, schema:{type:'string'} }],
    responses: { 200: { description:'测试进度', content: { 'application/json': { schema: { $ref:'#/components/schemas/Run' } } } },
      ...errors, 404: { description:'无权查看、已过期或不存在' } } } },
};
