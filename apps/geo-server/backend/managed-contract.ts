import { openapi as original } from './openapi.js';
import { platforms, browserPlatformSchema, webPlatformSchema, runSchema, createdSchema } from '../../../packages/contracts/types.js';
import { z } from 'zod';
import { deviceSettings, enrollDevice } from './collectors.js';
import { credentialAction, customerCreate, customerKind, customerUpdate } from './customers.js';
import { detectionRequest, internalRun } from './site-contract.js';

const json = (schema: object) => ({'application/json': {schema}});
const ref = (type: string) => ({ $ref: '#/components/schemas/' + type });
const ok = (description: string, schema: object) => ({description,content:json(schema)});
const pathId = {in:'path',name:'id',required:true,schema:{type:'string',format:'uuid'}};
const expected = {in:'header',name:'X-Expected-Customer-Id',required:false,schema:{type:'string',format:'uuid'},
  description:'只校验已认证的客户身份，不选择客户'};
const session = [{adminSession:[]}];
const bool = {type:'boolean'};
const text = {type:'string'};
const count = {type:'integer',minimum:0};
const object = (properties:Record<string,object>) => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const list = (items:object) => ({type:'array',items});
const platform = {type:'string',enum:[...platforms]};
const entry = object({authenticated:bool});
const errors = {401:{description:'服务凭证无效或客户已停用'},403:{description:'工作台身份或来源不符，或客户已暂停新检测'}};
const opsErrors = {401:{description:'未登录或会话已过期'},403:{description:'来源无效'}};
const schema = (value:z.ZodType) => z.toJSONSchema(value,{target:'openapi-3.0'});
const loginPaths = Object.fromEntries(Object.entries(original.paths)
  .filter(([path])=>path.startsWith('/site/') && !path.startsWith('/site/login/'))
  .map(([path,methods])=>[path.replace('/site/','/ops/'),Object.fromEntries(Object.entries(methods)
    .map(([method,spec])=>[method,{...spec,security:session,
      ...(path==='/site/runs' ? {requestBody:{required:true,content:json(schema(internalRun))}} : {}),
      summary:spec.summary.replace('当前浏览器的','维护站的').replace('个人配置','统一账号').replace('自己的','内部'),
      responses:{...spec.responses,...opsErrors}}]))]));
const web={type:'string',enum:browserPlatformSchema.options};
const browserPath=(values:string[])=>[{in:'path',name:'platform',required:true,schema:{type:'string',enum:values}}];
const webPath=browserPath(webPlatformSchema.options);
const state=object({state:{type:'string',enum:['idle','login','loading','busy','ready','offline']}});
const desktopState=(transport:string)=>object({...state.properties,transport:{type:'string',enum:[transport]},held:bool,
  reason:{type:'string',nullable:true,enum:['offline','login','verification','manual','interrupted','capacity',null]}});
const quark=desktopState('quark');
const quarkState={...quark,properties:{...quark.properties,device:{type:'string',enum:['windows']}}};
const nativeState=desktopState('native');
const param = (name:string,schema:object) => ({name,schema,in:'query'});
const date = {type:'string',format:'date'};
const task = object({id:text,customerId:text,customerName:text,createdAt:{type:'string',format:'date-time'},
  finished:count,total:count,platforms:list(platform),paused:list(platform),
  status:{type:'string',enum:['running','completed','interrupted']},acknowledged:bool,valid:count,
  issues:list(object({platform,reason:text,count}))});
const kind = schema(customerKind);
const customer = object({...schema(customerUpdate).properties,kind,id:pathId.schema,
  createdAt:{type:'string',format:'date-time'},credentialIssuedAt:{type:'string',format:'date-time',nullable:true},
  credentialActive:bool});
const issued = object({customer:ref('Customer'),apiKey:{type:'string',pattern:'^[0-9a-f]{64}$',
  description:'仅签发时返回一次。工作台后端专用，请安全保管。'}});
const editErrors = {...opsErrors,400:{description:'客户资料或版本无效'},404:{description:'客户不存在'},
  409:{description:'客户已被修改或没有可撤销的凭证'}};
const usage = object({customers:list(object({id:text,name:text,kind})),items:list(object({day:date,customerId:text,
  customerName:text,kind,platform,valid:count,failed:count,total:count}))});
export const managedOpenapi = {
  openapi:'3.0.3',info:{title:'GEO 检测中心',version:'2.4.0',
    description:'独立部署。客户由服务凭证确定，运维操作仅限管理员会话。任务号是客户范围内的请求 UUID。'},
  security:[{service:[]}],
  components:{securitySchemes:{
    service:{type:'http',scheme:'bearer'},adminSession:{type:'apiKey',in:'cookie',name:'geo_ops_session'},
  },schemas:{...original.components.schemas,
    Run:schema(runSchema),Accepted:schema(createdSchema),DetectionRequest:schema(detectionRequest),
    Customer:customer,IssuedCredential:issued,CredentialAction:schema(credentialAction)}},
  paths:{
    '/health':original.paths['/health'],
    '/v2/platforms':{get:{summary:'脱敏可用性，暂停接入时全部不可用。桌面采集器按实时连接状态，容器网页平台保留最近十分钟就绪状态',parameters:[expected],
      responses:{200:ok('可用平台',object({platforms:list(object({platform,available:bool}))})),...errors}}},
    '/v2/runs':{post:{summary:'按客户与请求编号幂等受理，问题长度不超过 4000 字符',parameters:[expected],
      requestBody:{required:true,content:json(ref('DetectionRequest'))},
      responses:{202:ok('受理回执，进度以 GET 为准',ref('Accepted')),400:{description:'无效请求'},
        409:{description:'平台不可用、有运行中的任务或请求编号冲突'},...errors}}},
    '/v2/runs/{id}':{get:{summary:'获取进度与已结束条目，等待恢复的条目只记入暂停平台',parameters:[pathId,expected],
      responses:{200:ok('批次快照',ref('Run')),404:{description:'不存在或不属于当前客户'},
        410:{description:'已确认接收或超过七天保留期'},...errors}}},
    '/v2/runs/{id}/ack':{post:{summary:'完成入库后幂等确认并清理原文',parameters:[pathId,expected],
      responses:{200:ok('已清理',object({ok:bool})),409:{description:'任务尚未结束'},404:{description:'任务不存在'},...errors}}},
    ...loginPaths,
    '/ops/customers':{
      get:{summary:'客户和凭证状态，不返回凭证或摘要',security:session,
        responses:{200:ok('客户列表',object({customers:list(ref('Customer'))})),...opsErrors}},
      post:{summary:'创建正式或开发客户并签发第一份凭证',security:session,
        requestBody:{required:true,content:json(schema(customerCreate))},
        responses:{201:ok('请立即保存配置',ref('IssuedCredential')),400:{description:'客户资料无效'},...opsErrors}}},
    '/ops/customers/{id}':{put:{summary:'按版本更新客户。暂停可补取和确认，停用禁止全部服务访问。来源列表为空时只沿用网络限制',
      security:session,parameters:[pathId],requestBody:{required:true,content:json(schema(customerUpdate))},
      responses:{200:ok('客户资料',ref('Customer')),...editErrors}}},
    '/ops/customers/{id}/credentials':{post:{summary:'签发或轮换凭证，原凭证立即失效，不改变客户状态',
      security:session,parameters:[pathId],requestBody:{required:true,content:json(ref('CredentialAction'))},
      responses:{201:ok('请立即保存配置',ref('IssuedCredential')),...editErrors}}},
    '/ops/customers/{id}/revoke':{post:{summary:'撤销当前凭证，保留客户和历史用量',
      security:session,parameters:[pathId],requestBody:{required:true,content:json(ref('CredentialAction'))},
      responses:{200:ok('更新后的客户资料',ref('Customer')),...editErrors}}},
    '/ops/devices':{
      get:{summary:'采集机、平台余量、近期执行记录和今日统计。非云端模式返回 managed=false',security:session,
        parameters:[param('deviceId',{type:'string',format:'uuid'})],
        responses:{200:ok('设备监测',{type:'object',required:['managed'],properties:{
          managed:bool,items:list({type:'object',properties:{...schema(deviceSettings).properties,id:text,
            version:{type:'string',nullable:true},online:bool,connectedAt:{type:'integer',nullable:true},lastSeen:{type:'integer',nullable:true},
            platforms:list(object({platform:web,state:text,busy:bool,ready:bool,idle:bool}))}}),
          attempts:list(object({id:text,deviceId:text,device:text,runId:text,questionIndex:count,platform:web,internal:bool,
            resumed:bool,startedAt:text,endedAt:{type:'string',nullable:true},outcome:{type:'string',nullable:true},reason:{type:'string',nullable:true}})),
          today:list(object({deviceId:text,platform:web,attempts:count,valid:count,seconds:{type:'number'}}))
        }}),...opsErrors}},
      post:{summary:'用 SHA-256 摘要登记独立的采集设备',security:session,requestBody:{required:true,content:json(schema(enrollDevice))},
        responses:{201:ok('已登记',object({id:text})),409:{description:'已登记该凭证'},...opsErrors}}},
    '/ops/devices/{id}':{put:{summary:'修改设备调度策略和授权',security:session,parameters:[pathId],
        requestBody:{required:true,content:json(schema(deviceSettings))},
        responses:{200:ok('已保存',object({id:text})),404:{description:'未找到设备'},409:{description:'存在在途任务'},...opsErrors}}},
    '/ops/alerts':{get:{summary:'当前任务需要处理的异常与恢复截止时间',security:session,
      responses:{200:ok('管理员告警',object({items:list(object({platform:web,reason:text,
        deadline:{type:'string',format:'date-time'},questionIndex:count,stage:{type:'string',enum:['before_send','after_send']}}))})),...opsErrors}}},
    '/ops/login/{platform}':{
      get:{summary:'只读登录状态',security:session,parameters:browserPath(web.enum),responses:{200:ok('状态',{oneOf:[state,quarkState,nativeState]}),...opsErrors}},
      post:{summary:'断开指定平台账号',security:session,parameters:webPath,
        requestBody:{required:true,content:json(object({action:{type:'string',enum:['disconnect']}}))},
        responses:{200:ok('状态',state),409:{description:'任务或接管进行中'},...opsErrors}}},
    '/ops/quark':{post:{summary:'非设备集群模式暂停或交还本机夸克采集',security:session,
      requestBody:{required:true,content:json(object({action:{type:'string',enum:['open','close']}}))},
      responses:{200:ok('夸克接管状态',quarkState),404:{description:'未启用夸克'},503:{description:'采集服务未连接'},...opsErrors}}},
    '/ops/native/{platform}':{post:{summary:'非设备集群模式暂停或交还专用 Chrome 采集',security:session,
      parameters:browserPath(web.enum.filter(p=>p!=='qwen')),
      requestBody:{required:true,content:json(object({action:{type:'string',enum:['open','close']}}))},
      responses:{200:ok('Windows 接管状态',nativeState),404:{description:'未启用本机浏览器'},503:{description:'采集服务未连接'},...opsErrors}}},
    '/ops/takeover/{platform}':{
      post:{summary:'签发同源单次 noVNC WebSocket 路径，30 秒内连接，最长接管 10 分钟',security:session,parameters:webPath,
        responses:{200:ok('仅对当前管理员会话有效',object({path:text,expiresAt:{type:'string',format:'date-time'}})),
          409:{description:'浏览器正忙'},503:{description:'无法启动接管'},...opsErrors}},
      delete:{summary:'释放对应接管并恢复检测',security:session,parameters:webPath,
        requestBody:{required:true,content:json(object({path:text}))},
        responses:{200:ok('已释放',object({ok:bool})),...opsErrors}}},
    '/ops/session':{get:{summary:'检查维护站会话',security:[],responses:{200:ok('会话状态',{type:'object',required:['authenticated'],properties:{authenticated:bool,fleet:bool}})}}},
    '/ops/login':{post:{summary:'管理员登录',security:[],requestBody:{required:true,
      content:json(object({username:{type:'string',enum:['admin']},password:{type:'string',writeOnly:true}}))},
      responses:{200:ok('签发会话',entry),429:{description:'登录尝试过多'},...opsErrors}}},
    '/ops/logout':{post:{summary:'注销会话',security:session,responses:{200:ok('已注销',entry),...opsErrors}}},
    '/ops/tasks':{get:{summary:'客户任务和异常统计，每页二十条',security:session,parameters:[param('page',{type:'integer',minimum:1})],
      responses:{200:ok('任务列表',object({items:list(task),total:count,running:count})),...opsErrors}}},
    '/ops/usage':{get:{summary:'按北京时间汇总，默认当天',security:session,
      parameters:[param('start',date),param('end',date),param('customerId',{type:'string',format:'uuid'}),param('platform',platform),param('kind',kind)],
      responses:{200:ok('全部客户选项与匹配条件的有效和无效次数',usage),400:{description:'统计条件无效'},...opsErrors}}},
  },
};
