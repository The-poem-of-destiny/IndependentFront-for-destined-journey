import type { WorkshopFramePolicy } from './workshop-card-bridge';

/** 在本地浏览器库载入后、作者代码前安装。没有向宿主申请额外 URL 的接口。 */
export function workshopResourceRuntime(
  policy: WorkshopFramePolicy,
  literal: (value: unknown) => string,
) {
  return String.raw`
  (()=>{
    const files=new Map(${literal(policy.resources ?? [])}.map(file=>[new URL(file.url).href,file]));
    // 不透明来源可能暴露一个一读就抛错的 getter。让页面走自身的无缓存分支，不开放同源权限。
    try { void window.caches; } catch { Reflect.deleteProperty(window,'caches'); }
    let base;
    const lookup=(url)=>{
      try {
        const address=typeof url==='string'?url:url.url||url.href;
        const file=files.get(new URL(address,base).href);
        return file?.kind==='data'||/^https:\/\//i.test(address)?file:undefined;
      }
      catch {return undefined;}
    };
    window.fetch=async(input,init)=>{
      const file=lookup(input);
      const method=String(init?.method||input?.method||'GET').toUpperCase();
      // 网页没有本地酒馆用户图片目录。空集合属于本帧，不能探测宿主文件、发起上传或删除。
      if(input==='/api/images/list'&&method==='POST')return Response.json([]);
      // 复用宿主按固定清单主动交付的图片。不能由 fetch 请求新地址，未授权时不等待。
      if(!file && (method==='GET'||method==='HEAD') && window.__workshopImage){
        const url=typeof input==='string'?input:input?.url||input?.href;
        const image=await window.__workshopImage(url);
        if(image)return new Response(method==='HEAD'?null:image,{headers:{'Content-Type':image.type}});
      }
      if(!file||!['GET','HEAD'].includes(method))throw new TypeError('此资源不在已授权的工坊清单中');
      return new Response(method==='HEAD'?null:file.source,{headers:{'Content-Type':file.kind==='html'?'text/html':file.kind==='data'?'application/json':'text/javascript'}});
    };
    // 只在隔离文档里创建脚本节点。无 nonce，任何执行仍须通过本规则的 SHA-256 清单。
    const execute=(text,module,onError)=>{
      const node=document.createElement('script');
      if(module)node.type='module';
      if(onError)node.addEventListener('error',onError,{once:true});
      node.textContent=text;
      document.head.append(node);
    };
    const started=new Map();
    window.__workshopScript=url=>{
      const file=lookup(url);
      if(file?.kind!=='module'||!file.classic)return;
      execute(file.classic,false);
    };
    window.__workshopResolve=(url,namespace)=>started.get(lookup(url))?.resolve(namespace);
    window.__workshopImport=async url=>{
      const file=lookup(url);
      if(file?.kind!=='module')throw new TypeError('此模块不在已授权的工坊清单中');
      if(!started.has(file)){
        let resolve,reject;
        const promise=new Promise((ok,fail)=>{resolve=ok;reject=fail;});
        const failed=()=>reject(new Error('工坊模块没有加载完成'));
        const timer=setTimeout(failed,15000);
        promise.then(()=>clearTimeout(timer),()=>clearTimeout(timer));
        started.set(file,{promise,resolve});
        execute(file.source,true,failed);
      }
      return started.get(file).promise;
    };
    // 先注册扩展，再由本帧一次性派发原页加载完成。不会转发到宿主或其他卡片。
    const waiting=[];
    let current;
    const ready=(target,html)=>{
      current=[target,html];
      for(const run of waiting.splice(0))run();
    };
    window.__workshopPageReady=(fn,aliases)=>{
      const run=()=>{
        const [target,html]=current;
        if(aliases.length){
          const classes=aliases.map(name=>[name.split('--')[0],name]);
          const apply=node=>{
            if(node.nodeType!==1)return;
            for(const [base,name] of classes)
              if(!node.classList.contains(name)&&[...node.classList].some(c=>c===base||c.startsWith(base+'--')))
                node.classList.add(name);
          };
          const scan=node=>{
            apply(node);
            node.querySelectorAll?.('[class*="-module__"]').forEach(apply);
          };
          scan(target);
          new MutationObserver(changes=>{
            for(const change of changes){
              if(change.type==='attributes')apply(change.target);
              else change.addedNodes.forEach(scan);
            }
          }).observe(target,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});
        }
        fn.call(target,html,'success',{status:200});
      };
      if(!files.size && !current)current=[document.body,''];
      if(current)run();
      else waiting.push(run);
    };
    if(!files.size||!window.jQuery?.fn)return;
    window.jQuery.fn.load=function(url,data,complete){
      const file=lookup(url);
      const callback=typeof data==='function'?data:complete;
      if(file?.kind!=='html'){
        if(typeof callback==='function')this.each(function(){callback.call(this,'','error',{status:0})});
        return this;
      }
      return this.each(function(){
        base=file.url;
        const doc=new DOMParser().parseFromString(file.source,'text/html');
        const scripts=[];
        for(const node of doc.querySelectorAll('script')){
          if(node.src||!node.type||node.type==='module'||/^(?:text|application)\/(?:javascript|ecmascript)$/i.test(node.type)){
            if(!node.src)scripts.push([node.textContent,node.type==='module']);
            node.remove();
          }
        }
        const proxy=document.getElementById('send_textarea');
        for(const node of doc.head.querySelectorAll('style'))document.head.append(document.importNode(node,true));
        const body=Array.from(doc.body.childNodes,node=>document.importNode(node,true));
        if(this===document.body&&proxy)body.unshift(proxy);
        this.replaceChildren(...body);
        for(const [text,module] of scripts)execute(text,module);
        if(typeof callback==='function')callback.call(this,file.source,'success',{status:200});
        if(!current)ready(this,file.source);
      });
    };
  })();
  `;
}
