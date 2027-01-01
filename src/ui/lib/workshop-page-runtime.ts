/** 只在获准写入的独立页面里使用。旧页面常在交互结束后定时保存，不把定时任务当作用户手势。 */
export const workshopPageSave = String.raw`
  let pendingPage, pageInteracted=false;
  const discardPage = () => {
    pendingPage?.button.remove();
    pendingPage=undefined;
  };
  const stagePage = patch => {
    if(!pageInteracted || !variables || !mayWrite || !object(patch) || batch || writing || !document.body)return;
    if(pendingPage && pendingPage.before!==variables)discardPage();
    const base=current().chat;
    const candidate=merge(pendingPage?copy(pendingPage.changes):{},copy(patch));
    for(const [key,value] of Object.entries(candidate)){
      // 初次挂载前的空列表、无改动的自动同步不产生待办。
      if(JSON.stringify(value)===JSON.stringify(base[key]) ||
        (!Object.hasOwn(base,key) && Array.isArray(value) && !value.length))delete candidate[key];
    }
    if(!Object.keys(candidate).length){discardPage();return;}
    const next=current();
    merge(next.chat,copy(candidate));
    if(JSON.stringify(next).length>262144){
      discardPage();
      notify('页面更改超出保存上限，未提交。请减少内容后重试。');
      return;
    }
    if(!pendingPage){
      const button=document.createElement('button');
      button.type='button';
      button.textContent='保存页面更改';
      button.style.cssText='position:fixed;right:12px;bottom:12px;z-index:2147483646;padding:7px 12px;border-radius:.5em;border:1px solid currentColor;color:CanvasText;background:Canvas;cursor:pointer;font:14px/1.5 sans-serif';
      button.addEventListener('click',event=>{
        if(!event.isTrusted || !canRequest() || !pendingPage || batch || writing)return;
        const {changes,before}=pendingPage;
        discardPage();
        if(before!==variables){notify('存档已变化，请重新操作');return;}
        write(changes,{type:'chat'},true);
      });
      pendingPage={before:variables,button};
    }
    pendingPage.changes=candidate;
    if(!pendingPage.button.isConnected)document.body.append(pendingPage.button);
  };
`;
