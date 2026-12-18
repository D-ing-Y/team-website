import type { Collector,Collectors,Route } from './collectors.js';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import type { SiteOptions } from './site.js';
import { managedRun, workerState, type LoginState } from './site-contract.js';
import { browserPlatformSchema, continuationSchema, failure, outcomeSchema, retryBeforeSend,
  sourceSchema, type BrowserPlatform, type Continuation, type Outcome } from '../../../packages/contracts/types.js';

const hex = /^[a-f0-9]{64}$/;
const pull = z.strictObject({
  type: z.literal('pull'),
  platforms: z.array(browserPlatformSchema).min(1).max(browserPlatformSchema.options.length)
    .refine(items => new Set(items).size === items.length),
});
const identity = { id: z.uuid(), platform: browserPlatformSchema };
const reply = z.discriminatedUnion('ok', [
  z.strictObject({ ...identity, ok: z.literal(true), data: z.unknown() }),
  z.strictObject({ ...identity, ok: z.literal(false) }),
]);
const state = z.strictObject({
  platform: browserPlatformSchema, state: workerState.shape.state,
  transport: z.enum(['native', 'quark']), held: z.boolean(), ready: z.boolean(),
  reason: workerState.shape.reason.unwrap(), model: z.enum(['quick', 'max']).optional(),
});
const link = z.string().refine(value => {
  const url = URL.parse(value);
  return !!url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
});
const metadata = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));
// Permit local timing and source diagnostics, but strip them before storage.
const outcome = z.strictObject({
  ...outcomeSchema.shape,
  sources: z.array(z.strictObject({ ...sourceSchema.shape, url: link })),
  citations: z.array(z.strictObject({ rank: z.number().int().positive(), url: link, tags: z.array(z.string()) })).optional(),
  diagnostics: metadata.optional(), measurement: metadata.optional(),
}).transform(({ diagnostics, measurement, ...data }) => data);
type Command = { op: 'ready' }
  | { op: 'ask'; question: string; continuation: Continuation };
type Pending = { platform: BrowserPlatform; finish: (data?: unknown) => void };
const budget = 10 * 60_000;

type Peer = {
  config:Collector; socket?:WebSocket; platforms:Set<BrowserPlatform>;
  states:Map<BrowserPlatform,LoginState>; active:Set<BrowserPlatform>;
  pending:Map<string,Pending>; seen?:number; connected?:number; version?:string; last:number;
};
type Pin={deviceId:string;until:number};
const offline: LoginState = {state:'offline'};

export class Device {
  private readonly hub = new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:1024*1024});
  private readonly peers=new Map<string,Peer>();
  private readonly pins=new Map<string,Pin>();
  private server?:Server;
  private store?:Collectors;
  private order=0;

  constructor(private readonly digest:string) {
    if(!hex.test(digest))throw Error('Invalid device credential digest');
    this.configure({id:'00000000-0000-4000-8000-000000000001',name:'GEO-WIN-01',enabled:true,paused:false,
      capacity:2,priority:5,disabled:[],digest});
  }
  async init(store:Collectors){
    this.store=store;
    for(const config of await store.load(this.digest))this.configure(config);
  }
  configure(config:Collector){
    let node=this.peers.get(config.id);
    if(!node){
      node={config,platforms:new Set(),states:new Map(),active:new Set(),pending:new Map(),last:0};
      this.peers.set(config.id,node);
    }
    node.config=config;
    if(!config.enabled && node.socket)this.drop(node,node.socket);
    return {id:config.id};
  }
  busy(id:string){return !!this.peers.get(id)?.active.size;}
  bind(server:Server){
    if(this.server)throw Error('Device already bound');
    this.server=server;
    server.on('upgrade',this.upgrade);
  }
  private readonly upgrade=(req:IncomingMessage,socket:Duplex,head:Buffer)=>{
    const reject=(status:string)=>socket.end('HTTP/1.1 '+status+'\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    socket.on('error',()=>socket.destroy());
    if(req.url!=='/device/v1')return reject('404 Not Found');
    const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization??'')?.[1];
    if(!token || req.headersDistinct.authorization?.length!==1 || req.headers.origin!==undefined)return reject('403 Forbidden');
    const digest=createHash('sha256').update(token).digest();
    const node=[...this.peers.values()].find(n=>timingSafeEqual(Buffer.from(n.config.digest,'hex'),digest));
    if(!node?.config.enabled)return reject('403 Forbidden');
    if(node.socket)return reject('409 Conflict');
    this.hub.handleUpgrade(req,socket,head,ws=>{
      const version=req.headers['x-geo-version'];
      node.version=typeof version==='string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version)?version:undefined;
      this.connect(node,ws);
    });
  };
  private connect(node:Peer,ws:WebSocket){
    node.socket=ws;
    node.connected=node.seen=Date.now();
    const heartbeat=setInterval(()=>{
      if(node.socket!==ws || !node.platforms.size || Date.now()-node.seen!>=45000)return this.drop(node,ws);
      ws.ping();
    },15000).unref();
    ws.on('pong',()=>{if(node.socket===ws)node.seen=Date.now();});
    ws.on('error',()=>this.drop(node,ws));
    ws.once('close',()=>{clearInterval(heartbeat);this.drop(node,ws);});
    ws.on('message',(frame,binary)=>{
      if(node.socket!==ws || binary)return this.drop(node,ws);
      let raw:unknown;
      try{raw=JSON.parse(frame.toString());}catch{return this.drop(node,ws);}
      if(!node.platforms.size){
        const registration=pull.safeParse(raw);
        if(!registration.success)return this.drop(node,ws);
        node.platforms=new Set(registration.data.platforms);
        return;
      }
      const msg=reply.safeParse(raw);
      if(!msg.success)return this.drop(node,ws);
      const result=msg.data;
      const call=node.pending.get(result.id);
      if(!call)return;
      if(call.platform!==result.platform)return this.drop(node,ws);
      call.finish(result.ok?result.data:undefined);
    });
  }
  private drop(node:Peer,ws:WebSocket){
    if(node.socket!==ws)return;
    node.socket=undefined;
    node.platforms.clear();
    node.states.clear();
    for(const call of node.pending.values())call.finish();
    ws.terminate();
  }
  onModuleDestroy(){
    this.server?.off('upgrade',this.upgrade);
    for(const n of this.peers.values())if(n.socket)this.drop(n,n.socket);
    this.hub.close();
    this.pins.clear();
  }
  // Undefined means definitely not dispatched. After ws.send, timeout, malformed
  // replies and socket loss all mean that a submission may already have occurred.
  private send(node:Peer, platform: BrowserPlatform, profile: string | undefined, command: Command, signal: AbortSignal,id=randomUUID()) {
    const ws = node.socket;
    if (!ws || ws.readyState !== WebSocket.OPEN || !node.platforms.has(platform) || !profile ||
        !hex.test(profile) || signal.aborted || node.pending.size >= 32 || ws.bufferedAmount >= 512 * 1024) return;
    return new Promise<unknown>(resolve => {
      const finish = (data?: unknown) => {
        if (!node.pending.delete(id)) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        resolve(data);
      };
      const abort = () => finish();
      const timer = setTimeout(abort, command.op === 'ask' ? budget : 12_000).unref();
      signal.addEventListener('abort', abort, { once: true });
      node.pending.set(id, { platform, finish });
      try {
        ws.send(JSON.stringify({ id, platform, profile, ...command }), error => { if (error) this.drop(node,ws); });
      } catch { this.drop(node,ws); }
    });
  }

  private available(node:Peer,p:BrowserPlatform){
    const c=node.config;
    return node.platforms.has(p)&&c.enabled&&!c.paused&&!c.disabled.includes(p);
  }
  width(p:BrowserPlatform){
    return [...this.peers.values()].filter(n=>this.available(n,p) && n.states.get(p)?.state==='ready'
      && !n.active.has(p) && n.active.size<n.config.capacity).length;
  }
  private async probe(node:Peer,p:BrowserPlatform,signal:AbortSignal,profile?:string){
    const ws=node.socket;
    const data=state.safeParse(await this.send(node,p,profile,{op:'ready'},signal));
    const s=data.data;
    const value=s && s.platform===p && s.transport===(p==='qwen'?'quark':'native') &&
      s.ready===(s.state==='ready') && !(s.ready && (s.held || s.reason)) ? workerState.parse(s) : offline;
    if(ws!==node.socket)return offline;
    node.states.set(p,value);
    return value;
  }
  private async status(p:BrowserPlatform,signal:AbortSignal,profile?:string,deviceId?:string){
    const nodes=[...this.peers.values()].filter(n=>(!deviceId||n.config.id===deviceId)&&this.available(n,p));
    const statuses=await Promise.all(nodes.map(n=>this.probe(n,p,signal,profile)));
    return statuses.find(s=>s.state==='ready')??statuses[0]??offline;
  }
  async inventory(profile:string){
    const signal=AbortSignal.timeout(5000);
    const items=await Promise.all([...this.peers.values()].map(async n=>{
      await Promise.all([...n.platforms].map(p=>this.probe(n,p,signal,profile)));
      const {digest,...config}=n.config;
      return {...config,online:!!n.platforms.size,version:n.version??null,
        connectedAt:n.socket?n.connected:null,lastSeen:n.seen??null,
        platforms:[...n.platforms].map(platform=>{
          const state=n.states.get(platform);
          const busy=n.active.has(platform);
          const ready=this.available(n,platform)&&state?.state==='ready';
          return {platform,state:state?.reason||state?.state||'offline',busy,ready,
            idle:ready&&!busy&&n.active.size<config.capacity};
        })};
    }));
    return {items};
  }
  async ask(p:BrowserPlatform,question:string,signal:AbortSignal,profile?:string,step?:Continuation,route:Route={}){
    if(!step || !continuationSchema.safeParse(step).success || !managedRun.shape.questions.element.safeParse(question).success)
      return failure('native_conflict');
    const key=[p,profile,step.key].join(':');
    const now=Date.now();
    for(const [id,pin] of this.pins)if(pin.until<=now)this.pins.delete(id);
    const prior=this.pins.get(key);
    if(!step.resume && prior)return failure('send_uncertain');
    if(step.resume && !prior)return failure('native_unbound');
    if(!prior && this.pins.size>=4096)return failure('worker_busy');
    const target=prior?.deviceId??route.deviceId;
    const candidates=[...this.peers.values()].filter(n=>(!target || n.config.id===target)&&this.available(n,p));
    if(!candidates.length)return failure('worker_not_configured');
    const node=candidates.filter(n=>!n.active.has(p)&&n.active.size<n.config.capacity &&
      (step.resume || !this.store || n.states.get(p)?.state==='ready'))
      .sort((a,b)=>b.config.priority-a.config.priority ||
        a.active.size/a.config.capacity-b.active.size/b.config.capacity || a.last-b.last)[0];
    if(!node)return failure('worker_busy');
    // Reserve before the first await. A late reply can only settle the socket that received this task.
    const deviceId=node.config.id;
    const pin=prior??{deviceId,until:now+budget+120000};
    this.pins.set(key,pin);
    node.active.add(p);
    node.last=++this.order;
    const id=randomUUID();
    let sent=false,logged=false;
    let result:Outcome=failure('worker_not_configured');
    try {
      if(this.store){
        const [batch,,index]=step.key.split(':');
        await this.store.begin({id,deviceId,platform:p,resumed:step.resume,runId:route.requestId??batch,
          customer:route.customer,index:Number(index)});
        logged=true;
      }
      if(!this.available(node,p))return result;
      const response=this.send(node,p,profile,{op:'ask',question,continuation:step},signal,id);
      if(!response)return result;
      sent=true;
      result=failure('send_uncertain');
      const parsed=outcome.safeParse(await response);
      if(!parsed.success)return result;
      const data=parsed.data;
      if((data.answer_status==='completed'&&!data.answer.trim())||
          (data.search_status==='verified'&&!data.search_evidence)||
          (data.search_evidence==='source_panel'&&!data.sources.length)||
          (retryBeforeSend(data.error)&&(!!data.answer||data.answer_status==='completed')))
        return result=failure('invalid_worker_response');
      return result=data;
    } catch {
      return result;
    } finally {
      node.active.delete(p);
      if(!prior && (!sent || retryBeforeSend(result.error)))this.pins.delete(key);
      if(logged){
        const phase=result.answer_status==='completed'?result.search_status:result.answer_status;
        await this.store!.end(id,phase,result.error).catch(()=>console.warn('采集记录更新失败'));
      }
    }
  }
  readonly workers:SiteOptions['workers']={
    status:(p,signal,profile)=>this.status(p,signal,profile),
    ready:async(p,signal,profile)=>(await this.status(p,signal,profile)).state==='ready',
    login:async()=>offline,openLive:async()=>offline,closeLive:async()=>offline,
    ask:(p,q,s,profile,step)=>this.ask(p,q,s,profile,step),
  };
  async ready(p:BrowserPlatform,profile:string,id:string){
    return (await this.status(p,AbortSignal.timeout(10000),profile,id)).state==='ready';
  }
}
