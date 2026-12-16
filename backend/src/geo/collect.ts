import 'reflect-metadata';
import {
  BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, HttpException, Module,
  OnModuleDestroy, OnModuleInit, Param, Post, Put, ServiceUnavailableException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { identity } from './auth.js';
import { Sync } from './sync.js';
import type { Method } from './provider.js';

function checkProvider(name: string) {
  if (!['doubao', 'qwen', 'yuanbao'].includes(name)) throw new BadRequestException('无效网页平台');
  return 'login/' + name;
}

@Controller()
class Collector implements OnModuleInit, OnModuleDestroy {
  private readonly sync = new Sync();
  private timer?: NodeJS.Timeout;

  onModuleInit() {
    void this.sync.tick();
    this.timer = setInterval(() => void this.sync.tick(), 3000);
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.sync.db.end();
  }

  @Get('health')
  async health() {
    try { await this.sync.db.query('SELECT id FROM geo.run LIMIT 0'); }
    catch { throw new ServiceUnavailableException(); }
    return { status: 'ok' };
  }

  @Post('api/geo/runs')
  @HttpCode(202)
  async submit(@Headers('authorization') auth: string, @Body() raw: unknown) {
    try {
      return await this.sync.submit(identity(auth, true), raw);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('未能确认提交结果，请先查看历史');
    }
  }

  private async config(auth: string, method: Method, body?: unknown) {
    const result = await this.sync.current.request(identity(auth, true),
      method === 'GET' ? 'config' : 'config/deepseek', method, body);
    const state = result.deepseek as { configured: boolean; model: string };
    if (typeof state?.configured !== 'boolean' || typeof state.model !== 'string') throw new ServiceUnavailableException();
    return { deepseek: { configured: state.configured, model: state.model } };
  }

  @Get('api/geo/qa/config')
  summary(@Headers('authorization') auth: string) { return this.config(auth, 'GET'); }

  @Put('api/geo/qa/config/deepseek')
  configure(@Headers('authorization') auth: string, @Body() body: unknown) {
    return this.config(auth, 'PUT', body);
  }

  @Delete('api/geo/qa/config/deepseek')
  remove(@Headers('authorization') auth: string) { return this.config(auth, 'DELETE'); }

  private async login(auth: string, name: string, command?: unknown) {
    const result = await this.sync.current.request(identity(auth, true), checkProvider(name),
      command ? 'POST' : 'GET', command);
    const { state, image, width, height, error } = result;
    return { state, width, height, error,
      image: command && typeof image === 'string' && image.startsWith('data:image/jpeg;base64,') ? image : undefined };
  }

  @Get('api/geo/qa/login/:name')
  status(@Headers('authorization') auth: string, @Param('name') name: string) {
    return this.login(auth, name);
  }

  @Post('api/geo/qa/login/:name')
  @HttpCode(200)
  action(@Headers('authorization') auth: string, @Param('name') name: string, @Body() body: { text?: string }) {
    if (!body || typeof body !== 'object' || (body.text && body.text.length > 128)) throw new BadRequestException();
    return this.login(auth, name, body);
  }
}

@Module({ controllers: [Collector] })
class CollectorModule {}

const app = await NestFactory.create(CollectorModule, { logger: false });
app.enableShutdownHooks();
app.useGlobalGuards({
  canActivate(ctx) {
    const http = ctx.switchToHttp();
    http.getResponse().setHeader('Cache-Control', 'no-store');
    const req = http.getRequest();
    if (req.path === '/health') return true;
    identity(req.headers.authorization, true);
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return false;
    const origin = req.headers.origin;
    return !origin || origin === 'http://' + req.headers.host || origin === 'https://' + req.headers.host;
  },
});
await app.listen(3000, '0.0.0.0');
