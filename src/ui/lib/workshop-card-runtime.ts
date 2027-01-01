import type { WorkshopFramePolicy } from './workshop-card-bridge';
import { workshopCardDataRuntime } from './workshop-card-data';
import { workshopPageSave } from './workshop-page-runtime';

/** 只在有授权的隔离文档中运行。同步接口只更新帧内副本，宿主会复核整批写入。 */
export function workshopCardRuntime(
  policy: WorkshopFramePolicy,
  literal: (value: unknown) => string,
) {
  const pageWrites =
    !policy.opening && policy.write && policy.resources?.some((r) => r.kind === 'html');
  return String.raw`
  (()=>{
  const match = ${literal(policy.match ?? { source: '', captures: [] })};
  window.__workshopCapture = key => {
    if (key === '&' || key === '0') return match.source;
    if (key === 'user') return currentName() || '玩家';
    if (key.startsWith('<')) return match.groups ? String(match.groups[key.slice(1,-1)] ?? '') : '$'+key;
    const n=Number(key);
    if (n>0 && n<=match.captures.length) return match.captures[n-1];
    if (key.length===2 && Number(key[0])>0 && Number(key[0])<=match.captures.length)
      return match.captures[Number(key[0])-1]+key[1];
    return '$'+key;
  };
  ${workshopCardDataRuntime}
  let state = ${literal(policy.stat ?? '')};
  let variables = ${literal(policy.variables ?? '')};
  const mayRead=!!(variables || state);
  const mayWrite=${literal(!!policy.write)};
  const opening=${literal(!!policy.opening)};
  // 旧开局页编辑的是一份新角色草案。它不会继承或覆盖现有存档的变量。
  let proposed;
  const current = () => opening ? {message:{stat_data:{}},chat:{}} : variables ? JSON.parse(variables) :
    {message: state ? {stat_data:JSON.parse(state)} : {},chat:{}};
  const copy = value => JSON.parse(JSON.stringify(value));
  const scope = opt => opt?.type === 'chat' ? 'chat' : 'message';
  let batch=null;
  let writing=false;
  let timer=0, pendingDraft='';
  // 浏览器在一次点击后仍会保持数秒激活。初始化定时器不能借这段时间发起新的写入或追加草稿。
  // 仅在真实事件和随后的微任务里开启一批操作。已开启的一批允许异步读回、补写，直至送出确认。
  const defer=window.setTimeout.bind(window);
  let gesture=null;
  const enterGesture=token=>{
    gesture=token;
    if(token)defer(()=>{if(gesture===token)gesture=null;},0);
  };
  const beginGesture=event=>{
    if(!event.isTrusted||!navigator.userActivation?.isActive)return;
    ${pageWrites ? 'pageInteracted=true;' : ''}
    enterGesture(batch?.gesture??Symbol());
  };
  for(const name of ['click','keydown','keyup','pointerdown','pointerup','input','change','submit'])
    addEventListener(name,beginGesture,true);
  // 只在卡片自己的窗口记录注册时的手势。旧定时器不能趁玩家正在保存时覆盖选择。
  // 回调及其微任务只可续写原来那一批，定时器的参数、接收者和取消句柄不变。
  for(const name of ['setTimeout','setInterval']){
    const schedule=window[name].bind(window);
    window[name]=(callback,...args)=>{
      if(typeof callback!=='function')return schedule(callback,...args);
      const owner=gesture;
      return schedule(function(...values){
        enterGesture(owner&&owner===batch?.gesture&&!writing?owner:null);
        return Reflect.apply(callback,this,values);
      },...args);
    };
  }
  const canRequest=()=>!!gesture&&navigator.userActivation?.isActive&&document.hasFocus();
  const temporary=new Map([['character',{}],['global',{}],['world',{}],['script',{}]]);
  const snapshot = opt => temporary.has(opt?.type)?copy(temporary.get(opt.type)):batch ? copy(batch.next[scope(opt)]) : current()[scope(opt)];
  const currentName = () => {
    const name = snapshot().stat_data?.主角?.姓名;
    if (typeof name === 'string' && name.trim()) return name;
    const fallback = state && JSON.parse(state)?.主角?.姓名;
    return typeof fallback === 'string' && fallback.trim() ? fallback : '';
  };
  const notify = (msg) => {
    if(!document.body)return;
    const el = document.createElement('div');
    el.setAttribute('role','status');
    el.style.cssText='position:fixed;bottom:8px;left:50%;transform:translateX(-50%);max-width:92%;padding:6px 12px;z-index:2147483647;border-radius:6px;line-height:1.55;font-size:14px;color:#fff;background:#30323a;pointer-events:none';
    el.textContent=String(msg).slice(0,256);
    document.body.append(el);
    setTimeout(()=>el.remove(),2500);
  };
  const inform=msg=>{ if(batch) batch.notice=msg; else notify(msg); };
  window.toastr={info:inform,success:inform,warning:notify,error:notify};
  const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  const merge=(target,source,depth=0)=>{
    if(depth>64)throw new Error('变量嵌套过深');
    for(const [key,value] of Object.entries(source)){
      if(key==='__proto__'||key==='constructor'||key==='prototype')throw new Error('不支持的变量名');
      if(object(value)&&object(target[key]))merge(target[key],value,depth+1);
      else target[key]=value;
    }
    return target;
  };
  function flushWrite(){
    if(writing)return;
    if(!batch){
      if(pendingDraft)post('draft',{text:pendingDraft});
      pendingDraft='';
      return;
    }
    const {before,next,draft}=batch;
    const after=JSON.stringify(next);
    if(!mayWrite||!before||after.length>262144){
      batch=null;
      post('write-denied',{reason:!mayWrite?'permission':'invalid'});
      return;
    }
    writing=true;
    post('workshop-write',{before,after,text:draft});
  }
  const write=(patch,opt,append)=>{
    // 酒馆的其他变量域相互隔离，只保留在当前文档，不与存档、其他作品共享。
    if(temporary.has(opt?.type)){
      if(!object(patch)||JSON.stringify(patch).length>262144)return false;
      const next=append?merge(snapshot(opt),copy(patch)):copy(patch);
      if(JSON.stringify(next).length>262144)return false;
      temporary.set(opt.type,next);
      return true;
    }
    if(opt?.type&&opt.type!=='chat'&&opt.type!=='message')return false;
    // 旧开局页先整份替换角色再提交玩家消息。建档已经完成，不用历史页覆盖现有角色。
    if(opening){
      if(!canRequest() || !object(patch) || scope(opt)!=='message')return false;
      const next=copy(patch);
      proposed=object(next.stat_data)?{gesture,values:next.stat_data}:undefined;
      return false;
    }
    // 自动初始化、旧页定时任务和普通读取都不产生存档操作。
    if(!canRequest()||writing||!object(patch))return false;
    if(!batch){
      batch={gesture,before:variables,next:current(),draft:pendingDraft,notice:''};
      pendingDraft='';
    }
    const name=scope(opt);
    try{
      const value=copy(patch);
      batch.next[name]=append?merge(batch.next[name],value):value;
      // 旧脚本会逐作用域 await 写入，甚至读回校验后再写第二个字段。等到同一手势暂歇再一起确认。
      clearTimeout(timer);
      timer=defer(flushWrite,150);
      return mayWrite;
    }catch{
      batch=null;
      post('write-denied',{reason:'invalid'});
      return false;
    }
  };
  const replace=(patch,opt)=>write(patch,opt,false);
  ${pageWrites ? workshopPageSave : ''}
  const insert=(patch,opt)=>{
    // 后台写入不落盘。等待结果的脚本应收到失败，忽略返回值的初始化脚本仍能继续绑定按钮。
    if(!temporary.has(opt?.type)&&!canRequest()){
      ${pageWrites ? "if(opt?.type==='chat')try{stagePage(patch);}catch{discardPage();}" : ''}
      const denied=Promise.reject(new Error('请在卡片上手动保存'));
      denied.catch(()=>{});
      return denied;
    }
    return write(patch,opt,true);
  };
  const messagePath=key=>{
    if(typeof key!=='string'||!key||key.length>2048)return;
    const names=key.split('.');
    if(names.length>64||names.some(k=>!k||['__proto__','constructor','prototype'].includes(k)))return;
    return names;
  };
  const getMessageVar=key=>{
    let record=snapshot();
    const names=messagePath(key);
    if(!names)return;
    for(const name of names){
      if(!record||!Object.hasOwn(record,name))return;
      record=record[name];
    }
    return record;
  };
  const setMessageVar=(key,value)=>{
    const names=messagePath(key);
    if(!names||value===undefined)return false;
    const data=snapshot();
    let record=data;
    for(const name of names.slice(0,-1)){
      if(!Object.hasOwn(record,name))record[name]={};
      if(!object(record[name])&&!Array.isArray(record[name]))return false;
      record=record[name];
    }
    record[names.at(-1)]=value;
    return replace(data);
  };
  const updateVariablesWith=(updater,opt)=>{
    if(typeof updater!=='function')return false;
    const previous=snapshot(opt);
    const next=updater(previous);
    if(next&&typeof next.then==='function')return next.then(value=>replace(value??previous,opt));
    return replace(next??previous,opt);
  };
  const deleteVariable=(key,opt)=>{
    if(typeof key!=='string'||!key)return false;
    const data=snapshot(opt);
    if(!Object.hasOwn(data,key))return false;
    delete data[key];
    return replace(data,opt);
  };
  const messageId = ${literal(policy.messageIndex ?? 0)};
  const records=${literal(policy.records ?? [])};
  const messages=(range,options)=>{
    const bounds=typeof range==='string'&&/^(\d+)-(\d+)$/.exec(range);
    if (!bounds || !records.length) return [{message_id:messageId,role:${literal(policy.user ? 'user' : 'assistant')},message:match.source,data:snapshot()}];
    if (options?.role && options.role!=='assistant' && options.role!=='all') return [];
    const groups=new Map();
    for (const record of records) {
      const id=record.messageId;
      if(id<Number(bounds[1])||id>Number(bounds[2]))continue;
      const group=groups.get(id)||[];
      group.push(record.source);
      groups.set(id,group);
    }
    return Array.from(groups,([message_id,parts])=>({message_id,role:'assistant',message:parts.join('\n'),data:{}})).sort((a,b)=>a.message_id-b.message_id);
  };
  const listeners=new EventTarget();
  const on=(name,fn,once=false)=>{
    const listener=e=>fn(...e.detail);
    listeners.addEventListener(String(name),listener,{once});
    const stop=()=>listeners.removeEventListener(String(name),listener);
    return {stop,remove:stop};
  };
  const emit=(name,...data)=>listeners.dispatchEvent(new CustomEvent(String(name),{detail:data}));
  const setExtensionPrompt=(key,text,position,depth=0)=>{
    if(!${literal(!!policy.prompts)}||typeof key!=='string'||typeof text!=='string'||key.length>256||text.length>8192)return false;
    post('workshop-prompt',{key,text,depth});return true;
  };
  const api={
    setExtensionPrompt,getMessageVar,setMessageVar,
    getVariables:snapshot,setVariables:replace,replaceVariables:replace,insertOrAssignVariables:insert,updateVariablesWith,deleteVariable,
    errorCatched:fn=>async function(...args){
      try{return await fn.apply(this,args);}
      catch(error){console.error(error);notify(error?.message||'工坊脚本执行失败');}
    },
    getCurrentMessageId:()=>messageId,getLastMessageId:()=>messageId,getChatMessages:messages,
    formatAsTavernRegexedString:(source,side,target)=> {
      if (side!=='ai_output'||target!=='display'||typeof source!=='string')return '';
      return records.find(r=>r.source.trim()===source.trim())?.html??'';
    },
    getCharAvatarPath:()=> 'workshop-local',
    getCurrentCharacterId:()=> 'workshop-local',
    getCurrentCharacterName:currentName,
    iframe_events:{MESSAGE_IFRAME_RENDER_ENDED:'message_iframe_render_ended'},
    waitGlobalInitialized:async name=>window[name],
    eventOn:on,eventOnce:(name,fn)=>on(name,fn,true),eventEmit:emit,
    tavern_events:{MESSAGE_UPDATED:'message_updated',MESSAGE_RECEIVED:'message_received',CHAT_CHANGED:'chat_changed'},
  };
  Object.assign(window,api);
  Object.assign(helper,api);
  Object.assign(window.SillyTavern,{getCurrentChatId:()=> 'workshop-local',substituteParams:text=>String(text),
    getRequestHeaders:()=>({'Content-Type':'application/json'})});
  // 旧扩展通过酒馆消息 iframe 查找本消息。仅在帧内提供自身的一条记录，不能遍历宿主页或其他帧。
  const localFrame={
    id:'TH-message--'+Math.max(0,messageId)+'--0',
    tagName:'IFRAME', isConnected:true,
    contentDocument:document,contentWindow:window,
    getBoundingClientRect:()=>new DOMRect(0,0,innerWidth,innerHeight),closest:()=>null,
    addEventListener:window.addEventListener.bind(window),
    removeEventListener:window.removeEventListener.bind(window),
  };
  const localDocument=new Proxy(document,{get(target,key){
    if(key==='getElementById')return id=>id===localFrame.id?localFrame:document.getElementById(id);
    if(key==='querySelectorAll')return selector=>/^iframe\[id\^=["']TH-message--["']\]$/i.test(selector)?[localFrame]:document.querySelectorAll(selector);
    const value=Reflect.get(target,key,target);
    return typeof value==='function'?value.bind(target):value;
  }});
  window.__workshopFrame=localFrame;
  const localAccess=(target,key)=>{
    const value=Reflect.get(target,key,target);
    if(typeof value==='function'&&typeof key==='string'&&/^(?:addEventListener|removeEventListener|dispatchEvent|getComputedStyle|requestAnimationFrame|cancelAnimationFrame|setTimeout|clearTimeout|setInterval|clearInterval|queueMicrotask|matchMedia|scrollTo|scrollBy)$/.test(key))return value.bind(target);
    return value;
  };
  window.__workshopHost=new Proxy(window,{get(target,key){
    return key==='document'?localDocument:localAccess(target,key);
  }});
  const localWindow=new Proxy(window,{get(target,key){
    if(key==='top'||key==='parent')return window.__workshopHost;
    if(key==='frameElement')return localFrame;
    return localAccess(target,key);
  }});
  window.__workshopView=view=>view===window?localWindow:view;
  window.__workshopParent=(value,frameApi=false)=>
    value===window.parent||value===window.top ? (frameApi?window.__workshopHost:window) : value;
  addEventListener('load',()=>emit(api.iframe_events.MESSAGE_IFRAME_RENDER_ENDED,localFrame.id),{once:true});
  Object.assign(window.Mvu,{getMvuData:snapshot,replaceMvuData:replace,events:{VARIABLE_UPDATE_ENDED:'variable_update_ended'}});
  window.SillyTavern.getContext=()=>({setExtensionPrompt,chat:messages().map(m=>({mes:m.message,variables:[m.data],swipe_id:0})),chatMetadata:{variables:snapshot({type:'chat'})},eventSource:{on,emit},eventTypes:api.tavern_events});
  addEventListener('message', (event) => {
    const data=event.data;
    if(event.source!==parent||data?.source!==source||data.bridgeId!==bridgeId)return;
    if(opening && data.type==='workshop-draft'){
      notify(data.added?'仅生成开局草稿，角色和存档未修改。请核对后手动发送。':'暂时无法加入输入框，请回到页面后重试。');
    }
    if(data.type==='workshop-state'&&mayRead){
      ${pageWrites ? "if(typeof data.variables==='string' && data.variables!==variables){discardPage();pageInteracted=false;}" : ''}
      if(typeof data.stat==='string')state=data.stat;
      if(typeof data.variables==='string')variables=data.variables;
      // 写入卡片等待宿主确认后再通知，避免把待提交的提议值当作实际保存结果。
      if(!writing)emit('variable_update_ended',snapshot());
    }
    if(data.type==='workshop-saved'&&writing){
      ${pageWrites ? 'discardPage();pageInteracted=false;' : ''}
      const notice=batch?.notice;
      batch=null;writing=false;
      if(typeof data.variables==='string')variables=data.variables;
      if(mayRead)emit('variable_update_ended',snapshot());
      if(notice)notify(notice);
    }
  });
  const draftText = text => {
    if(!canRequest()||!text||text.length>4096||writing)return false;
    if(batch)batch.draft=text;
    else {
      pendingDraft=text;
      clearTimeout(timer);
      timer=defer(flushWrite,0);
    }
    return true;
  };
  // 代理输入框始终为空，作者只能追加文字，不能读取玩家正在输入的草稿。
  const submitDraft = (event) => {
    const area = event.target;
    if (area?.id !== 'send_textarea' || !(area instanceof HTMLTextAreaElement)) return;
    const text = area.value.trim();
    area.value = '';
    draftText(text);
  };
  addEventListener('input', submitDraft, true);
  addEventListener('change', submitDraft, true);
  window.setChatInput=helper.setChatInput=text=>draftText(String(text??'').trim());
  window.createChatMessages=helper.createChatMessages=async rows=>{
    if(!Array.isArray(rows)||rows.length!==1||rows[0]?.role!=='user'||typeof rows[0].message!=='string')
      return false;
    let text=rows[0].message.trim();
    if(opening && proposed?.gesture===gesture && gesture && Object.keys(proposed.values).length){
      text+='\n\n【开局角色设定】\n'+JSON.stringify(proposed.values);
      proposed=undefined;
    }
    if(!draftText(text)){
      notify(text.length>4096?'行动文字超过 4096 字，未加入输入框':'请手动操作后再加入输入框');
      return false;
    }
    return true;
  };
  // 不把酒馆斜杠命令或自动请求传给宿主。
  window.triggerSlash=helper.triggerSlash=async()=>false;
  })();
  `;
}
