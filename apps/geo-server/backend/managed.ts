import 'reflect-metadata';
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIPv4 } from 'node:net';
import { resolve } from 'node:path';
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode,
  HttpException, Inject, Module, NotFoundException, Param, Post, Put, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { z } from 'zod';
import { required } from '../../../packages/shared/config.js';
import { enrollDevice, deviceSettings } from './collectors.js';
import { customerCreate, customerUpdate, credentialAction, customerKind } from './customers.js';
import type { Device } from './device.js';
import { Ledger, sha, type Task } from './ledger.js';
import { desktopTransport, windowsQuark } from './worker-client.js';
import { Site, web, type SiteOptions } from './site.js';
import { Takeovers, connectDisplay } from './takeover.js';
import { browserPlatformSchema, isWeb, platforms, type BrowserPlatform, type WebPlatform, type Platform } from '../../../packages/contracts/types.js';
import { detectionRequest, internalRun, runId } from './site-contract.js';

type Request = IncomingMessage & { customer: Awaited<ReturnType<Ledger['customer']>> };

// The edge overwrites X-Real-IP. A direct caller cannot select its own source.
export function customerSource(peer: string | undefined, realIp: string | string[] | undefined, proxy?: string) {
  const address = peer?.replace(/^::ffff:/i, '');
  if (proxy && address === proxy) return typeof realIp === 'string' && isIPv4(realIp) ? realIp : undefined;
  return address && isIPv4(address) ? address : undefined;
}

function parseCustomer<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new BadRequestException('请检查客户信息、来源 IPv4 及配置版本');
  return parsed.data;
}
function browser(name:string) {
  const parsed = browserPlatformSchema.safeParse(name);
  if (!parsed.success) throw new BadRequestException();
  return parsed.data;
}
function remote(name:string) {
  if (desktopTransport(browser(name))) throw new ConflictException('请在采集机的原浏览器窗口中管理账号');
  return web(name);
}
function desktopDetails(platform:BrowserPlatform, status:object) {
  return platform==='qwen' && (process.env.GEO_DEVICE_DIGEST || windowsQuark(process.env.QWEN_WORKER_URL)) ? {...status,device:'windows'} : status;
}
const sessionName = 'geo_ops_session';
const recoveryMs = 10 * 60_000;
const lifetime = 12 * 3600;
const today = () => new Date(Date.now()+8*3600_000).toISOString().slice(0,10);
const uuid = (id: string) => {
  if (!runId.safeParse(id).success) throw new NotFoundException();
  return id;
};

class AdminSession {
  private readonly digest: Buffer;
  private readonly salt?: Buffer;
  private checking = false;
  constructor() {
    const verifier = process.env.ADMIN_LOGIN_VERIFIER;
    if (verifier) {
      const match = /^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(verifier);
      if (!match) throw Error('ADMIN_LOGIN_VERIFIER 格式无效');
      this.salt = Buffer.from(match[1]!, 'hex');
      this.digest = Buffer.from(match[2]!, 'hex');
    } else {
      const legacy = required('GEO_ADMIN_DIGEST');
      if (!/^[0-9a-f]{64}$/i.test(legacy)) throw Error('GEO_ADMIN_DIGEST 格式无效');
      this.digest = Buffer.from(legacy, 'hex');
    }
  }

  private async matches(password: string) {
    const salt = this.salt;
    if (!salt) return this.digest.length === 32 && timingSafeEqual(Buffer.from(sha(password),'hex'), this.digest);
    // A single operator session needs only one memory-intensive check at a time.
    if (this.checking) throw new HttpException('登录繁忙，请稍后重试',429);
    this.checking = true;
    try {
      const derived = await new Promise<Buffer>((resolve,reject) =>
        scrypt(password, salt, 64, {N:131072, r:8, p:1, maxmem:160*1024*1024},
          (err, key) => err ? reject(err) : resolve(key)));
      return timingSafeEqual(derived, this.digest);
    } finally { this.checking = false; }
  }
  private session?: { key:string; expires:number };
  private failures: number[] = [];
  private key(req: IncomingMessage) {
    return req.headers.cookie?.split(/;\s*/).find(c=>c.startsWith(sessionName+'='))?.split('=')[1];
  }

  valid(req: IncomingMessage) {
    return !!this.session && this.session.expires > Date.now() && this.session.key === this.key(req);
  }

  async login(body: unknown, res: ServerResponse) {
    const now = Date.now();
    this.failures = this.failures.filter(t => t > now-60_000);
    if (this.failures.length >= 8) throw new HttpException('登录尝试过多，请稍后重试',429);
    const account = z.strictObject({username:z.literal('admin'),password:z.string().min(1).max(256)}).safeParse(body);
    if (!account.success || !await this.matches(account.data.password)) {
      this.failures.push(now);
      throw new UnauthorizedException('账号或密码不正确');
    }
    this.failures = [];
    this.session = { key:randomBytes(32).toString('hex'), expires:now+lifetime*1000 };
    this.cookie(res,this.session.key,lifetime);
    return {authenticated:true};
  }

  logout(res: ServerResponse) {
    this.session = undefined;
    this.cookie(res,'',0);
    return {authenticated:false};
  }

  private cookie(res: ServerResponse, key: string, maxAge: number) {
    res.setHeader('Set-Cookie',sessionName+'='+key+'; Path=/ops; HttpOnly; SameSite=Strict; Max-Age='+maxAge);
  }
}

class Managed {
  readonly profile: string;
  readonly session = new AdminSession();
  readonly live:Takeovers;
  private readonly lastReady = new Map<BrowserPlatform,number>();
  private checking = false;
  // Coalesce concurrent identical requests even while the account checks are in progress.
  private accepting = new Map<string,{task:Task;receipt:Promise<{run_id:string;status:string;total:number}>}>();
  constructor(readonly site: Site, readonly ledger: Ledger, readonly devices?:Device) {
    this.profile = createHmac('sha256',site.options.secret).update('managed-platforms/v2').digest('hex');
    const {workers,origin}=site.options;
    this.live=new Takeovers({
      origin,valid:req=>this.session.valid(req),
      open:p=>workers.openLive(p,this.profile),
      release:p=>workers.closeLive(p,this.profile),
      connect:async (p,signal)=>connectDisplay(required(p.toUpperCase()+'_WORKER_URL'),
        required('WORKER_TOKEN'),this.profile,signal),
    });
    site.options.held=p=>p!=='kimi' && p!=='wenxin' && this.live.active(p);
  }
  private get busy() { return !!this.site.lookup(this.profile)?.running; }

  async exclusive<T>(operation: () => Promise<T>) {
    if (this.checking || this.busy) throw new ConflictException('已有任务执行中，请稍后重试');
    this.checking = true;
    try { return await operation(); } finally { this.checking = false; }
  }

  private async ready(platform: Platform) {
    const {workers,vault} = this.site.options;
    if (isWeb(platform)) {
      const ready=await workers.ready(platform,AbortSignal.timeout(12_000),this.profile).catch(()=>false);
      if (desktopTransport(platform)) return ready;
      if (ready) this.lastReady.set(platform,Date.now());
      return ready || (this.lastReady.get(platform) ?? 0) + recoveryMs > Date.now()
        || !!this.site.lookup(this.profile)?.alerts.some(item=>item.platform===platform);
    }
    return !!await vault.get(this.profile,platform).catch(()=>null);
  }

  forget(platform:WebPlatform) { this.lastReady.delete(platform); }

  async availability() {
    return {platforms: await Promise.all(platforms.map(async platform => ({
      platform,available:await this.ready(platform),
    })))};
  }

  async submit(customer: string, task: Task, version: number) {
    const {requestId,questions,platforms:selected} = task;
    const receipt = {run_id:requestId,status:'running',total:questions.length*selected.length};
    if (await this.ledger.exists(customer,task)) return receipt;
    const key=customer+':'+requestId;
    const current = this.accepting.get(key);
    if (current) {
      if (JSON.stringify(current.task)!==JSON.stringify(task)) throw new ConflictException('请求编号已使用');
      return current.receipt;
    }
    const submit=async () => {
      // A temporary web login gate belongs to the recovery window, not admission control.
      const ready = await Promise.all(selected.filter(p=>!isWeb(p)||desktopTransport(p)).map(p=>this.ready(p)));
      if (!ready.every(Boolean)) throw new ConflictException('所选平台暂不可用');
      await this.ledger.create(customer,task,version);
      this.site.queue(this.profile).submit(questions,selected,r=>this.ledger.record(customer,requestId,r),
        (p,i,reason)=>this.ledger.pause(customer,requestId,p,i,reason),{customer,requestId});
      return receipt;
    };
    const accepted=this.devices ? submit() : this.exclusive(submit);
    this.accepting.set(key,{task,receipt:accepted});
    try { return await accepted; } finally { this.accepting.delete(key); }
  }
}

@Controller('v2')
class ServiceApi {
  constructor(@Inject(Managed) private readonly managed: Managed) {}
  @Get('platforms')
  availability(@Req() req: Request) {
    // A successful empty availability result also replaces the workbench's previous readiness cache.
    if (req.customer.paused) return {platforms:platforms.map(platform=>({platform,available:false}))};
    return this.managed.availability();
  }

  @Post('runs') @HttpCode(202)
  submit(@Req() req: Request, @Body() input: unknown) {
    const task = detectionRequest.safeParse(input);
    if (!task.success) throw new BadRequestException('请检查请求编号、问题和平台');
    return this.managed.submit(req.customer.id,task.data,req.customer.version);
  }
  @Get('runs/:id')
  read(@Req() req: Request,@Param('id') id: string) {
    return this.managed.ledger.read(req.customer.id,uuid(id));
  }
  @Post('runs/:id/ack') @HttpCode(200)
  acknowledge(@Req() req: Request,@Param('id') id: string) {
    return this.managed.ledger.acknowledge(req.customer.id,uuid(id));
  }
}

@Controller('ops')
class Operations {
  constructor(@Inject(Managed) private readonly m: Managed) {}
  @Get('session')
  session(@Req() req: Request) { return {authenticated:this.m.session.valid(req),...(this.m.devices && this.m.session.valid(req)?{fleet:true}:{})}; }

  @Post('login') @HttpCode(200)
  async login(@Body() body: unknown, @Res({passthrough:true}) res:ServerResponse) {
    const result=await this.m.session.login(body,res);
    await this.m.live.closeAll();
    return result;
  }

  @Post('logout') @HttpCode(200)
  async logout(@Res({passthrough:true}) res:ServerResponse) {
    const result=this.m.session.logout(res);
    await this.m.live.closeAll();
    return result;
  }

  private fleet(){
    if(!this.m.devices)throw new NotFoundException();
    return this.m.devices;
  }
  @Get('devices')
  async devices(@Query('deviceId') id?:string){
    if(!this.m.devices)return {managed:false};
    const registry=this.m.ledger.collectors;
    const [inventory,attempts,today]=await Promise.all([
      this.m.devices.inventory(this.m.profile),registry.recent(id===undefined?undefined:uuid(id)),registry.today()
    ]);
    return {managed:true,...inventory,attempts,today};
  }
  @Post('devices') @HttpCode(201)
  async enroll(@Body() input:unknown){
    const devices=this.fleet();
    const parsed=enrollDevice.safeParse(input);
    if(!parsed.success)throw new BadRequestException('请核对设备名称和登记摘要');
    return devices.configure(await this.m.ledger.collectors.enroll(parsed.data));
  }
  @Put('devices/:id')
  async update(@Param('id') id:string,@Body() input:unknown){
    const devices=this.fleet();
    const parsed=deviceSettings.safeParse(input);
    if(!parsed.success)throw new BadRequestException('设备设置无效');
    if(!parsed.data.enabled && devices.busy(uuid(id)))throw new ConflictException('请先暂停调度并等待任务结束');
    return devices.configure(await this.m.ledger.collectors.update(uuid(id),parsed.data));
  }

  @Get('alerts')
  alerts() { return {items:this.m.site.lookup(this.m.profile)?.alerts ?? []}; }

  @Post('takeover/:platform') @HttpCode(200)
  open(@Req() req:Request,@Param('platform') name:string) {
    if(this.m.devices)throw new NotFoundException();
    return this.m.live.open(remote(name),req);
  }

  @Delete('takeover/:platform')
  close(@Param('platform') name:string,@Body() body:unknown) {
    if(this.m.devices)throw new NotFoundException();
    const parsed=z.strictObject({path:z.string().regex(/^\/ops\/live\/[0-9a-f]{48}$/)}).safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.m.live.close(remote(name),parsed.data.path);
  }

  @Get('tasks')
  tasks(@Query('page') page: unknown='1') {
    if (typeof page!=='string' || !/^[1-9]\d{0,5}$/.test(page)) throw new BadRequestException();
    return this.m.ledger.tasks(Number(page));
  }
  @Get('customers')
  async customers() {
    return {customers: await this.m.ledger.customers.list()};
  }
  @Post('customers')
  createCustomer(@Body() input:unknown) {
    return this.m.ledger.customers.create(parseCustomer(customerCreate,input));
  }
  @Put('customers/:id')
  updateCustomer(@Param('id') id:string, @Body() input:unknown) {
    return this.m.ledger.customers.update(uuid(id),parseCustomer(customerUpdate,input));
  }
  @Post('customers/:id/credentials')
  issueCredential(@Param('id') id:string, @Body() input:unknown) {
    return this.m.ledger.customers.issue(uuid(id),parseCustomer(credentialAction,input).version);
  }
  @Post('customers/:id/revoke') @HttpCode(200)
  revokeCredential(@Param('id') id:string, @Body() input:unknown) {
    return this.m.ledger.customers.revoke(uuid(id),parseCustomer(credentialAction,input).version);
  }
  @Get('usage')
  usage(@Query() raw:unknown) {
    const query = z.strictObject({start:z.iso.date().optional(),end:z.iso.date().optional(),
      customerId:runId.optional(),platform:z.enum(platforms).optional(),kind:customerKind.optional()}).safeParse(raw);
    if (!query.success) throw new BadRequestException('请检查统计条件');
    const {start=today(),end=today(),customerId,platform,kind} = query.data;
    if (start>end || start<'0001-01-01') throw new BadRequestException('请检查日期范围');
    return this.m.ledger.usage(start,end,customerId,platform,kind);
  }
  @Get('config')
  config() { return this.m.site.summary(this.m.profile); }

  @Put('config/deepseek')
  configure(@Body() input:unknown) {
    return this.m.exclusive(()=>this.m.site.change(this.m.profile,input));
  }
  @Delete('config/deepseek')
  remove() { return this.m.exclusive(()=>this.m.site.remove(this.m.profile)); }

  @Get('login/:platform')
  async state(@Param('platform') platform:string) {
    const selected=browser(platform);
    const status=await this.m.site.status(this.m.profile,selected);
    const transport=desktopTransport(selected);
    if (!transport) return status;
    return desktopDetails(selected, 'transport' in status && status.transport===transport ? status :
      {state:'offline',transport,held:false,reason:'offline'});
  }

  @Post('quark') @HttpCode(200)
  quark(@Body() input:unknown) {
    if (!desktopTransport('qwen')) throw new NotFoundException();
    return this.control('qwen',input);
  }

  @Post('native/:platform') @HttpCode(200)
  native(@Param('platform') name:string,@Body() input:unknown) {
    const selected=browser(name);
    if (desktopTransport(selected)!=='native') throw new NotFoundException();
    return this.control(selected,input);
  }

  private async control(platform:BrowserPlatform,input:unknown) {
    if(this.m.devices)throw new NotFoundException();
    const parsed=z.strictObject({action:z.enum(['open','close'])}).safeParse(input);
    if (!parsed.success) throw new BadRequestException();
    const workers=this.m.site.options.workers;
    const status=await (parsed.data.action==='open' ? workers.openLive : workers.closeLive)(platform,this.m.profile)
      .catch(()=>null);
    if (!status || !status.transport || status.transport!==desktopTransport(platform)) throw new HttpException('采集服务未连接',503);
    return desktopDetails(platform,status);
  }

  @Post('login/:platform') @HttpCode(200)
  action(@Param('platform') platform:string,@Body() input:unknown) {
    if(this.m.devices)throw new NotFoundException();
    const selected=remote(platform);
    if (!z.strictObject({action:z.literal('disconnect')}).safeParse(input).success) throw new BadRequestException();
    if (this.m.live.active(selected)) throw new ConflictException('请先结束接管');
    return this.m.exclusive(async()=>{
      const status=await this.m.site.login(this.m.profile,selected,{action:'disconnect'});
      if (status.state==='idle') this.m.forget(selected);
      return status;
    });
  }

  // Internal tests share the accounts and scheduler but never write to the customer ledger.
  @Post('runs') @HttpCode(202)
  test(@Body() input:unknown) {
    if(!this.m.devices)return this.m.exclusive(()=>this.m.site.submit(this.m.profile,input));
    const parsed=internalRun.safeParse(input);
    if(!parsed.success)throw new BadRequestException('请核对采集设备、问题和平台');
    const {deviceId,...task}=parsed.data;
    return this.m.site.submit(this.m.profile,task,deviceId);
  }

  @Get('runs/:id')
  result(@Param('id') id:string) { return this.m.site.result(this.m.profile,id); }
}

@Controller()
class Health {
  constructor(@Inject(Ledger) private readonly ledger: Ledger) {}
  @Get('health')
  async health() {
    await this.ledger.reader.query('SELECT id FROM customers LIMIT 0');
    return {status:'ok'};
  }
}

export async function managedApi(options: SiteOptions, timeout: number, device?: Device) {
  const proxy = process.env.GEO_TRUSTED_PROXY_IP;
  if (proxy && !isIPv4(proxy)) throw new Error('GEO_TRUSTED_PROXY_IP 只接受单个网关 IPv4');
  const site = new Site({recoveryMs,...options,devices:device},timeout);
  const ledger = new Ledger(options.secret);
  if(device)await device.init(ledger.collectors);
  const managed = new Managed(site,ledger,device);
  const host = new URL(options.origin).host;
  @Module({controllers:[Health,Operations,ServiceApi],providers:[
    ...(device ? [{provide:'WindowsDevice',useValue:device}] : []),
    {provide:Managed,useValue:managed},{provide:Takeovers,useValue:managed.live},{provide:Ledger,useValue:ledger},{provide:Site,useValue:site},
  ]})
  class Detector {}
  const app = await NestFactory.create<NestExpressApplication>(Detector,{logger:false,abortOnError:false,bodyParser:false});
  app.useBodyParser('json',{limit:'256kb'});
  app.use((_req:IncomingMessage,res:ServerResponse,next:()=>void)=>{
    res.setHeader('Cache-Control','no-store');
    const websocketOrigin=options.origin.replace(/^http/,'ws');
    res.setHeader('Content-Security-Policy',`default-src 'self'; connect-src 'self' ${websocketOrigin}; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'`);
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    next();
  });
  if (device) device.bind(app.getHttpServer());
  else managed.live.bind(app.getHttpServer());
  app.useStaticAssets(resolve('dist/ops'));
  app.useStaticAssets(resolve('frontend/images'), {prefix:'/images/'});
  app.useStaticAssets(resolve('frontend/ops'));
  app.useGlobalGuards({async canActivate(ctx) {
    if (ctx.getClass()===Health) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const {headers,method} = req;
    if (ctx.getClass()===ServiceApi) {
      const source = customerSource(req.socket.remoteAddress,headers['x-real-ip'],proxy);
      req.customer = await ledger.customer(headers.authorization,source);
      if (req.customer.paused && ctx.getHandler() === ServiceApi.prototype.submit) throw new ForbiddenException();
      const expected = headers['x-expected-customer-id'];
      if (expected!==undefined && expected!==req.customer.id) throw new ForbiddenException();
      return true;
    }
    if (headers.host!==host || (headers.origin && headers.origin!==options.origin)
        || (headers['sec-fetch-site'] && headers['sec-fetch-site']!=='same-origin')
        || (method!=='GET' && headers.origin!==options.origin)) throw new ForbiddenException();
    if (ctx.getHandler() === Operations.prototype.session || ctx.getHandler() === Operations.prototype.login) return true;
    if (!managed.session.valid(req)) throw new UnauthorizedException();
    return true;
  }});
  return app;
}
