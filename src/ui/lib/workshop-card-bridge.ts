import type { BeautifierMatchSegment } from '@engine/story/beautifier';
import type { WorkshopResource } from './workshop-resources';
import type { WorkshopPageRecord } from './workshop-page-records';
import { workshopCardRuntime } from './workshop-card-runtime';

/** 只随受限楼层帧下发。宿主只信任已安装模板的摘要，绝不接受帧指定的地址或变量路径。 */
export interface WorkshopFramePolicy {
  hashes: readonly string[];
  handlers?: readonly string[];
  libraries?: readonly string[];
  resources?: readonly WorkshopResource[];
  records?: readonly WorkshopPageRecord[];
  match?: Pick<BeautifierMatchSegment, 'source' | 'captures' | 'groups'>;
  messageIndex?: number;
  user?: boolean;
  stat?: string;
  variables?: string;
  write?: boolean;
  prompts?: boolean;
  images?: boolean;
  imageUrls?: readonly string[];
  opening?: boolean;
  configure?: boolean;
}

export function workshopCardBridge(
  policy: WorkshopFramePolicy,
  literal: (value: unknown) => string,
): string {
  const parts: string[] = [];
  if (policy.configure) {
    parts.push(`
  addEventListener('click', (event) => {
    if (event.isTrusted && !getSelection()?.toString() && !event.target.closest?.('a, summary, input, textarea, select')) post('configure');
  });`);
  }

  if (policy.hashes.length || policy.handlers?.length) {
    parts.push(workshopCardRuntime(policy, literal));
    parts.push(String.raw`
  // 对话框可能位于 Shadow DOM，常规页面高度观察不到它。只扩展本卡，不移动或复制弹窗。
  if (typeof HTMLDialogElement !== 'undefined') {
    const show = HTMLDialogElement.prototype.showModal;
    const dialogs = new Set();
    HTMLDialogElement.prototype.showModal = function() {
      show.call(this);
      if (!navigator.userActivation?.isActive || dialogs.has(this)) return;
      // 在透明首帧被合成后再跨进程调整 iframe 高度，可能只画出遮罩。
      // 只结束弹窗自身从全透明开始的单次入场动画，保留子元素、背景和退场动效。
      for (const animation of this.getAnimations?.() ?? []) {
        const effect = animation.effect;
        if (effect?.target !== this || effect.pseudoElement || animation.playState !== 'running' ||
            animation.playbackRate <= 0 || !Number.isFinite(effect.getComputedTiming().endTime)) continue;
        const frames = effect.getKeyframes();
        if (effect.getTiming().iterations === 1 && Number(frames[0]?.opacity) === 0 &&
            Number(frames[frames.length - 1]?.opacity) > 0) animation.finish();
      }
      dialogs.add(this);
      post('dialog', { open: true });
      this.addEventListener('close', () => {
        dialogs.delete(this);
        if (!dialogs.size) post('dialog', { open: false });
      }, {once:true});
    };
  }
  // CSP 不能覆盖所有浏览器通信能力，额外关闭脚本通常会使用的实时连接入口。
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']) {
    try { Object.defineProperty(window, name, {value: undefined, configurable: false, writable: false}); } catch (_) {}
  }`);
  }

  if (policy.images)
    parts.push(String.raw`
  // 图片字节由宿主按固定清单下载。只在本帧创建临时 URL，随文档一起释放。
  const images = new Map();
  const allowedImages = new Set(${literal(policy.imageUrls ?? [])});
  const pendingImages = new Map();
  const failedImages = new Set();
  const imageList = [...allowedImages];
  let canDecode = false, observing = false;
  const decode = url => post('workshop-decode',{imageIndex:imageList.indexOf(url)});
  window.__workshopImage = url => {
    if(!allowedImages.has(url)||failedImages.has(url))return;
    if(images.has(url))return images.get(url).blob;
    if(!pendingImages.has(url)){
      let finish;
      const promise=new Promise(resolve=>{finish=resolve;});
      // 串行下载可能在队列里等待。结果和超时由宿主的同一份清单决定。
      pendingImages.set(url,{promise,resolve:finish});
      if(canDecode)decode(url);
    }
    return pendingImages.get(url).promise;
  };
  const localUrl = (url) => {
    const image = images.get(url);
    if (image) return image.local ??= URL.createObjectURL(image.blob);
    if(canDecode)window.__workshopImage(url);
  };
  const replaceImage = (text) => text.replace(/https:\/\/[^\s'")<>]+/gi, (url) => localUrl(url) || url);
  const applyImage = (element) => {
    if (element.tagName === 'STYLE') {
      const css = element.textContent;
      const local = replaceImage(css);
      if (css !== local) element.textContent = local;
    }
    const style = element.getAttribute('style');
    if (style && style.includes('https://')) {
      const local = replaceImage(style);
      if (style !== local) element.setAttribute('style', local);
    }
    if (element.tagName === 'IMG') {
      const url = localUrl(element.getAttribute('src'));
      if (url) element.setAttribute('src', url);
    }
  };
  const localize = (root) => {
    if (root instanceof Element) applyImage(root);
    root.querySelectorAll('style, [style], img[src]').forEach(applyImage);
  };
  let scheduledImages = false;
  const observe = () => {
    if(observing)return;
    observing=true;
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes' || record.target.tagName === 'STYLE') applyImage(record.target);
        for (const added of record.addedNodes) if (added instanceof Element) localize(added);
      }
    }).observe(document.documentElement, { childList: true, subtree: true, attributeFilter: ['style', 'src'] });
  };
  addEventListener('message', (event) => {
    const data = event.data;
    if (event.source !== parent || data?.source !== source || data.bridgeId !== bridgeId)return;
    if(data.type==='workshop-images-ready' && !canDecode){
      canDecode=true;
      pendingImages.forEach((_,url)=>decode(url));
      observe();
      localize(document);
      return;
    }
    if(data.type !== 'workshop-image' || images.has(data.url))return;
    if(!data.blob && allowedImages.has(data.url)){
      failedImages.add(data.url);
      pendingImages.get(data.url)?.resolve();
      pendingImages.delete(data.url);
      return;
    }
    if(!(data.blob instanceof Blob))return;
    failedImages.delete(data.url);
    images.set(data.url, {blob:data.blob});
    pendingImages.get(data.url)?.resolve(data.blob);
    pendingImages.delete(data.url);
    if (!scheduledImages) {
      scheduledImages = true;
      requestAnimationFrame(() => { scheduledImages = false; localize(document); });
    }
    observe();
  });`);
  return parts.join('\n');
}
