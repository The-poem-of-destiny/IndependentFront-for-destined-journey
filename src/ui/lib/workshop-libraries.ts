/** 已安装作品可引用的浏览器发行版。随应用构建，用户授权该规则后才加载；不向卡片暴露宿主模块或连接。 */
type WorkshopModule =
  | 'jquery'
  | 'lodash'
  | 'vue'
  | 'vue-router'
  | 'pinia'
  | 'gsap'
  | 'cropperjs'
  | 'immer'
  | 'json5'
  | 'klona'
  | 'scheduler'
  | 'openseadragon'
  | 'zod';

export type WorkshopLibrary = WorkshopModule | 'fontawesome';

const globals: Record<WorkshopModule, string> = {
  jquery: 'jQuery',
  lodash: '_',
  vue: 'Vue',
  'vue-router': 'VueRouter',
  pinia: 'Pinia',
  gsap: 'gsap',
  cropperjs: 'Cropper',
  immer: 'immer',
  json5: 'JSON5',
  klona: 'Klona',
  scheduler: 'Scheduler',
  openseadragon: 'OpenSeadragon',
  zod: 'z',
};

/** 识别常见裸包名及 CDN 包路径，只解析本地已知的包，地址本身无下载权限。 */
export function workshopImport(specifier: string): WorkshopModule | undefined {
  const match =
    /^(?:https:\/\/(?:[\w-]+\.)?(?:jsdelivr\.net\/npm\/|unpkg\.com\/|esm\.sh\/|cdnjs\.cloudflare\.com\/ajax\/libs\/))?(jquery|lodash|vue|vue-router|pinia|gsap|cropperjs|immer|json5|klona|scheduler|openseadragon|zod)(?:@[\w.^~-]+)?(?:\/[^?#]*)?(?:[?#].*)?$/i.exec(
      specifier,
    );
  return match?.[1].toLowerCase() as WorkshopModule | undefined;
}

export function workshopGlobal(library: WorkshopModule, name = 'default'): string {
  const base = 'globalThis.' + globals[library];
  if (name === 'default' || name === '*' || name === globals[library]) return base;
  return base + '[' + JSON.stringify(name) + ']';
}

export function detectWorkshopLibraries(code: string, libraries: Set<WorkshopLibrary>) {
  if (/(?:^|[^\w$])\$\s*\(|\bjQuery\b/.test(code)) libraries.add('jquery');
  if (/\b_\.\w+/.test(code)) libraries.add('lodash');
  if (/\bVue\b/.test(code)) libraries.add('vue');
  if (/\bVueRouter\b/.test(code)) libraries.add('vue-router');
  if (/\bPinia\b/.test(code)) libraries.add('pinia');
  if (/\bgsap\b/.test(code)) libraries.add('gsap');
  if (/\bz\.(?:object|record|union|literal|coerce|string|number|boolean|array)\b/.test(code))
    libraries.add('zod');
  if (/\bCropper\b/.test(code)) libraries.add('cropperjs');
}

// 不使用宿主已初始化的 Vue、Pinia 或任何插件实例。每张卡片在自己的全局对象上执行本地发行版。
async function librarySource(name: WorkshopLibrary) {
  switch (name) {
    case 'fontawesome':
      return (await import('virtual:workshop-fontawesome')).default;
    case 'jquery':
      return (await import('jquery/dist/jquery.min.js?raw')).default;
    case 'lodash':
      return (await import('lodash/lodash.min.js?raw')).default;
    case 'vue':
      return (await import('vue/dist/vue.runtime.global.prod.js?raw')).default;
    case 'vue-router':
      return (await import('vue-router/dist/vue-router.global.prod.js?raw')).default;
    case 'pinia':
      return (
        'var VueDemi = Object.assign({ isVue2: false, isVue3: true }, Vue);\n' +
        (await import('pinia/dist/pinia.iife.prod.js?raw')).default
      );
    case 'gsap':
      return (await import('gsap/dist/gsap.min.js?raw')).default;
    case 'json5':
      return (await import('json5/dist/index.min.js?raw')).default;
    case 'openseadragon':
      return (
        (await import('openseadragon/build/openseadragon/openseadragon.min.js?raw')).default +
        (await import('virtual:workshop-osd-buttons')).default
      );
    case 'immer':
      return (await import('virtual:workshop-immer')).default;
    case 'klona':
      return (await import('virtual:workshop-klona')).default;
    case 'scheduler':
      return (await import('virtual:workshop-scheduler')).default;
    case 'zod':
      return (await import('virtual:workshop-zod')).default;
    case 'cropperjs':
      return (await import('cropperjs/dist/cropper.min.js?raw')).default;
  }
}

export async function loadWorkshopLibraries(libraries: readonly WorkshopLibrary[]) {
  const ordered = new Set<WorkshopLibrary>();
  if (libraries.includes('pinia') || libraries.includes('vue-router')) ordered.add('vue');
  for (const library of libraries) ordered.add(library);
  return Promise.all([...ordered].map(librarySource));
}
