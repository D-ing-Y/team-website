import { randomBytes } from 'node:crypto';
import { request, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { createWebSocketStream, WebSocket, WebSocketServer } from 'ws';
import type { WebPlatform } from '../../../packages/contracts/types.js';
import type { LoginState } from './site-contract.js';

const windowMs=600_000;
type Lease = {
  platform:WebPlatform; path:string; valid:()=>boolean; expires:number; claimed:boolean;
  timer?:NodeJS.Timeout; ws?:WebSocket; pending?:Promise<LoginState>; releasing?:Promise<void>;
};
interface Options {
  origin:string;
  valid:(req:IncomingMessage)=>boolean;
  open:(platform:WebPlatform)=>Promise<LoginState>;
  release:(platform:WebPlatform)=>Promise<LoginState>;
  connect:(platform:WebPlatform,signal:AbortSignal)=>Promise<Duplex>;
}

// Neither the worker address nor its token is taken from a browser request.
export function connectDisplay(base:string, token:string, profile:string, signal:AbortSignal) {
  return new Promise<Duplex>((resolve,reject)=>{
    const req=request(base,{method:'CONNECT',path:'display:5900',agent:false,signal,
      headers:{authorization:'Bearer '+token,'x-live-profile':profile}});
    req.setTimeout(5000,()=>req.destroy(new Error('display unavailable')));
    req.on('error',reject);
    req.once('connect',(response,socket,head)=>{
      if (response.statusCode!==200 || signal.aborted) {
        socket.destroy(); reject(new Error('display unavailable')); return;
      }
      socket.setTimeout(0);
      if (head.length) socket.unshift(head);
      resolve(socket);
    });
    req.end();
  });
}

export class Takeovers {
  private readonly sessions=new Map<WebPlatform,Lease>();
  private readonly wss=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:128*1024});
  constructor(private readonly options:Options) {}

  active(platform:WebPlatform) { return this.sessions.has(platform); }

  async open(platform:WebPlatform, req:IncomingMessage) {
    if (this.active(platform)) throw new ConflictException('此平台正在接管，请先结束当前接管');
    const lease:Lease={platform,path:'/ops/live/'+randomBytes(24).toString('hex'),
      valid:()=>this.options.valid(req),expires:Date.now()+windowMs,claimed:false};
    this.sessions.set(platform,lease);
    try {
      lease.pending=this.options.open(platform);
      const {state}=await lease.pending;
      if (state==='busy') throw new ConflictException('浏览器正在处理任务，请稍后重试');
      if (lease.releasing || !lease.valid() || !['login','ready','loading'].includes(state))
        throw new ServiceUnavailableException('浏览器暂不可用');
      const issued=Date.now();
      lease.timer=setInterval(()=>{
        if (!lease.valid() || Date.now()>=lease.expires || (!lease.claimed && Date.now()-issued>30_000))
          void this.release(lease);
      },1000);
      lease.timer.unref();
      return {path:lease.path,expiresAt:new Date(lease.expires).toISOString()};
    } catch (error) {
      await this.release(lease);
      throw error;
    }
  }

  async close(platform:WebPlatform, path:string) {
    const lease=this.sessions.get(platform);
    if (lease?.path===path) await this.release(lease);
    return {ok:true};
  }

  private release(lease:Lease) {
    return lease.releasing ??= (async()=>{
      clearInterval(lease.timer);
      lease.ws?.terminate();
      await lease.pending?.catch(()=>{});
      await this.options.release(lease.platform).catch(()=>{});
      if (this.sessions.get(lease.platform)===lease) this.sessions.delete(lease.platform);
    })();
  }

  async closeAll() { await Promise.all([...this.sessions.values()].map(lease=>this.release(lease))); }
  async onModuleDestroy() { await this.closeAll(); this.wss.close(); }

  bind(server:Server) {
    const {origin,valid,connect}=this.options;
    server.on('upgrade',(req,socket,head)=>{
      socket.on('error',()=>socket.destroy());
      const lease=[...this.sessions.values()].find(l=>l.path===req.url);
      if (!lease || !lease.timer || lease.claimed || lease.releasing || !lease.valid() || !valid(req)
        || req.headers.origin!==origin || req.headers.host!==new URL(origin).host
        || Date.now()>=lease.expires) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      lease.claimed=true;
      socket.once('close',()=>void this.release(lease));
      this.wss.handleUpgrade(req,socket,head,ws=>{
        lease.ws=ws;
        const controller=new AbortController();
        const done=()=>{controller.abort();void this.release(lease);};
        ws.on('error',done).once('close',done);
        const stream=createWebSocketStream(ws);
        stream.on('error',done);
        connect(lease.platform,controller.signal).then(upstream=>{
          if (controller.signal.aborted) { upstream.destroy(); return; }
          controller.signal.addEventListener('abort',()=>upstream.destroy(),{once:true});
          upstream.on('error',done).once('close',done);
          upstream.pipe(stream).pipe(upstream);
        }).catch(done);
      });
    });
  }
}
