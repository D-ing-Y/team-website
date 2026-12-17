import 'reflect-metadata';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode,
  HttpException, Inject, Module, NotFoundException, Param, Post, Put, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { z } from 'zod';
import { required } from './config.js';
import { Ledger, sha, type Task } from './ledger.js';
import { Site, web, type SiteOptions } from './site.js';
import { Takeovers, connectDisplay } from './takeover.js';
import { isWeb, platforms, type WebPlatform, type Platform } from './types.js';
import { detectionRequest, runId } from './site-contract.js';

type Request = IncomingMessage & { customer: string };
const quark=(p:string)=>p==='qwen' && process.env.QWEN_TRANSPORT==='quark';
const sessionName = 'geo_ops_session';
const recoveryMs = 10 * 60_000;
const lifetime = 12 * 3600;
const today = () => new Date(Date.now()+8*3600_000).toISOString().slice(0,10);
const uuid = (id: string) => {
  if (!runId.safeParse(id).success) throw new NotFoundException();
  return id;
};

class AdminSession {
  private readonly digest = Buffer.from(required('GEO_ADMIN_DIGEST'), 'hex');
  private session?: { key:string; expires:number };
  private failures: number[] = [];
  private key(req: IncomingMessage) {
    return req.headers.cookie?.split(/;\s*/).find(c=>c.startsWith(sessionName+'='))?.split('=')[1];
  }

  valid(req: IncomingMessage) {
    return !!this.session && this.session.expires > Date.now() && this.session.key === this.key(req);
  }

  login(body: unknown, res: ServerResponse) {
    const now = Date.now();
    this.failures = this.failures.filter(t => t > now-60_000);
    if (this.failures.length >= 8) throw new HttpException('登录尝试过多，请稍后重试',429);
    const account = z.strictObject({username:z.literal('DingYi'),password:z.string().min(1).max(256)}).safeParse(body);
    if (!account.success || this.digest.length!==32 ||
        !timingSafeEqual(Buffer.from(sha(account.data.password),'hex'), this.digest)) {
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
  private readonly lastReady = new Map<WebPlatform,number>();
  private checking = false;
  // Coalesce concurrent identical requests even while the account checks are in progress.
  private accepting?: {customer:string;task:Task;receipt:Promise<{run_id:string;status:string;total:number}>};
  constructor(readonly site: Site, readonly ledger: Ledger) {
    this.profile = createHmac('sha256',site.options.secret).update('managed-platforms/v2').digest('hex');
    const {workers,origin}=site.options;
    this.live=new Takeovers({
      origin,valid:req=>this.session.valid(req),
      open:p=>workers.openLive(p,this.profile),
      release:p=>workers.closeLive(p,this.profile),
      connect:async (p,signal)=>connectDisplay(required(p.toUpperCase()+'_WORKER_URL'),
        required('WORKER_TOKEN'),this.profile,signal),
    });
    site.options.held=p=>this.live.active(p);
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
      if (quark(platform)) return ready;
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

  async submit(customer: string, task: Task) {
    const {requestId,questions,platforms:selected} = task;
    const receipt = {run_id:requestId,status:'running',total:questions.length*selected.length};
    if (await this.ledger.exists(customer,task)) return receipt;
    const current = this.accepting;
    if (current?.customer===customer && current.task.requestId===requestId) {
      if (JSON.stringify(current.task)!==JSON.stringify(task)) throw new ConflictException('请求编号已使用');
      return current.receipt;
    }
    if (current) throw new ConflictException('已有任务执行中');
    const accepted = this.exclusive(async () => {
      // A temporary web login gate belongs to the recovery window, not admission control.
      const ready = await Promise.all(selected.filter(p=>!isWeb(p)||quark(p)).map(p=>this.ready(p)));
      if (!ready.every(Boolean)) throw new ConflictException('所选平台暂不可用');
      await this.ledger.create(customer,task);
      this.site.queue(this.profile).submit(questions,selected,r=>this.ledger.record(customer,requestId,r),
        (p,i,reason)=>this.ledger.pause(customer,requestId,p,i,reason));
      return receipt;
    });
    this.accepting = {customer,task,receipt:accepted};
    try { return await accepted; } finally { this.accepting = undefined; }
  }
}

@Controller('v2')
class ServiceApi {
  constructor(@Inject(Managed) private readonly managed: Managed) {}
  @Get('platforms')
  availability() { return this.managed.availability(); }

  @Post('runs') @HttpCode(202)
  submit(@Req() req: Request, @Body() input: unknown) {
    const task = detectionRequest.safeParse(input);
    if (!task.success) throw new BadRequestException('请检查请求编号、问题和平台');
    return this.managed.submit(req.customer,task.data);
  }
  @Get('runs/:id')
  read(@Req() req: Request,@Param('id') id: string) {
    return this.managed.ledger.read(req.customer,uuid(id));
  }
  @Post('runs/:id/ack') @HttpCode(200)
  acknowledge(@Req() req: Request,@Param('id') id: string) {
    return this.managed.ledger.acknowledge(req.customer,uuid(id));
  }
}

@Controller('ops')
class Operations {
  constructor(@Inject(Managed) private readonly m: Managed) {}
  @Get('session')
  session(@Req() req: Request) { return {authenticated:this.m.session.valid(req)}; }

  @Post('login') @HttpCode(200)
  async login(@Body() body: unknown, @Res({passthrough:true}) res:ServerResponse) {
    const result=this.m.session.login(body,res);
    await this.m.live.closeAll();
    return result;
  }

  @Post('logout') @HttpCode(200)
  async logout(@Res({passthrough:true}) res:ServerResponse) {
    const result=this.m.session.logout(res);
    await this.m.live.closeAll();
    return result;
  }

  @Get('alerts')
  alerts() { return {items:this.m.site.lookup(this.m.profile)?.alerts ?? []}; }

  @Post('takeover/:platform') @HttpCode(200)
  open(@Req() req:Request,@Param('platform') name:string) {
    if (quark(name)) throw new ConflictException('请使用本机夸克接管');
    return this.m.live.open(web(name),req);
  }

  @Delete('takeover/:platform')
  close(@Param('platform') name:string,@Body() body:unknown) {
    const parsed=z.strictObject({path:z.string().regex(/^\/ops\/live\/[0-9a-f]{48}$/)}).safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.m.live.close(web(name),parsed.data.path);
  }

  @Get('tasks')
  tasks(@Query('page') page: unknown='1') {
    if (typeof page!=='string' || !/^[1-9]\d{0,5}$/.test(page)) throw new BadRequestException();
    return this.m.ledger.tasks(Number(page));
  }
  @Get('usage')
  usage(@Query() raw:unknown) {
    const query = z.strictObject({start:z.iso.date().optional(),end:z.iso.date().optional(),
      customerId:runId.optional(),platform:z.enum(platforms).optional()}).safeParse(raw);
    if (!query.success) throw new BadRequestException('请检查统计条件');
    const {start=today(),end=today(),customerId,platform} = query.data;
    if (start>end || start<'0001-01-01') throw new BadRequestException('请检查日期范围');
    return this.m.ledger.usage(start,end,customerId,platform);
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
    const status=await this.m.site.status(this.m.profile,web(platform));
    if (!quark(platform)) return status;
    return 'transport' in status && status.transport==='quark' ? status :
      {state:'offline',transport:'quark',held:false,reason:'offline'};
  }

  @Post('quark') @HttpCode(200)
  async control(@Body() input:unknown) {
    if (!quark('qwen')) throw new NotFoundException();
    const parsed=z.strictObject({action:z.enum(['open','close'])}).safeParse(input);
    if (!parsed.success) throw new BadRequestException();
    const workers=this.m.site.options.workers;
    const status=await (parsed.data.action==='open' ? workers.openLive : workers.closeLive)('qwen',this.m.profile)
      .catch(()=>null);
    if (status?.transport!=='quark') throw new HttpException('夸克采集服务未连接',503);
    return status;
  }

  @Post('login/:platform') @HttpCode(200)
  action(@Param('platform') platform:string,@Body() input:unknown) {
    const selected=web(platform);
    if (quark(selected)) throw new ConflictException('请在本机夸克中管理账号');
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
  test(@Body() input:unknown) { return this.m.exclusive(()=>this.m.site.submit(this.m.profile,input)); }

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

export async function managedApi(options: SiteOptions, timeout: number) {
  const site = new Site({recoveryMs,...options},timeout);
  const ledger = new Ledger(options.secret);
  const managed = new Managed(site,ledger);
  const host = new URL(options.origin).host;
  @Module({controllers:[Health,Operations,ServiceApi],providers:[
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
  managed.live.bind(app.getHttpServer());
  app.useStaticAssets(resolve('dist/ops'));
  app.useStaticAssets(resolve('public/images'), {prefix:'/images/'});
  app.useStaticAssets(resolve('public/ops'));
  app.useGlobalGuards({async canActivate(ctx) {
    if (ctx.getClass()===Health) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const {headers,method} = req;
    if (ctx.getClass()===ServiceApi) {
      req.customer = await ledger.customer(headers.authorization);
      const expected = headers['x-expected-customer-id'];
      if (expected!==undefined && expected!==req.customer) throw new ForbiddenException();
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
