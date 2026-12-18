import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Device } from './device.js';
import { Runs } from './runs.js';
import { askOfficial } from './official/index.js';
import { credentialSchema, type Credential, type Vault } from './vault.js';
import { isWeb, webPlatformSchema, type BrowserPlatform, type WebPlatform } from '../../../packages/contracts/types.js';
import { type LoginCommand, siteRun, managedRun } from './site-contract.js';
import { desktopTransport, type workerClient } from './worker-client.js';

export interface SiteOptions {
  devices?:Device;
  secret: string;
  origin: string;
  vault: Vault;
  workers: ReturnType<typeof workerClient>;
  fetchImpl?: typeof fetch;
  recoveryMs?: number;
  pollMs?: number;
  held?: (platform: BrowserPlatform) => boolean;
}

export function web(name: string) {
  const parsed = webPlatformSchema.safeParse(name);
  if (!parsed.success) throw new BadRequestException();
  return parsed.data;
}

export class Site {
  private readonly queues = new Map<string, Runs>();
  constructor(readonly options: SiteOptions, private readonly timeoutMs: number) {
    if (!/^[a-f0-9]{64}$/.test(options.secret)) throw new Error('Invalid VAULT_SECRET');
  }
  lookup(profile: string) { return this.queues.get(profile); }

  queue(profile: string) {
    for (const [id, runs] of this.queues) {
      if (runs.empty) { runs.onModuleDestroy(); this.queues.delete(id); }
    }
    const existing = this.lookup(profile);
    if (existing) return existing;
    const { vault, workers, fetchImpl, devices } = this.options;
    const runs = new Runs({
      width: devices?.width.bind(devices),
      dispatch: devices ? (p,q,signal,step,route)=>devices.ask(p,q,signal,profile,step,route) : undefined,
      timeoutMs: this.timeoutMs, pollMs:this.options.pollMs, recoveryMs:this.options.recoveryMs, held:this.options.held,
      // Native agents have already finished reading this turn's evidence.
      finalUnverified: p => desktopTransport(p) === 'native',
      ready: (p, signal) => workers.ready(p, signal, profile),
      ask: async (p, question, signal, continuation) => isWeb(p)
        ? workers.ask(p, question, signal, profile, continuation)
        : askOfficial(p, question, signal, fetchImpl, await vault.get(profile, p)),
    });
    this.queues.set(profile, runs);
    return runs;
  }
  onModuleDestroy() {
    for (const runs of this.queues.values()) runs.onModuleDestroy();
    this.queues.clear();
  }

  summary(profile: string) { return this.options.vault.summary(profile); }

  change(profile: string, input: unknown) {
    const credential = credentialSchema.safeParse(input);
    if (!credential.success) throw new BadRequestException('请检查 API Key 和模型名称');
    return this.setKey(profile, credential.data);
  }

  remove(profile: string) { return this.setKey(profile, null); }

  private async setKey(profile: string, value: Credential | null) {
    if (this.lookup(profile)?.running) throw new ConflictException('测试期间不能更改密钥');
    await this.options.vault.set(profile, 'deepseek', value);
    return this.summary(profile);
  }

  status(profile: string, platform: BrowserPlatform) {
    return this.options.workers.status(platform, AbortSignal.timeout(45_000), profile)
      .catch(() => ({ state: 'offline' }));
  }

  login(profile: string, platform: WebPlatform, command: LoginCommand) {
    if (command.action === 'disconnect' && this.lookup(profile)?.running) {
      throw new ConflictException('测试期间不能断开账号');
    }
    return this.options.workers.login(platform, profile, command).catch(() => ({ state: 'offline' }));
  }

  async submit(profile: string, input: unknown, deviceId?:string) {
    const payload = (this.options.recoveryMs ? managedRun : siteRun).safeParse(input);
    if (!payload.success) throw new BadRequestException('请选择平台并输入 1 至 10 条非空问题');
    const { questions, platforms } = payload.data;
    const { workers, vault } = this.options;
    const checks = await Promise.all(platforms.map(async p => deviceId
      ? isWeb(p) && this.options.devices?.ready(p,profile,deviceId)
      : isWeb(p)
      ? (!!this.options.recoveryMs && !desktopTransport(p)) || workers.ready(p, AbortSignal.timeout(45_000), profile).catch(() => false)
      : !!(await vault.get(profile, p))));
    if (!checks.every(Boolean)) throw new ConflictException('请刷新连接状态，先完成所选平台的配置或登录');
    const runs = this.queue(profile);
    if (runs.running && !this.options.devices) throw new ConflictException('当前工作区有测试执行中，请等待完成');
    return runs.submit(questions, platforms,undefined,undefined,{deviceId});
  }

  result(profile: string, id: string) {
    const run = this.lookup(profile)?.get(id);
    if (!run) throw new NotFoundException('测试已过期或不存在');
    return run;
  }
}
