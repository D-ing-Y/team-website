import { z } from 'zod';
import { failure, type Continuation, type Outcome, type Source } from '../../contracts/types.js';

const key = z.string().min(1).max(200);
const path = z.string().max(500).regex(/^\/quarkchat(?:\/[^?#\\\s]*)?$/);
const turn = z.string().min(1).max(300);
const state = z.enum(['loading','ready','verification','login']);
export const model = z.enum(['quick','max']);
type Model = z.infer<typeof model>;
const text = z.string().max(100000).regex(/\S/);
const events = z.discriminatedUnion('kind', [
  z.strictObject({kind:z.literal('poll'),state,path,model:model.optional()}),
  z.strictObject({kind:z.literal('boundary'),key,model:model.optional()}),
  z.strictObject({kind:z.literal('bound'),key,turn,path}),
  z.strictObject({kind:z.literal('answer'),key,turn,text,searched:z.boolean()}),
  z.strictObject({kind:z.literal('pause'),key,reason:z.enum(['login','verification','manual','interrupted','lost','unavailable','mode'])}),
  z.strictObject({kind:z.literal('result'),key,turn,text,searched:z.boolean().optional(),
    ref:z.string().max(300),total:z.number().int().nonnegative().max(500),
    links:z.array(z.object({title:z.string().max(1000),url:z.string().max(8192)})).max(500)}),
]);
export const envelope = z.strictObject({client:z.string().uuid(),document:key,event:events});
type Envelope = z.infer<typeof envelope>;
type Hold = 'manual'|'verification'|'interrupted';
type Binding = {
  key:string; question:string; sent:boolean; document?:string; path?:string; turn?:string;
  model?:Model; selected?:Model; started?:number; completed?:number; answer?:string; searched?:boolean;
  result?:Outcome; expires:number;
};
const ok = {ok:true};
const no = {ok:false};
const lifetime = 12*60_000;
const heartbeat = 12_000;
const conversation = /^\/quarkchat\/[^/]+\/?$/;

// One managed account, one active browser and a single in-flight /ask. The caller owns
// the ten-minute batch budget. After a possible submit we may only re-read that turn.
export class QuarkBridge {
  private owner?: string;
  private last = 0;
  private selected?:Model;
  private state: z.infer<typeof state> = 'loading';
  private hold?: Hold;
  private current?: Binding;
  private pending?: {resolve:(result:Outcome)=>void;timer:NodeJS.Timeout};
  private previous = new Map<string,number>();
  private readonly sweep = setInterval(()=>this.expire(),2000).unref();

  private get online() {return !!this.owner && Date.now()-this.last<heartbeat;}
  private expire() {
    if (!this.online && this.pending) this.pause('unavailable');
    if (this.current && this.current.expires<Date.now() && !this.pending) this.current=undefined;
    for (const [k,t] of this.previous) if (t<Date.now()) this.previous.delete(k);
  }
  onModuleDestroy() {
    clearInterval(this.sweep);
    this.finish(failure('send_uncertain'));
  }
  status() {
    const reason = !this.online ? 'offline' : this.state==='verification' ? 'verification'
      : this.state==='login' ? 'login' : this.hold ?? null;
    const state = !this.online ? 'offline' : reason ? 'login' : this.state==='ready' ? 'ready' : 'loading';
    return {platform:'qwen',transport:'quark',state,ready:state==='ready',held:!!this.hold,reason,model:this.online ? this.selected : undefined};
  }
  control(action:'open'|'close') {
    if (action==='open') {
      this.hold ??= 'manual';
      if (this.pending) this.pause('manual');
    } else if (this.online && this.state==='ready') this.hold=undefined;
    return this.status();
  }
  private finish(result:Outcome) {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.pending.resolve(result);
    this.pending=undefined;
  }
  private pause(reason:string) {
    const sent=this.current?.sent;
    if (reason==='mode' && !sent) return this.finish(failure('qwen_mode_switch_failed'));
    if (reason==='lost' || reason==='unavailable') {
      const item=this.current;
      if (item?.answer) return this.complete(item,'',0,[]);
      if (reason==='lost') return this.finish(failure('continuation_lost'));
    }
    if (reason==='verification' || reason==='interrupted' || reason==='manual') this.hold ??= reason;
    const error = reason==='verification' ? 'qwen_verification' : reason==='interrupted' ? 'qwen_retry_required'
      : reason==='unavailable' ? 'send_uncertain' : 'login_after_send';
    this.finish(failure(sent ? error : reason==='unavailable' ? 'browser_unavailable' : 'needs_login',
      reason==='unavailable' ? 'failed':'needs_login'));
  }
  ask(question:string, c:Continuation, timeout:number, signal:AbortSignal, requested?:Model):Promise<Outcome>|Outcome {
    this.expire();
    if (this.pending) return failure('worker_busy');
    if (this.previous.has(c.key)) return failure('continuation_lost');
    if (this.current?.key!==c.key) {
      if (c.resume) return failure('continuation_lost');
      if (this.current) this.previous.set(this.current.key, Date.now()+lifetime);
      this.current={key:c.key,question,model:requested,sent:false,expires:Date.now()+lifetime};
    }
    const item=this.current;
    if (item.question!==question || item.model!==requested || (c.resume&&!item.sent)) return failure('continuation_lost');
    if (item.result) return item.result;
    if (!this.status().ready || signal.aborted) {
      if (!this.online || this.state==='loading') return failure(item.sent?'send_uncertain':'browser_unavailable');
      return failure(item.sent?'login_after_send':'needs_login','needs_login');
    }
    return new Promise<Outcome>(resolve=>{
      const stop=()=>this.pause('unavailable');
      this.pending={resolve:result=>{signal.removeEventListener('abort',stop);resolve(result);},
        timer:setTimeout(stop,timeout)};
      signal.addEventListener('abort',stop,{once:true});
    });
  }

  exchange({client,document,event:e}:Envelope) {
    if (e.kind==='poll') {
      if (this.online && this.owner!==client) return no;
      this.owner=client;
      this.last=Date.now();
      this.state=e.state;
      this.selected=e.model;
      if (e.state==='verification') this.hold='verification';
      if (this.pending && (e.state==='login'||e.state==='verification')) this.pause(e.state);
      const item=this.current;
      if (!this.pending || !item || this.hold || e.state!=='ready') return {...ok,held:!!this.hold};
      if (item.sent && ((item.path && e.path!==item.path) || (!item.path && item.document!==document))) {
        // A freshly reloaded tab may still be hydrating. Never bind it to another question.
        if (item.document!==document) this.pause('lost');
        return ok;
      }
      if (!item.sent) item.document=document;
      return {...ok,held:false,job:{key:item.key,question:item.question,model:item.model,resume:item.sent,path:item.path,turn:item.turn}};
    }
    const item=this.current;
    if (client!==this.owner || !this.online || !item || item.key!==e.key) return no;
    if (e.kind==='result' && item.result && item.turn===e.turn) return ok;
    if (!this.pending || this.hold) return no;
    if (e.kind==='pause') {this.pause(e.reason); return ok;}
    if (e.kind==='boundary') {
      if (item.document!==document || item.sent || this.state!=='ready') return no;
      if (item.model && item.model!==e.model) { this.pause('mode'); return no; }
      item.sent=true;
      item.selected=e.model;
      item.started=Date.now();
      return {...ok,go:true};
    }
    if (!item.sent) return no;
    if (e.kind==='bound') {
      if (!conversation.test(e.path) || (item.turn && (item.turn!==e.turn || item.path!==e.path)) ||
          (!item.turn && document!==item.document) || this.previous.has('turn:'+e.turn)) {
        this.pause('lost'); return no;
      }
      item.path=e.path;
      item.turn=e.turn;
      item.document=document;
      return ok;
    }
    if (!item.turn || item.document!==document) return no;
    if (e.turn!==item.turn || (e.kind==='result' && e.ref && this.previous.has('ref:'+e.ref))) {
      this.pause('lost'); return no;
    }
    if (item.answer!==e.text) item.completed=Date.now();
    item.answer=e.text;
    item.searched ||= !!e.searched;
    if (e.kind==='result') this.complete(item,e.ref,e.total,e.links);
    return ok;
  }

  private complete(item:Binding,ref:string,total:number,links:{url:string;title:string}[]) {
    const unique=new Map<string,Source>();
    for (const link of links) {
      const url=URL.parse(link.url);
      if (!url || !['http:','https:'].includes(url.protocol) || url.username || url.password) continue;
      unique.set(url.href,{title:link.title.trim(),site:url.hostname,url:url.href});
    }
    const verified=!!ref && unique.size>0 && unique.size===total;
    const result:Outcome & {measurement?:object}={...failure(verified?'':'source_panel_unavailable','completed'),
      answer:item.answer!,sources:[...unique.values()],search_status:verified?'verified':'unverified',
      search_evidence:verified?'source_panel':null,error:verified?null:'source_panel_unavailable'};
    if (item.model) result.measurement={
      model:item.selected,searchIndicator:!!item.searched,panel:total,
      answerMs:item.completed!-item.started!,elapsedMs:Date.now()-item.started!
    };
    item.result=result;
    this.previous.set('turn:'+item.turn,item.expires);
    if (ref) this.previous.set('ref:'+ref,item.expires);
    this.finish(result);
  }
}
