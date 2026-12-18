import { loginCommand, loginState, siteRun } from './site-contract.js';
import { z } from 'zod';
import { officialPlatform, webPlatformSchema, requestSchema, createdSchema, runSchema, legacyPlatforms, resultSchema } from '../../../packages/contracts/types.js';

const siteJson = (model: z.ZodType) => ({ 'application/json': { schema: z.toJSONSchema(model, { target: 'openapi-3.0' }) } });
const ok = (description: string, shape: z.ZodType) => ({ description, content: siteJson(shape) });
const body = (shape: z.ZodType) => ({ required: true, content: siteJson(shape) });
const platform = (values: string[]) => [{ in: 'path', name: 'platform', required: true, schema: { type: 'string', enum: values } }];
const secured = { security: [{ workspace: [] }] };
const errors = { 400: { description: '输入不合法' }, 401: { description: '无效的本机工作区或来源' } };
const summary = z.object({ configured: z.boolean(), model: z.string() });
const config = ok('返回 DeepSeek 配置状态和模型名，不返回密钥', z.object({ deepseek: summary }));
const apiParam = platform(officialPlatform.options);
const webParam = platform(webPlatformSchema.options);
const sitePaths = {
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

const schema = (value: z.ZodType) => z.toJSONSchema(value, { target: 'openapi-3.0' });
const json = (name: string) => ({
  'application/json': { schema: { $ref: '#/components/schemas/' + name } },
});
const unauthorized = { description: 'Bearer Token 缺失或错误' };

// The standalone endpoints still run at most the four original platforms.
const maxItems = legacyPlatforms.length * 10;
const accepted = createdSchema.extend({total:z.number().int().min(1).max(maxItems)});
const run = runSchema.extend({
  total:accepted.shape.total, finished:z.number().int().min(0).max(maxItems),
  paused_platforms:z.array(webPlatformSchema),
  results:z.array(resultSchema.extend({platform:z.enum(legacyPlatforms)})),
});

export const openapi = {
  openapi: '3.0.3',
  info: {
    title: '四平台联网问答 API', version: '1.2.0',
    description: '豆包、元宝、千问使用网页登录，DeepSeek 使用官方 API。/v1/runs 固定调用全部四个平台，/site/runs 可选择平台。仅 completed 与 verified 同时成立时计为联网回答。',
  },
  security: [{ bearer: [] }],
  paths: {
    ...sitePaths,
    '/health': { get: { security: [], operationId: 'health', summary: '服务存活检查，不代表各平台可用',
      responses: { 200: { description: '服务在线' } } } },
    '/v1/runs': {
      post: {
        operationId: 'createRun', summary: '异步提交 1 至 10 题，原文及重复题保留',
        requestBody: { required: true, content: json('Questions') },
        responses: {
          202: { description: '批次已进入内存队列', content: json('Accepted') },
          400: { description: '请提交 1 至 10 条非空问题' },
          401: unauthorized,
          413: { description: '请求体过大' },
        },
      },
    },
    '/v1/runs/{run_id}': {
      get: {
        operationId: 'getRun', summary: '获取进度、当前结果与等待管理员登录的平台',
        description: 'question_index 从 0 开始。发送前等待登录的项不计入 finished。批次完成仅表示所有项已结束，结果保留 1 小时。',
        parameters: [{ in: 'path', name: 'run_id', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: '批次进度和按题号排序的结果', content: json('Run') },
          401: unauthorized,
          404: { description: '批次不存在、已过期或服务已重启' },
        },
      },
    },
  },
  components: {
    securitySchemes: { workspace: { type:'apiKey', name:'X-Workspace', in:'header' }, bearer: { type: 'http', scheme: 'bearer' } },
    schemas: { Questions: schema(requestSchema), Accepted: schema(accepted), Run: schema(run) },
  },
};
