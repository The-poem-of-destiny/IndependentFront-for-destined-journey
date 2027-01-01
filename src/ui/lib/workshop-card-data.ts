/**
 * 授权卡片有时直接对捕获中的自定义数据标签调用 querySelector。只认模板单独插入、
 * 与命中内容逐字相同的文本节点。带连字符的字段使用无命名空间的元素，以免触发
 * 页面注册的自定义元素。解析和复制两步分开，绝不把解析得到的原节点挂到页面上。
 */
export const workshopCardDataRuntime = String.raw`
  (()=>{
    const captures=new Set();
    for(const value of [match.source,...match.captures]){
      if(!value || value.length>524288)continue;
      const text=value.replace(/\r\n?/g,'\n').trim();
      if(/^<[a-z]/i.test(text)&&text.endsWith('>')&&!/<[!?]|\bxmlns\s*[:=]/i.test(text))
        captures.add(text);
    }
    if(!captures.size)return;
    let html;
    function parse(text) {
      // 消息中的实体已由外层文本插槽还原，不进行第二次解码。只接收完整闭合的字段树。
      const xml=new DOMParser().parseFromString('<root>'+text.replaceAll('&','&amp;')+'</root>','application/xml');
      const root=xml.documentElement;
      if(root?.nodeName!=='root'||!root.children.length)return;
      html??=document.implementation.createHTMLDocument('');
      let remaining=2048;
      function copy(source,target,depth){
        if(depth>32)return false;
        for(const child of source.childNodes){
          if(--remaining<0)return false;
          if(child.nodeType===Node.TEXT_NODE){
            if(!depth&&child.data.trim())return false;
            target.append(child.data);
            continue;
          }
          const name=child.localName?.toLowerCase();
          if(!name||child.namespaceURI||!/^[a-z][\w-]{0,63}$/.test(name)||
             /^(?:svg|math|foreignobject|annotation-xml)$/.test(name))return false;
          let node;
          if(name.includes('-')){
            node=document.createElementNS(null,name);
            const upper=name.toUpperCase();
            Object.defineProperties(node,{tagName:{value:upper},nodeName:{value:upper}});
          }else{
            // 不含连字符的未知标签不会被升级，保留作者对 hidden 和 dataset 的操作。
            node=html.createElement(name);
            if(!(node instanceof HTMLUnknownElement))return false;
          }
          // 数据编号供卡片脚本读取，但不能遮蔽文档元素或窗口属性。
          for(const attr of child.attributes){
            const key=attr.name.toLowerCase();
            if(!/^[a-z][\w-]{0,63}$/.test(key)||
               /^(?:on|src|style$|class$|href$|is$|slot$|form|contenteditable$|autofocus$|tabindex$|nonce$|accesskey$)/.test(key))continue;
            if(key==='id'){
              const id=attr.value;
              Object.defineProperty(node,'id',{value:id,configurable:true});
              node.getAttribute=k=>String(k).toLowerCase()==='id'?id:Element.prototype.getAttribute.call(node,k);
            }else node.setAttribute(key,attr.value);
          }
          if(!copy(child,node,depth+1))return false;
          target.append(node);
        }
        return true;
      }
      const out=document.createDocumentFragment();
      if(copy(root,out,0))return out;
    }
    function hydrate(node){
      if(node.length>524288||!node.data.includes('<'))return;
      const text=node.data.trim();
      if(!captures.has(text))return;
      const parent=node.parentElement;
      if(!parent||!document.body?.contains(node)||parent.namespaceURI!==document.body.namespaceURI||
         parent.closest('textarea,pre,code,script,style,template,option,title'))return;
      const content=parse(text);
      if(content)node.replaceWith(content);
    }
    // 紧随数据的普通脚本会同步读取前一个元素，不能等到 DOMContentLoaded。
    const observer=new MutationObserver(records=>{
      for(const entry of records){
        if(entry.type==='characterData')hydrate(entry.target);
        else for(const node of entry.addedNodes)if(node.nodeType===Node.TEXT_NODE)hydrate(node);
      }
    });
    observer.observe(document,{subtree:true,childList:true,characterData:true});
    document.addEventListener('readystatechange',()=>{
      observer.disconnect();
      if(!document.body)return;
      const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
      let node=walker.nextNode();
      while(node){
        const next=walker.nextNode();
        hydrate(node);
        node=next;
      }
    },{once:true});
  })();
`;
