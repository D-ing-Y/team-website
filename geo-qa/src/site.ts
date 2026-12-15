import { createHmac } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject,
  NotFoundException, Param, Post, Put, Req, UnauthorizedException } from '@nestjs/common';
import { Runs } from './runs.js';
import { askOfficial } from './official/index.js';
import { credentialSchema, type Vault } from './vault.js';
import { isWeb, officialPlatform, webPlatformSchema } from './types.js';
import { loginCommand, siteRun } from './site-contract.js';
import type { workerClient } from './worker-client.js';

export interface SiteOptions {
  secret: string;
  origin: string;
  vault: Vault;
  workers: ReturnType<typeof workerClient>;
  fetchImpl?: typeof fetch;
}
type WebRequest = IncomingMessage & { profile: string };

export class Site {
  private readonly queues = new Map<string, Runs>();
  private readonly host: string;
  constructor(readonly options: SiteOptions, private readonly timeoutMs: number) {
    if (!/^[a-f0-9]{64}$/.test(options.secret)) throw new Error('Invalid VAULT_SECRET');
    this.host = new URL(options.origin).host;
  }
  authenticate(request: WebRequest) {
    const id = request.headers['x-workspace'];
    const origin = request.headers.origin;
    if (request.headers.host !== this.host ||
        ((request.method !== 'GET' || origin) && origin !== this.options.origin) ||
        typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new UnauthorizedException();
    request.profile = createHmac('sha256', this.options.secret).update('workspace:' + id).digest('hex');
    return true;
  }
  lookup(profile: string) { return this.queues.get(profile); }

  queue(profile: string) {
    for (const [id, runs] of this.queues) {
      if (runs.empty) { runs.onModuleDestroy(); this.queues.delete(id); }
    }
    const existing = this.lookup(profile);
    if (existing) return existing;
    const { vault, workers, fetchImpl } = this.options;
    const runs = new Runs({
      timeoutMs: this.timeoutMs,
      ready: (p, signal) => workers.ready(p, signal, profile),
      ask: async (p, question, signal) => isWeb(p)
        ? workers.ask(p, question, signal, profile)
        : askOfficial(p, question, signal, fetchImpl, await vault.get(profile, p)),
    });
    this.queues.set(profile, runs);
    return runs;
  }
  onModuleDestroy() {
    for (const runs of this.queues.values()) runs.onModuleDestroy();
    this.queues.clear();
  }
}

@Controller('site')
export class SiteController {
  constructor(@Inject(Site) private readonly site: Site) {}

  @Get('config')
  summary(@Req() req: WebRequest) {
    return this.site.options.vault.summary(req.profile);
  }

  @Put('config/:provider')
  async change(@Req() req: WebRequest, @Param('provider') name: string, @Body() body: unknown) {
    const platform = officialPlatform.safeParse(name);
    const credential = credentialSchema.safeParse(body);
    if (!platform.success || !credential.success) throw new BadRequestException('请检查 API Key 和模型名称');
    if (this.site.lookup(req.profile)?.running) throw new ConflictException('测试期间不能更换密钥');
    await this.site.options.vault.set(req.profile, platform.data, credential.data);
    return this.summary(req);
  }

  @Delete('config/:provider')
  async remove(@Req() req: WebRequest, @Param('provider') name: string) {
    const platform = officialPlatform.safeParse(name);
    if (!platform.success) throw new BadRequestException();
    if (this.site.lookup(req.profile)?.running) throw new ConflictException('测试期间不能移除密钥');
    await this.site.options.vault.set(req.profile, platform.data, null);
    return this.summary(req);
  }

  @Get('login/:provider')
  async status(@Req() req: WebRequest, @Param('provider') name: string) {
    const platform = webPlatformSchema.safeParse(name);
    if (!platform.success) throw new BadRequestException();
    return this.site.options.workers.status(platform.data, AbortSignal.timeout(45_000), req.profile)
      .catch(() => ({ state: 'offline' }));
  }

  @Post('login/:provider')
  @HttpCode(200)
  async login(@Req() req: WebRequest, @Param('provider') name: string, @Body() body: unknown) {
    const platform = webPlatformSchema.safeParse(name);
    const action = loginCommand.safeParse(body);
    if (!platform.success || !action.success) throw new BadRequestException();
    if (action.data.action === 'disconnect' && this.site.lookup(req.profile)?.running) {
      throw new ConflictException('测试期间不能断开账号');
    }
    return this.site.options.workers.login(platform.data, req.profile, action.data)
      .catch(() => ({ state: 'offline' }));
  }

  @Post('runs')
  @HttpCode(202)
  async submit(@Req() req: WebRequest, @Body() input: unknown) {
    const payload = siteRun.safeParse(input);
    if (!payload.success) throw new BadRequestException('请选择平台并输入 1 至 10 条非空问题');
    const { questions, platforms } = payload.data;
    const { workers, vault } = this.site.options;
    const checks = await Promise.all(platforms.map(async p => isWeb(p)
      ? workers.ready(p, AbortSignal.timeout(45_000), req.profile).catch(() => false)
      : !!(await vault.get(req.profile, p))));
    if (!checks.every(Boolean)) throw new ConflictException('请刷新连接状态，先完成所选平台的配置或登录');
    const runs = this.site.queue(req.profile);
    if (runs.running) throw new ConflictException('当前工作区有测试执行中，请等待完成');
    return runs.submit(questions, platforms);
  }

  @Get('runs/:id')
  result(@Req() req: WebRequest, @Param('id') id: string) {
    const run = this.site.lookup(req.profile)?.get(id);
    if (!run) throw new NotFoundException('测试已过期或不存在');
    return run;
  }
}
