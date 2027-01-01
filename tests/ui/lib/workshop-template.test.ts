/** @vitest-environment jsdom */
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { compileBeautifierSegments } from '@engine/story/beautifier';
import type { BeautifierRule } from '@engine/types/types';
import { floorRenderableRules } from '@ui/composables/useBeautify';
import { workshopDependencyTemplate, workshopTemplate } from '@ui/lib/workshop-template';

function rule(replacement: string): BeautifierRule {
  return {
    id: 'workshop-rule:example:0',
    name: '试读卡片',
    isBuiltin: false,
    enabled: true,
    order: 0,
    scope: 'maintext',
    pattern: '^记录：(?<title>[\\s\\S]+)$',
    flags: 'g',
    replacement,
  };
}

describe('工坊外部脚本的静态编译', () => {
  const url = 'https://cdn.example.org/pkg@v1/main.js';
  // 只运行本文件中固定的测试代码。没有浏览器、网络、宿主模块或字符串动态编译。
  async function run(code: string, globals: Record<string, unknown>) {
    return runInNewContext('(async()=>{\n"use strict";\n' + code + '\n})()', globals, {
      contextCodeGeneration: { strings: false, wasm: false },
    });
  }

  it('经典和模块 src 都替换为哈希清单中的固定入口，忽略标签内文本', async () => {
    const other = 'https://cdn.example.org/lib.mjs';
    const input =
      '<script src="' +
      url +
      '">ignore()</script><script type="module" src="' +
      other +
      '"></script>';
    const { doc } = render(input, '测试');
    const calls: string[] = [];
    for (const node of doc.scripts)
      await run(node.textContent!, {
        __workshopScript: (value: string) => calls.push(value),
        __workshopImport: async (value: string) => {
          await Promise.resolve();
          calls.push(value);
        },
      });
    expect(doc.querySelector('script[src]')).toBeNull();
    expect(doc.scripts[1].type).toBe('module');
    expect(calls).toEqual([url, other]);
    expect(
      workshopTemplate(
        [
          '<script src="data:text/javascript,other"></script>',
          '<script src="https://cdn.example.org/$1.js"></script>',
          '<script type="text/plain" src="' + url + '"></script>',
          '<script src="file:///local.js"></script>',
        ].join(''),
      ).scripts,
    ).toEqual([]);
  });

  it('主体等待静态依赖，支持默认、具名、别名、命名空间和仅副作用声明', async () => {
    const source = [
      'globalThis.log.push(main,renamed,secondary,api.name);',
      'import "' + url + '";',
      'import main,{name as renamed} from "' + url + '";',
      'import secondary,* as api from "' + url + '";',
    ].join('\n');
    const log: unknown[] = [];
    const read = vi.fn(async (key: string) => {
      expect(key).toBe(url);
      await Promise.resolve();
      log.push('已载入');
      return { default: 1, name: 2 };
    });
    const plan = workshopTemplate('<script type="module">' + source + '</script>');
    await run(plan.scripts[0], { log, __workshopImport: read });
    expect(log).toEqual(['已载入', '已载入', '已载入', 1, 2, 1, 2]);
    expect(read).toHaveBeenCalledTimes(3);
    expect(
      workshopTemplate('<script type="module">import x from "./local.js"</script>').scripts,
    ).toEqual([]);
  });

  it('动态导入已知库使用本地默认和具名导出，其他动态入口只交给帧内清单', async () => {
    const template =
      '<script type="module">const {ref,default:lib}=await import("vue");' +
      'const data=await import(path); globalThis.log.push(ref,lib,data);</script>';
    const plan = workshopTemplate(template);
    const log: unknown[] = [];
    const Vue = { ref: '变量' };
    const __workshopImport = vi.fn(async () => 7);
    await run(plan.scripts[0], { Vue, __workshopImport, path: url, log });
    expect(__workshopImport).toHaveBeenCalledExactlyOnceWith(url);
    expect(log).toEqual(['变量', Vue, 7]);
    expect(plan.libraries).toEqual(['vue']);
  });

  it('用注册的源地址交付解构、别名和具名声明，保留导出值后续变化及原生美元字符', async () => {
    const complete = vi.fn();
    const plan = workshopDependencyTemplate(
      [
        'export let balance=2;',
        'export function debit(){balance--}',
        'export const {name:label,...rest}={name:"$1",other:"$$"}, [n,,...more]=[4,5,6];',
        'export class Panel {}',
        'export {label as "标题",n as default};',
        'await Promise.resolve(); debit(); // 注释不能吞掉交付语句',
      ].join('\n'),
      false,
      url,
    );
    expect(plan.classic).toBeUndefined();
    expect(plan.scripts).toEqual([plan.replacement]);
    await run(plan.replacement, { __workshopResolve: complete });
    expect(complete).toHaveBeenCalledTimes(1);
    const [key, exposed] = complete.mock.calls[0];
    expect(key).toBe(url);
    expect(exposed).toMatchObject({
      balance: 1,
      label: '$1',
      标题: '$1',
      rest: { other: '$$' },
      n: 4,
      more: [6],
      default: 4,
    });
    expect(exposed.Panel.name).toBe('Panel');
    expect(Object.isFrozen(exposed)).toBe(true);
    exposed.debit();
    expect(exposed.balance).toBe(0);
  });

  it.each([
    ['export default (1+2);', 3],
    ['export /* 注释 */ default function(){return 4}export const after=0;', 4],
    ['export default function named(){return 5} named();', 5],
    ['export default class{static value=6}', 6],
    ['const __workshopDefault=7; export default __workshopDefault', 7],
  ] as const)('默认声明可单独导出并保持原作用域 %s', async (source, expected) => {
    const complete = vi.fn();
    const plan = workshopDependencyTemplate(source, false, url);
    await run(plan.replacement, { __workshopResolve: complete });
    const value = complete.mock.calls[0][1].default;
    expect(typeof value === 'function' ? (value.value ?? value()) : value).toBe(expected);
  });

  it('无导出时也显式交付空命名空间，经典入口不调用模块桥', async () => {
    const complete = vi.fn();
    const source = 'const $1="$$"; globalThis.ready=true;';
    const plan = workshopDependencyTemplate(source, false, url);
    expect(plan.classic).toBe(source);
    expect(plan.scripts).toEqual([plan.replacement, plan.classic]);
    await run(plan.replacement, { __workshopResolve: complete });
    expect(complete).toHaveBeenCalledExactlyOnceWith(url, {});
    expect(() =>
      workshopDependencyTemplate('export * from "https://other.example.org/app.js"', false, url),
    ).toThrow();
  });
});

/** 用楼层实际的授权和正则展开路径，检查最终 DOM 中的脚本是否仍和授权时一字不差。 */
function render(template: string, text: string) {
  const raw = rule(template);
  const interactive = new Set([raw.id]);
  const [segment] = compileBeautifierSegments(
    '记录：' + text,
    'maintext',
    floorRenderableRules([raw], interactive),
    { escapeCaptures: interactive },
  );
  if (segment?.kind !== 'match') throw new Error('测试规则未命中');
  const doc = new DOMParser().parseFromString(segment.replacement, 'text/html');
  const scripts = [...doc.scripts].filter((s) => !s.type || s.type === 'module');
  expect(new Set(scripts.map((s) => s.textContent))).toEqual(
    new Set(workshopTemplate(template).scripts),
  );
  return { doc, segment };
}

/** DOMParser 不执行脚本。只模拟数据槽之后的固定初始化器运行，不执行测试正文。 */
function initialize(data: HTMLScriptElement, capture: (key: string) => string) {
  const script = data.nextElementSibling!;
  expect(script.localName).toBe('script');
  runInNewContext(
    script.textContent!,
    {
      document: { currentScript: script },
      HTMLScriptElement,
      __workshopCapture: capture,
    },
    { contextCodeGeneration: { strings: false, wasm: false } },
  );
  expect(script.isConnected).toBe(false);
}

describe('工坊替换串编译', () => {
  it('正文只作为字符串进入捕获槽，普通字面量、模板片段、具名捕获和整段引用共用固定脚本', () => {
    const template = [
      '<p title="$<title>">$1</p>',
      '<script>',
      'const fixed = "书页";',
      'globalThis.result = ["$1","前$01后","$10","$<title>","$&","$$1",',
      '  `前${fixed}·$1·${2+3}·$<title>`];',
      '</script>',
    ].join('\r\n');
    const input = '单引号\'，双引号"，反引号`，${名称}，换行\n</script><span>纯文本</span> & $1';
    const { doc, segment } = render(template, input);
    expect(doc.querySelector('p')?.textContent).toBe(input);
    expect(doc.querySelector('p')?.getAttribute('title')).toBe(input);
    expect(doc.querySelector('span')).toBeNull();
    expect(segment.groups).toEqual({ title: input });
    const [code] = workshopTemplate(template).scripts;
    expect(code).not.toContain('纯文本');
    expect(render(template, '另一份记录').doc.scripts[0].textContent).toBe(code);

    // 仅运行测试中写死的代码，模拟桥读取字符串时保留各个槽位的键。
    const slots: Record<string, string> = {
      '1': input,
      '01': input,
      '10': input + '0',
      '<title>': input,
      '&': segment.source,
    };
    const scope = { __workshopCapture: (key: string) => slots[key], result: [] };
    new Function('globalThis', code)(scope);
    expect(scope.result).toEqual([
      input,
      '前' + input + '后',
      input + '0',
      input,
      segment.source,
      '$1',
      '前书页·' + input + '·5·' + input,
    ]);
  });

  it('整段和玩家名占位符只读取数据，正则字面量与具名组保留原语义', () => {
    const template = [
      '<script>',
      'result = ["$0", "全段{{MaTcH}}", `$0·${1}·{{match}}`,',
      '  "<USER>", "名称{{User}}", `{{user}}`, "$<user>", "$$0",',
      '  /<user>/i.test(tag), /{{match}}/.test(macro)];',
      '</script>',
    ].join('\n');
    const source = '记录：{{user}} </script> " 符号 ` $1 ${1}';
    const user = '姓氏"<script>其他()</script>';
    const { doc } = render(template, source);
    const values: Record<string, string> = { '0': source, user, '<user>': '具名组' };
    const scope = {
      result: [],
      tag: '<user>',
      macro: '{{match}}',
      __workshopCapture: (key: string) => values[key],
    };
    runInNewContext(doc.scripts[0].textContent!, scope, {
      contextCodeGeneration: { strings: false, wasm: false },
    });
    expect(scope.result).toEqual([
      source,
      '全段' + source,
      source + '·1·' + source,
      user,
      '名称' + user,
      user,
      '具名组',
      '$0',
      true,
      true,
    ]);
    expect(workshopTemplate('<script>read($0)</script>').scripts).toEqual([]);
  });

  it('无授权时仅靠脚本消费捕获的规则保留原文，已授权也不执行裸捕获和损坏的脚本', () => {
    const scripted = rule('<script>show("$1")</script>');
    const bare = rule('<script>show($1)</script>');
    expect(floorRenderableRules([scripted])).toEqual([]);
    expect(floorRenderableRules([bare], new Set([bare.id]))).toEqual([]);
    for (const token of ['$0', '{{match}}', '{{User}}', '<user>']) {
      const only = rule('<script>show("' + token + '")</script>');
      expect(floorRenderableRules([only])).toEqual([]);
      expect(floorRenderableRules([only], new Set([only.id]))[0].replacement).toContain(
        '__workshopCapture(',
      );
    }
    expect(
      workshopTemplate(
        [
          bare.replacement,
          '<script>if (</script>',
          '<script type="application/json">{"key":"正文"}</script>',
          '<script src="other.js">body()</script>',
          '<script>fixed()</script>',
        ].join(''),
      ).scripts,
    ).toEqual(['fixed()']);
  });

  it('保留成功解析的实体字面量，仅在原脚本无效且运算符修正后能解析时恢复逻辑与', () => {
    const plan = workshopTemplate(
      [
        '<script>if(a &amp;&amp; b) render()</script>',
        '<script>show("&amp;&amp;")</script>',
        '<script>if(a &amp;&amp; ) missing()</script>',
      ].join(''),
    );
    expect(plan.scripts).toEqual(['if(a && b) render()', 'show("&amp;&amp;")']);
  });

  it('只改写父页成员访问，保留字符串、正则和当前文档操作', () => {
    const plan = workshopTemplate(
      '<script>show(parent.document, window["top"].document, self.parent, "parent.document", /window.parent/)</script>',
    );
    expect(plan.scripts).toEqual([
      'show(globalThis.__workshopParent(parent).document, globalThis.__workshopParent(window["top"]).document, globalThis.__workshopParent(self.parent), "parent.document", /window.parent/)',
    ]);
  });

  it('构造器链只构造原 API，不尝试构造父页或默认视图的代理函数', () => {
    const plan = workshopTemplate(
      [
        '<script>/* iframe_events */',
        'result = [new window.parent.Event("input",{bubbles:true}),',
        'new self["top"]["Event"]("change"),new parent.Event("submit"),',
        'new doc.defaultView.Event("keydown")];',
        '</script>',
      ].join('\n'),
    );
    const view = { Event };
    const scope = {
      window: { parent: {} },
      parent: {},
      self: { top: {} },
      doc: { defaultView: {} },
      __workshopParent: () => view,
      __workshopView: () => view,
      result: [] as Event[],
    };
    expect(plan.scripts[0]).toContain(
      'new (globalThis.__workshopParent(window.parent,true)).Event(',
    );
    runInNewContext(plan.scripts[0], scope, {
      contextCodeGeneration: { strings: false, wasm: false },
    });
    expect(scope.result.map((event) => event.type)).toEqual([
      'input',
      'change',
      'submit',
      'keydown',
    ]);
    expect(scope.result[0]).toBeInstanceOf(Event);
    expect(scope.result[0].bubbles).toBe(true);
  });

  it('旧脚本的纯文本数据块仍按原 id 和 textContent 读取，捕获不能结束数据块', () => {
    const template =
      '<script type="text/plain" id="data">$1</script><script>show(document.getElementById("data").textContent)</script>';
    const value = '</textarea><script>文本</script> & "双引号"';
    const { doc } = render(template, value);
    const data = doc.querySelector<HTMLScriptElement>('script#data[type="text/plain"]')!;
    expect(data.textContent).toBe('');
    initialize(data, () => value);
    expect(data.textContent).toBe(value);
    expect(doc.scripts).toHaveLength(2);
  });

  it.each([
    'application/json',
    'Application/JSON; charset=UTF-8',
    'application/ld+json',
    'text/json',
  ])('将 %s 捕获保留为惰性数据，不能闭合数据块或登记额外脚本', (type) => {
    const template =
      '<script type="' +
      type +
      '" id="data">$1</script>' +
      '<script>show(document.querySelector("#data").textContent)</script>';
    const payload = { value: '</textarea><script>attack()</script>&lt; " ` ${1}' };
    const { doc } = render(template, JSON.stringify(payload));
    const data = doc.querySelector<HTMLScriptElement>('script#data')!;
    expect(data.type).toBe(type);
    expect(doc.documentElement.outerHTML).not.toContain('attack()');
    initialize(data, () => JSON.stringify(payload));
    expect(JSON.parse(data.textContent!)).toEqual(payload);
    expect(doc.scripts).toHaveLength(2);
    expect(workshopTemplate(template).handlers).toEqual([]);
  });

  it('惰性数据保留实体原文、首行换行和结束标签，不采纳数据里的脚本声明', () => {
    const source =
      '<script type="application/json" id="data">\n["&lt;", "</textarea>", "$&"]</script>';
    const { doc } = render(source + '<script>receive()</script>', '露珠');
    initialize(doc.querySelector<HTMLScriptElement>('script[type="application/json"]')!, (key) =>
      key === '&' ? '记录：露珠' : '',
    );
    expect(doc.getElementById('data')?.textContent).toBe('\n["&lt;", "</textarea>", "记录：露珠"]');
    const embedded = '<html>' + '例'.repeat(80) + '<script>ignore()</script></html>';
    const json = JSON.stringify({ text: Buffer.from(embedded).toString('base64') });
    expect(
      workshopTemplate('<script type="application/json">' + json + '</script>').scripts,
    ).toEqual([]);
  });

  it('数据本身不申请脚本权限，不向外部或已更换类型的节点写入，不突破脚本数量上限', () => {
    const data = '<script id="data" type="application/json">$1</script>';
    const active = '<script>receive()</script>';
    expect(workshopTemplate(data).scripts).toEqual([]);
    expect(workshopTemplate(data + '<script>broken(</script>').scripts).toEqual([]);
    const external = data.replace('id="data"', 'src="other"');
    expect(workshopTemplate(external + active).scripts).toEqual(['receive()']);
    for (const attr of ['type', 'src']) {
      const { doc } = render(data + active, '内容');
      const node = doc.querySelector<HTMLScriptElement>('script#data')!;
      node.setAttribute(attr, attr === 'type' ? 'text/javascript' : 'other');
      const capture = vi.fn(() => '不应读取');
      initialize(node, capture);
      expect(capture).not.toHaveBeenCalled();
      expect(node.textContent).toBe('');
    }
    const scripts = Array.from(
      { length: 32 },
      (_, i) => '<script>receive(' + i + ')</script>',
    ).join('');
    const full = workshopTemplate(data + scripts);
    expect(full.scripts).toHaveLength(32);
    expect(full.replacement).toBe(data + scripts);
  });

  it('只为实际插入的模板登记固定事件，动态实参逐个转义并从按钮数据读取', () => {
    const template = [
      '<script>',
      'const name = "$1", extra = true;',
      'const sample = `<button onclick="example()">`;',
      'let markup = `<button onclick="choose(\'${name}\', \'${"$1"}\')">选择</button>',
      '${extra ? `<button onclick="show(\'${name}\', \'more\')">更多</button>` : ""}`;',
      'panel.innerHTML = markup;',
      'panel.insertAdjacentHTML("beforeend", \'<button onclick="closePanel()">合上</button>\');',
      '</script>',
    ].join('\n');
    const input = '名字\'"); boom() // &quot; </button><img src=x onerror=boom()> ${1}';
    const { doc } = render(template, input);
    const panel = document.createElement('div');
    runInNewContext(
      doc.scripts[0].textContent!,
      { panel, __workshopCapture: () => input },
      {
        contextCodeGeneration: { strings: false, wasm: false },
      },
    );
    const buttons = [...panel.querySelectorAll('button')];
    const events = buttons.map((button) => button.getAttribute('onclick'));
    expect(events).toEqual([
      'choose(this.dataset.workshopArg0, this.dataset.workshopArg1)',
      "show(this.dataset.workshopArg0, 'more')",
      'closePanel()',
    ]);
    expect([...workshopTemplate(template).handlers].sort()).toEqual(events.sort());
    expect(buttons[0].dataset.workshopArg0).toBe(input);
    expect(buttons[0].dataset.workshopArg1).toBe(input);
    expect(buttons[1].dataset.workshopArg0).toBe(input);
    expect(panel.querySelector('img')).toBeNull();
    expect(render(template, '不同名字').doc.scripts[0].textContent).toBe(
      doc.scripts[0].textContent,
    );
  });

  it('动态函数名、整段事件、属性中的示例和未编译成功的脚本都不能扩充事件清单', () => {
    const plan = workshopTemplate(
      [
        '<script>',
        'const text = "$1";',
        'panel.innerHTML = `<div title="${`<button onclick=example()>`}">',
        '<!-- <button onclick="comment()"> -->',
        '<textarea>${`<button onclick=example()>`}</textarea>',
        '<button onclick="${text}">事件</button><button onclick="${text}()">函数</button>',
        '<button onclick="pick(${text})">代码</button><button onclick="pick(\'$1\')">捕获</button>',
        '<button onclick="ok() &amp;&amp; next()">固定</button></div>`;',
        '</script>',
        '<script>root.innerHTML=`<button onclick="invalid()">`; consume($1)</script>',
      ].join(''),
    );
    expect(plan.scripts).toHaveLength(1);
    expect(plan.handlers).toEqual(['ok() && next()']);
  });

  it('内联事件按固定正文去重，跳过捕获值、超长内容和脚本字符串里的伪属性', () => {
    const plan = workshopTemplate(
      [
        '<button onclick="show()" onfocus="show()">展开</button>',
        '<button onclick="show(1, \'$1\')" onfocus="show(\'$<id>\')"></button>',
        '<button onmouseup="' + 'a'.repeat(2049) + '"></button>',
        '<script>const sample=`<button onclick="sample()">`</script>',
      ].join(''),
    );
    expect(plan.handlers).toEqual(['show()']);
  });

  it('静态事件的摘要按浏览器读取的原文计算，保留空白、换行并解码实体', () => {
    const source =
      '<button onclick="  valid() &amp;&amp;\r\n show(&quot;题记&quot;)  ">展开</button>';
    const attr = new DOMParser()
      .parseFromString(source, 'text/html')
      .querySelector('button')
      ?.getAttribute('onclick');
    expect(attr).toBe('  valid() &&\n show("题记")  ');
    expect(workshopTemplate(source).handlers).toEqual([attr]);
  });

  it('注释、纯文本元素、普通文本和属性值中的示例代码不参与授权', () => {
    const markup = [
      '<!-- <script>comment()</script><a onclick="comment()">示例</a> -->',
      '<textarea><script>example()</script><button onclick="example()"></button></textarea>',
      '<p> onclick="plain()"</p>',
      '<div title=\'示例 onclick="title()"\'></div>',
      '<button onclick="openPanel()">展开</button><script>attach()</script>',
    ].join('');
    const plan = workshopTemplate(markup);
    expect(plan.scripts).toEqual(['attach()']);
    expect(plan.handlers).toEqual(['openPanel()']);
  });

  it('整页代码围栏只替换有效脚本，保留围栏、页面属性与惰性模板', () => {
    const before =
      '\n```html\r\n<!doctype html><html onfocus="focusPanel()"><body><template><script>sample()</script></template>';
    const after = '</body></html>\r\n```\n';
    const template =
      before + '<script data-title="1 > 0">if (ok &amp;&amp; open) show()</script>' + after;
    const plan = workshopTemplate(template);
    expect(plan.scripts).toEqual(['if (ok && open) show()']);
    expect(plan.handlers).toEqual(['focusPanel()']);
    expect(plan.replacement).toBe(template.replace('&amp;&amp;', '&&'));
  });

  it('嵌入的静态文档只登记自身固定脚本和事件，含捕获的载体不能声明额外脚本', () => {
    const html =
      '<!doctype html><html><body>' +
      '内容'.repeat(70) +
      '<button onclick="openCard()">展开</button><script>jQuery("main")\r\n</script><script src="other.js">skip()</script></body></html>';
    const data = Buffer.from(html).toString('base64');
    const template = '<script type="application/octet-stream">' + data + '</script>';
    expect(workshopTemplate(template)).toEqual({
      replacement: template,
      scripts: ['jQuery("main")\n'],
      handlers: ['openCard()'],
      libraries: ['jquery'],
    });
    const plain = template.replace('application/octet-stream', 'text/plain');
    expect(workshopTemplate(plain)).toEqual({ ...workshopTemplate(template), replacement: plain });
    expect(workshopTemplate(plain.replace(data, data + ' $1')).scripts).toEqual([]);
    expect(workshopTemplate(template.replace(data, data + ' $1')).scripts).toEqual([]);
  });
});
