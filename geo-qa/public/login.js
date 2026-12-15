import { $,call,message } from './common.js';

// Serialize input and screenshot polls. The page never receives provider cookies or login URLs.
export function openLogin(platform, connected) {
  const frame=$('frame'), screen=$('screen');
  let live=true, timer, drag, width, height, chain=Promise.resolve(), centered=false;
  let typed='', flushTimer;
  const url='login/'+platform;
  function loading(text) {
    message('loading',text);
    frame.hidden=true;
    frame.removeAttribute('src');
  }
  loading('正在打开官方登录页…');
  message('login-status','首次连接可能需要几秒');
  function schedule(delay=1200) {
    clearTimeout(timer);
    timer=setTimeout(()=>send({action:'frame'}),delay);
  }
  async function transmit(command) {
    if(!live) return;
    if(command.action==='refresh') {
      loading('正在重新打开登录页…');
      centered=false;
    }
    const response=await call(url,'POST',command);
    if(!live) return;
    const {state,image,error}=response;
    if(state==='ready') {
      live=false;
      clearTimeout(timer);
      frame.removeAttribute('src');
      connected();
      return;
    }
    if(state==='offline' || state==='idle') {
      loading('登录页暂时不可用，请重新加载。');
      message('login-status','未连接');
      return;
    }
    if(image) {
      width=response.width;
      height=response.height;
      $('loading').hidden=true;
      frame.hidden=false;
      frame.src=image;
      frame.onload=()=>{
        if (centered) return;
        centered=true;
        screen.scrollLeft=Math.max(0,(screen.scrollWidth-screen.clientWidth)/2);
        screen.scrollTop=Math.max(0,(screen.scrollHeight-screen.clientHeight)/2);
      };
    }
    message('login-status',error==='input_blocked'?'仅允许操作官方登录区域':state==='busy'?'浏览器忙，正在等待…':state==='loading'?'正在确认登录状态…':'等待你在官方窗口中完成登录');
    schedule(state==='busy'?1800:1200);
  }
  function send(command) {
    if(!live) return;
    clearTimeout(timer);
    chain=chain.then(()=>transmit(command)).catch(err=>{
      if(!live) return;
      message('login-status',err.message);
      schedule(3500);
    });
  }
  const point=e=>{
    const rect=frame.getBoundingClientRect();
    return {x:Math.max(0,Math.min(width-1,Math.floor((e.clientX-rect.left)*width/rect.width))),
            y:Math.max(0,Math.min(height-1,Math.floor((e.clientY-rect.top)*height/rect.height)))};
  };
  function flush() {
    clearTimeout(flushTimer);
    if(typed) send({action:'text',text:typed});
    typed='';
  }
  frame.onpointerdown=e=>{
    if(e.button!==0) return;
    flush();
    frame.focus({preventScroll:true});
    frame.setPointerCapture(e.pointerId);
    drag=point(e);
  };
  frame.onpointercancel=()=>{drag=null};
  frame.onpointerup=e=>{
    if(!drag) return;
    const end=point(e);
    send(Math.hypot(end.x-drag.x,end.y-drag.y)>5 ? {action:'drag',...drag,toX:end.x,toY:end.y} : {action:'click',...drag});
    drag=null;
  };
  frame.onkeydown=e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.isComposing) return;
    if(e.key.length===1) {
      e.preventDefault();typed+=e.key;clearTimeout(flushTimer);
      if(typed.length>=100) flush(); else flushTimer=setTimeout(flush,180);
    } else if(['Enter','Backspace','Delete','Home','End','ArrowUp','ArrowDown','ArrowRight','ArrowLeft'].includes(e.key)) {
      e.preventDefault();flush();send({action:'key',key:e.key});
    }
  };
  frame.onpaste=e=>{
    e.preventDefault();
    const text=e.clipboardData.getData('text/plain');
    if(text && text.length<=128 && !/[\r\n]/.test(text)) {flush();send({action:'text',text});}
  };
  $('reload').onclick=()=>send({action:'refresh'});
  $('done').onclick=()=>{flush();send({action:'frame'});};
  send({action:'start'});
  return ()=>{
    live=false;clearTimeout(timer);clearTimeout(flushTimer);typed='';
    frame.onpointerdown=frame.onpointerup=frame.onpointercancel=frame.onkeydown=frame.onpaste=frame.onload=null;
    frame.hidden=true;frame.removeAttribute('src');
    $('reload').onclick=$('done').onclick=null;
    chain.then(()=>call(url,'POST',{action:'close'})).catch(()=>{});
  };
}
