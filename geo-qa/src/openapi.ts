import { sitePaths } from './site-contract.js';
import { z } from 'zod';
import { requestSchema, createdSchema, runSchema } from './types.js';

const schema = (value: z.ZodType) => z.toJSONSchema(value, { target: 'openapi-3.0' });
const json = (name: string) => ({
  'application/json': { schema: { $ref: '#/components/schemas/' + name } },
});
const unauthorized = { description: 'Bearer Token 缺失或错误' };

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
    schemas: { Questions: schema(requestSchema), Accepted: schema(createdSchema), Run: schema(runSchema) },
  },
};
