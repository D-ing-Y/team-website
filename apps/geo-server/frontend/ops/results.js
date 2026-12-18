import { $,element,button,icon,logo,names,toast } from './common.js';

export const reasons={
  unverified:"联网未验证", interrupted:"服务中断", failed:"检测失败", partial:"回答未完成", empty_answer:"回答为空",
  missing_api_key:'未配置密钥',http_401:'密钥无效，请重新配置。',http_403:'请确认模型和联网工具的使用权限。',
  http_400:'请求被平台拒绝，请检查模型名和工具权限。',http_429:'请求受限或余额不足，请检查平台控制台。',
  search_failed:'平台返回搜索失败。',needs_login:'等待平台登录或验证，尚未提交。',login_after_send:'发送后平台要求登录或验证。',
  native_capacity:'平台容量不足，请等待恢复。',native_not_ready:'采集机尚未就绪，请检查原窗口。',
  native_draft:'检测到未发送的草稿，请在专用窗口核对。',native_mode_unavailable:'无法确认指定模型或模式，本题未发送。',
  native_interrupted:'本轮回答中断，请保留当前页面。',native_unbound:'无法确认本轮会话，已停止自动发送。',
  native_mismatch:'原对话与当前任务不匹配。',native_conflict:'检测到任务冲突，请检查原对话。',
  manual_control:'平台正在由管理员接管，交还后会自动检查状态。',
  recovery_timeout:'已到本批检测的等待上限，未能取得有效回答。',continuation_lost:'原对话已不可用，本题未重发。',
  timeout:'等待回答超时。',incomplete_response:'平台响应中断。',send_uncertain:'无法确认是否已发送，本题不会自动重发。',
  internet_toggle_unavailable:'页面显示联网已关闭，未能确认开启，本题未发送。',quick_mode_unavailable:'未能确认快速模式，本题未发送。',
  qwen_verification:'请在夸克原窗口完成千问图形验证。',
  qwen_retry_required:'千问回答中断，请接管查看原题。平台恢复后会自动读取当前回答，请勿重新发送问题。',
  qwen_mode_unknown:'未识别到千问的模式控件，本题未发送。',qwen_mode_switch_failed:'千问未能切换到快速模式，本题未发送。',
  qwen_mode_conflict:'千问的模式标识与开关状态不一致，本题未发送。',
  worker_not_configured:'尚未连接该平台的网页服务。',invalid_worker_response:'网页服务返回了无法识别的结果。',answer_interrupted:'网页回答中断。',
  source_panel_unavailable:'无法读取来源面板。',worker_busy:'浏览器正忙。',browser_unavailable:'浏览器暂不可用。',
  new_chat_failed:'无法新建对话。',input_failed:'未能在页面输入问题。',request_failed:'连接失败，请检查网络或平台状态。',
};
function record(r) {
  const details=element('details');
  details.dataset.result=r.question_index+'-'+r.platform;
  const complete=r.answer_status==='completed';
  const state=complete?({verified:'联网已验证',unverified:'联网未验证',failed:'搜索失败'})[r.search_status]:
    ({failed:'调用失败',partial:'回答不完整',needs_login:'需要登录'})[r.answer_status];
  const summary=element('summary');
  summary.append(logo(r.platform),element('strong','',names[r.platform]),element('span','spacer'),
    element('span','state '+(complete&&r.search_status==='verified'?'ok':'bad'),state),icon('down'));
  const body=element('div','response');
  if (r.platform==='qwen' && r.error==='timeout') {
    body.append(element('p','muted',r.answer
      ? '等待千问完成回答超时。以下为已收到的片段，本题未重发。'
      : '等待千问超时，未读取到本轮正文。请检查平台是否出现验证提示，本题未重发。'));
  } else if(r.error)body.append(element('p','muted',reasons[r.error]||'平台未正常返回。错误代码 '+r.error));
  if(r.answer){
    body.append(element('div','answer',r.answer),button('复制回答','plain',async()=>{
      try{await navigator.clipboard.writeText(r.answer);toast('已复制回答');}catch{toast('请手动选择并复制。');}
    },'copy'));
  }
  const proof={source_panel:'本轮来源面板',tool_result:'官方搜索工具结果',search_completed:'平台确认搜索完成'};
  if(r.search_evidence) body.append(element('p','muted','联网证据 · '+proof[r.search_evidence]));
  if(r.sources.length) body.append(element('h4','','来源（'+r.sources.length+'）'));
  for(const source of r.sources){
    let url;try{url=new URL(source.url);}catch{continue;}
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password)continue;
    const anchor=element('a','',(source.title||source.site||url.hostname)+' · '+url.hostname+' ↗');
    anchor.href=url.href;anchor.target='_blank';anchor.rel='noopener noreferrer';
    body.append(anchor);
  }
  details.append(summary,body);
  return details;
}
let previous;
export function showResults(run) {
  const host=$('results');
  // The managed runner publishes each immutable result only once.
  const version=run.run_id + '/' + run.results.length;
  if(previous===version) return;
  previous=version;
  const opened=new Set([...host.querySelectorAll('details[open]')].map(x=>x.dataset.result));
  const initial=!host.querySelector('details');
  if(!run.results.length) {host.replaceChildren(element('div','empty','正在等待回答…'));return;}
  const groups=new Map();
  for(const r of run.results){
    if(!groups.has(r.question_index)){
      const article=element('article'),heading=element('h3','',r.question);
      heading.prepend(element('span','','Q'+(r.question_index+1)));
      article.append(heading);groups.set(r.question_index,article);
    }
    const item=record(r);
    item.open=opened.has(item.dataset.result)||(initial&&r===run.results[0]);
    groups.get(r.question_index).append(item);
  }
  host.replaceChildren(...groups.values());
}
