import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { workshopDependencyTemplate, workshopTemplate } from '@ui/lib/workshop-template';
import { loadWorkshopLibraries, workshopImport } from '@ui/lib/workshop-libraries';

describe('工坊模块和本地发行版', () => {
  it('面板或依赖使用图标时才加载本地样式，两套字体都随帧提供', async () => {
    const plan = workshopTemplate('<i class="fa-solid fa-star"></i><script>void 0</script>');
    const external = workshopDependencyTemplate('const icon = "far fa-star"', false);
    expect(plan.libraries).toEqual(['fontawesome']);
    expect(external.libraries).toEqual(['fontawesome']);
    expect(workshopTemplate('<script>const far = 8</script>').libraries).toEqual([]);
    const [source] = await loadWorkshopLibraries([...plan.libraries, ...external.libraries]);
    const style = { textContent: '' };
    runInNewContext(source, {
      document: { createElement: () => style, head: { appendChild: () => style } },
    });
    expect(style.textContent.includes('.fa-star')).toBe(true);
    expect(style.textContent.match(/url\("data:[^,]+;base64,d09GMg/g)).toHaveLength(2);
    expect(style.textContent.match(/url\(/g)).toHaveLength(2);
  });

  it('已知 CDN 和裸包名使用本地全局对象，动态入口经清单解析', () => {
    const plan = workshopTemplate(
      [
        '<script src="https://cdn.jsdelivr.net/npm/jquery@3.7.1/dist/jquery.min.js"></script>',
        '<script type="module">',
        'import {ref as field} from "vue";',
        'import * as state from "pinia";',
        'import anim from "https://esm.sh/gsap@3.13.0";',
        'await import(url);',
        '</script>',
      ].join(''),
    );
    expect([...plan.libraries].sort()).toEqual(['gsap', 'jquery', 'pinia', 'vue']);
    expect(plan.replacement).not.toMatch(/https:|<script src/);
    expect(plan.scripts[0]).toContain('const field=globalThis.Vue["ref"];');
    expect(plan.scripts[0]).toContain('const state=globalThis.Pinia;');
    expect(plan.scripts[0]).toContain('const anim=globalThis.gsap;');
    expect(plan.scripts[0]).toContain('await globalThis.__workshopImport(url)');
  });

  it('识别固定库路径，不把包名前缀和陌生域名当成本地库', () => {
    expect(workshopImport('https://unpkg.com/cropperjs@1.5/dist/cropper.min.js')).toBe('cropperjs');
    expect(
      workshopImport('https://cdnjs.cloudflare.com/ajax/libs/jquery/3.7.1/jquery.min.js'),
    ).toBe('jquery');
    expect(workshopImport('https://cdn.jsdelivr.net/npm/openseadragon@6/+esm')).toBe(
      'openseadragon',
    );
    expect(workshopImport('vue-router')).toBe('vue-router');
    expect(workshopImport('vue-router-extra')).toBeUndefined();
    expect(workshopImport('scheduler-next')).toBeUndefined();
    expect(workshopImport('https://example.org/npm/klona/+esm')).toBeUndefined();
    expect(workshopImport('https://example.org/npm/jquery')).toBeUndefined();
    expect(workshopImport('http://cdn.jsdelivr.net/npm/vue')).toBeUndefined();
  });

  it('无 DOM 也能静态识别旧脚本用到的全局 API，在隔离帧里才解析界面', () => {
    const code =
      '$(function () { const rows = _.get(data,"items"); Vue.createApp(view).use(Pinia.createPinia()); gsap.to(rows,{}); new Cropper(image); z.object({}); });';
    const plan = workshopTemplate('<script>' + code + '</script>');
    expect([...plan.libraries].sort()).toEqual([
      'cropperjs',
      'gsap',
      'jquery',
      'lodash',
      'pinia',
      'vue',
      'zod',
    ]);
    expect(plan.scripts).toEqual([code]);
  });

  it('外部模块与页面脚本保留其自身的正则、双美元和压缩器标识符', () => {
    const body = 'const $1="$$"; show($1, "a".replace(/(a)/, "$1$&$$"), "$<name>");';
    const page = '<script type="module">' + body + '</script>';
    expect(workshopDependencyTemplate(body, false)).toMatchObject({
      replacement: body,
      scripts: [body],
    });
    expect(workshopDependencyTemplate(page, true)).toMatchObject({
      replacement: page,
      scripts: [body],
    });
    expect(() => workshopDependencyTemplate('await import(', false)).toThrow();
  });

  it('依赖模块查询消息帧时，父页和当前帧都指向局部兼容接口', () => {
    const module =
      'eventOn(iframe_events.MESSAGE_IFRAME_RENDER_ENDED, () => observe(window.parent.document,window.frameElement));';
    const plan = workshopDependencyTemplate(module, false);
    expect(plan.scripts[0]).toContain('globalThis.__workshopParent(window.parent,true).document');
    expect(plan.scripts[0]).toContain('globalThis.__workshopFrame');
    expect(plan.scripts[0]).not.toMatch(/window\.(?:parent\.document|frameElement)/);
  });

  it('外部依赖也使用本地库绑定，模块别名和默认导出可同时使用', () => {
    const source =
      'import {produce as edit} from "https://cdn.jsdelivr.net/npm/immer@11/+esm"; import parser from "json5";';
    const plan = workshopDependencyTemplate(source, false);
    expect(plan.libraries).toEqual(['immer', 'json5']);
    expect(plan.scripts[0]).toContain('const edit=globalThis.immer["produce"]');
    expect(plan.scripts[0]).toContain('const parser=globalThis.JSON5');
  });

  it('依赖页的调度器命名空间和克隆函数按需绑定，支持优先级调度、取消及独立副本', async () => {
    const plan = workshopDependencyTemplate(
      '<script type="module">' +
        'import * as tasks from "https://cdn.jsdelivr.net/npm/scheduler/+esm";' +
        'import {klona as clone} from "https://cdn.jsdelivr.net/npm/klona/+esm";' +
        'const original = {rows:[{n:1}]}, copied = clone(original); copied.rows[0].n++;' +
        'new Promise(resolve => {' +
        'const cancelled=tasks.unstable_scheduleCallback(tasks.unstable_ImmediatePriority,()=>resolve("错误"));' +
        'tasks.unstable_cancelCallback(cancelled);' +
        'tasks.unstable_scheduleCallback(tasks.unstable_NormalPriority,()=>resolve([' +
        'tasks.unstable_getCurrentPriorityLevel()===tasks.unstable_NormalPriority,' +
        'original.rows[0].n,copied.rows[0].n]));' +
        '})</script>',
      true,
    );
    expect(plan.libraries).toEqual(['scheduler', 'klona']);
    expect(plan.scripts).toHaveLength(1);
    expect(plan.scripts[0]).not.toContain('https:');
    const scripts = await loadWorkshopLibraries(plan.libraries);
    const actual = runInNewContext(
      [...scripts, ...plan.scripts].join('\n'),
      { setTimeout, clearTimeout },
      { contextCodeGeneration: { strings: false, wasm: false } },
    );
    await expect(actual).resolves.toEqual([true, 1, 2]);
  });

  it('旧页引用 VueRouter 时先在隔离帧载入 Vue，内存路由不依赖宿主地址', async () => {
    const plan = workshopDependencyTemplate(
      'const router = VueRouter.createRouter({history:VueRouter.createMemoryHistory(),' +
        'routes:[{path:"/step/:id",component:{}}]}); router.resolve("/step/3").params.id',
      false,
    );
    expect(plan.libraries).toEqual(['vue-router']);
    const sources = await loadWorkshopLibraries([...plan.libraries, 'vue', 'vue-router']);
    expect(sources).toHaveLength(2);
    expect(
      runInNewContext(
        [...sources, ...plan.scripts].join('\n'),
        {},
        {
          contextCodeGeneration: { strings: false, wasm: false },
        },
      ),
    ).toBe('3');
  });

  it('构建出的 Immer 和 Zod 在无宿主模块、禁止动态编译的独立环境可直接使用', async () => {
    const [immer, zod] = await loadWorkshopLibraries(['immer', 'zod']);
    const program = [
      immer,
      zod,
      'const data = z.object({n:z.number()}).parse({n:2});',
      'const changed = immer.produce(data, draft => { draft.n += 1 });',
      '[data.n,changed.n]',
    ].join('\n');
    const result = runInNewContext(
      program,
      {},
      { contextCodeGeneration: { strings: false, wasm: false } },
    );
    expect(result).toEqual([2, 3]);
  });

  it('地图导航按钮使用包内的全套状态贴图，作者的其他图像不变', async () => {
    const source = (await import('virtual:workshop-osd-buttons')).default;
    const viewer = { makeTransparentImage: (src: string) => src };
    new Function('globalThis', source)({ OpenSeadragon: viewer });
    for (const button of [
      'zoomin',
      'zoomout',
      'home',
      'fullpage',
      'flip',
      'rotateleft',
      'rotateright',
      'next',
      'previous',
    ]) {
      for (const state of ['rest', 'hover', 'grouphover', 'pressed']) {
        expect(
          viewer.makeTransparentImage(
            'https://example.org/buttons/' + button + '_' + state + '.png?v=3',
          ),
        ).toMatch(/^data:image\/png;base64,iVBOR/);
      }
    }
    expect(viewer.makeTransparentImage('other_rest.png')).toBe('other_rest.png');
  });

  it('按需加载全部已知发行版源码，Pinia 只引入一次前置 Vue，宿主不执行这些库', async () => {
    const before = Reflect.get(globalThis, 'Vue');
    const sources = await loadWorkshopLibraries([
      'pinia',
      'jquery',
      'vue',
      'pinia',
      'lodash',
      'gsap',
      'cropperjs',
      'immer',
      'json5',
      'openseadragon',
      'zod',
      'scheduler',
      'klona',
      'vue-router',
    ]);
    const names = [
      'Vue',
      'Pinia',
      'jQuery',
      'lodash',
      'gsap',
      'Cropper',
      'immer',
      'JSON5',
      'OpenSeadragon',
      'ZodString',
      'Scheduler',
      'Klona',
      'VueRouter',
    ];
    expect(sources).toHaveLength(names.length);
    sources.forEach((code, index) => {
      expect(code).toContain(names[index]);
      // 只检查浏览器发行版语法，不调用脚本。
      expect(() => new Function(code)).not.toThrow();
    });
    expect(Reflect.get(globalThis, 'Vue')).toBe(before);
  });
});
