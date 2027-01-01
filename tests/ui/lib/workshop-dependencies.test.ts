import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  downloadWorkshopData,
  downloadWorkshopDependency,
  workshopDataUrls,
  workshopDependencyUrls,
} from '@ui/lib/workshop-dependencies';

const origin = 'https://cdn.example.org';
const script = origin + '/main.js';
const page = origin + '/index.html';
const controller = () => new AbortController();

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('工坊正则的静态依赖清单', () => {
  it('只按安装模板中声明的版本展开镜像入口，不运行解析器', () => {
    const execute = vi.fn();
    vi.stubGlobal('execute', execute);
    expect(
      workshopDependencyUrls(`
      <script>
        (async () => {
          var source = {"version":"1.2.0","roots":["${origin}/pkg/{version}","https://mirror.example.org/{version}/"]};
          var resolve = async function (config, key) { execute(); };
          try {
            var found = await resolve(source, 'views/main.html');
            $('body').load(found.root + '/views/main.html');
          } catch {}
        })();
      </script>
      <script type="module">
        if ('$1' === 'ok') {
          const tag = '2.1';
          const pattern = '${origin}/pkg@v{version}/index.js';
          try { await import(pattern.replace('{version}', tag)); } catch {}
        }
      </script>
    `),
    ).toEqual([
      origin + '/pkg/1.2.0/views/main.html',
      'https://mirror.example.org/1.2.0/views/main.html',
      origin + '/pkg@v2.1/index.js',
    ]);
    expect(execute).not.toHaveBeenCalled();
  });

  it('按出现顺序识别模块、外链脚本和固定 HTML 加载，去重并跳过内置库', () => {
    expect(
      workshopDependencyUrls(`
      <script defer src="${script}"></script>
      <script type=module>
        import '${script}';
        import x from '${origin}/pkg.mjs';
        import('https://cdn.jsdelivr.net/npm/vue@3/dist/vue.global.js');
        $('body').load('${page}');
        import('${origin}/load.js');
      </script>
    `),
    ).toEqual([script, origin + '/pkg.mjs', page, origin + '/load.js']);
    expect(
      workshopDependencyUrls(
        Array.from({ length: 12 }, (_, i) => `<script src=${origin}/${i}.js></script>`).join(''),
      ),
    ).toHaveLength(8);
  });

  it('跳过正文、注释、数据块、普通链接和无法静态确定的地址', () => {
    expect(
      workshopDependencyUrls(`
      ${script} <a href="${page}">链接</a>
      <!-- <script src="${script}"></script> -->
      <textarea><script src="${script}"></script></textarea>
      <div title="<script src='${script}'></script>"></div>
      <script type="text/plain">import('${script}')</script>
      <script data-note=" src='${script}'"></script>
      <script>
        const label = "import('${script}')";
        // import('${script}')
        const pattern = '${origin}/{version}/main.js';
        import(pattern.replace('{version}', window.version));
        import('${origin}/$1.js');
        import('${origin}/' + name + '.js');
        import('${page}');
        fetch('${script}');
        $('body').load('${script}');
        var cfg = {version: read(), roots: ['${origin}/{version}']};
        resolve(cfg, 'index.html');
      </script>
      <script>import('${script}'); (</script>
    `),
    ).toEqual([]);
  });

  it('清单和下载均拒绝非固定、公网之外和宿主自己的地址', async () => {
    vi.stubGlobal('location', new URL('https://app.example.org'));
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    for (const url of [
      'https://app.example.org/a.js',
      'https://localhost/a.js',
      'https://dev.localhost/a.js',
      'https://10.0.0.1/a.js',
      'https://[::1]/a.js',
      'https://router.local/a.js',
      'http://cdn.example.org/a.js',
      'https://a:b@cdn.example.org/a.js',
      origin + ':443/a.js',
      origin + ':8080/a.js',
      origin + '/x?next=a.js',
      origin + '/x#a.js',
      origin + '/a/../x.js',
      origin + '/%2e%2e/a.js',
      origin + '/a.css',
    ]) {
      expect(workshopDependencyUrls(`<script src="${url}"></script>`)).toEqual([]);
      await expect(downloadWorkshopDependency(url, controller().signal)).rejects.toThrow('地址');
    }
    expect(request).not.toHaveBeenCalled();
  });
});

describe('已核对依赖页面的数据文件', () => {
  const root = origin + '/v2';
  const entry = root + '/pages/index.html';
  function loader(base: string) {
    return [
      '<script type="module">',
      'const root = (userRoot ? userRoot : "' + base + '").replace(/\\/+$/, "");',
      'const asset = file => `${root}/${file.replace(/^\\/+/,"")}`;',
      'async function request(url){return await (async(path) => fetch(path))(url)}',
      'const read = file => request((name => asset(`static/data/${name}`))(file));',
      'const call = async(file,label) => { const data=await read(file);return data; };',
      'const unrelated = "unrelated.json";',
      'log("unrelated.json");',
      'call("a.json","A");call("b.json","B");call("a.json");call(runtime);',
      'call("../bad.json");call("x?password=json.json");call("https://other.example.org/secret.json");',
      '</script>',
    ].join('\n');
  }
  it('沿调用关系解析常量目录与静态首参，不采集无关字符串或运行时输入', () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    expect(workshopDataUrls(entry, loader(root))).toEqual([
      root + '/static/data/a.json',
      root + '/static/data/b.json',
    ]);
    expect(workshopDataUrls(entry, loader(root + '/pages/'))).toEqual([
      root + '/pages/static/data/a.json',
      root + '/pages/static/data/b.json',
    ]);
    expect(request).not.toHaveBeenCalled();
  });

  it('旧页面的绝对目录模板只沿静态首参访问同一包的同一发行版本', () => {
    const base = origin + '/public/authors/manual@1.2.3';
    const page = base + '/dist/panel/index.html';
    const load = (prefix: string) =>
      '<script type="module">' +
      'async function read(name,label){try{return await fetch(`' +
      prefix +
      '${name}`)}catch{}}' +
      'const preview=async n=>fetch(`' +
      prefix +
      '${n}`);' +
      'read("one.json", "甲");preview("two.json");read("one.json", "甲");' +
      'read(other);read("../secret.json");log("unused.json");read("x.json?q=y");' +
      '</script>';
    expect(workshopDataUrls(page, load(base + '/catalog/files/'))).toEqual([
      base + '/catalog/files/one.json',
      base + '/catalog/files/two.json',
    ]);
    expect(workshopDataUrls(page, loader(base))).toEqual([
      base + '/static/data/a.json',
      base + '/static/data/b.json',
    ]);
    expect(workshopDataUrls(entry, load(root + '/pages/files/'))).toEqual([
      root + '/pages/files/one.json',
      root + '/pages/files/two.json',
    ]);
    for (const prefix of [
      origin + '/public/authors/manual@1.2.30/catalog/',
      origin + '/public/authors/second@1.2.3/catalog/',
      origin + '/public/else/manual@1.2.3/catalog/',
      base.replace('cdn.', 'other.') + '/catalog/',
      base + '/../catalog/',
      base + '/%2e%2e/catalog/',
      base + '/${custom}/',
      base + '/${name}/',
      origin + '/',
    ]) {
      expect(workshopDataUrls(page, load(prefix))).toEqual([]);
    }
    const unpinned = base.replace('@1.2.3', '@next');
    expect(workshopDataUrls(unpinned + '/index.html', load(base + '/files/'))).toEqual([]);
    expect(workshopDataUrls(base + '/index.html', load(unpinned + '/files/'))).toEqual([]);
    expect(
      workshopDataUrls(unpinned + '/dist/panel/index.html', load(unpinned + '/files/')),
    ).toEqual([]);
  });

  it('拒绝站点根、跨站、不同目录、凭据和非页面来源，忽略不可执行标签及错误脚本', () => {
    for (const base of [
      origin,
      root + '/pages/other',
      origin + '/v3',
      origin + 'evil/v2',
      'https://other.example.org/v2',
      'https://user:pass@cdn.example.org/v2',
      root + '?token=no',
      root + '#frag',
      root + '/pages/..',
      root + '/%2e%2e',
      root + '/$1',
    ]) {
      expect(workshopDataUrls(entry, loader(base))).toEqual([]);
    }
    for (const url of [
      script,
      page,
      entry + '?token=no',
      'https://localhost/v2/pages/index.html',
    ]) {
      expect(workshopDataUrls(url, '<script>fetch("x.json")</script>')).toEqual([]);
    }
    expect(
      workshopDataUrls(
        entry,
        '<script>fetch("a.json");(</script>' +
          '<textarea><script>fetch("a.json")</script></textarea>' +
          '<script type=text/plain>fetch("a.json")</script>' +
          '<script src="./x.js">fetch("a.json")</script>',
      ),
    ).toEqual([]);
  });

  it('只接受当前目录下固定的 JSON 请求，限制深度、长度与数量', () => {
    const doc =
      '<script>function rec(name){return rec(name)}rec("z.json");' +
      'fetch("../admin.json");fetch("k.json?q=x");fetch("k.json#x");fetch("k%2f.json");fetch("k.txt");' +
      'fetch("https://other.example.org/v2/pages/off.json");fetch("foo/" + user + ".json");' +
      Array.from({ length: 10 }, (_, i) => 'fetch("catalog/' + i + '.json");').join('') +
      '</script>';
    expect(workshopDataUrls(entry, doc)).toEqual(
      Array.from({ length: 8 }, (_, i) => root + '/pages/catalog/' + i + '.json'),
    );
    expect(workshopDataUrls(entry, doc + ' '.repeat(2 * 1024 * 1024))).toEqual([]);
  });

  it('只下载当前清单原有的数据，不接受伪造、二次追加和非 JSON 的返回值', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"next":"next.json"}'))
      .mockResolvedValueOnce(new Response('{/*注释*/list:[1,],}'))
      .mockResolvedValueOnce(new Response('<p>invalid</p>'));
    vi.stubGlobal('fetch', request);
    const urls = workshopDataUrls(entry, loader(root));
    const another = workshopDataUrls(entry, '<script>fetch("b.json")</script>');
    const signal = controller().signal;
    const existing = urls[0],
      extra = root + '/pages/extra.json';
    await expect(downloadWorkshopDependency(existing, signal)).rejects.toThrow('地址');
    await expect(downloadWorkshopData(existing, [existing], signal)).rejects.toThrow('地址');
    await expect(downloadWorkshopData(existing, another, signal)).rejects.toThrow('地址');
    urls.push(extra);
    await expect(downloadWorkshopData(extra, urls, signal)).rejects.toThrow('地址');
    expect(request).not.toHaveBeenCalled();
    await expect(downloadWorkshopData(existing, urls, signal)).resolves.toBe(
      '{"next":"next.json"}',
    );
    expect(request).toHaveBeenCalledWith(
      existing,
      expect.objectContaining({
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      }),
    );
    await expect(downloadWorkshopData(existing, urls, signal)).resolves.toBe(
      '{/*注释*/list:[1,],}',
    );
    await expect(downloadWorkshopData(existing, urls, signal)).rejects.toThrow(SyntaxError);
    expect(request).toHaveBeenCalledTimes(3);
  });
});

describe('工坊依赖直连下载', () => {
  it('无凭证、无来源直连并保持 UTF-8 内容，不跟随返回内容的依赖', async () => {
    const content = `中文<script src="${script}"></script>`;
    const bytes = new TextEncoder().encode(content);
    const request = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(bytes.slice(0, 1));
              stream.enqueue(bytes.slice(1));
              stream.close();
            },
          }),
        ),
    );
    vi.stubGlobal('fetch', request);
    await expect(downloadWorkshopDependency(page, controller().signal)).resolves.toBe(content);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      page,
      expect.objectContaining({
        method: 'GET',
        mode: 'cors',
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      }),
    );
  });

  it('拒绝重定向、错误响应和在响应头或流中发现的超限内容', async () => {
    const cancel = vi.fn();
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        Object.defineProperty(new Response('redirect'), 'redirected', { value: true }),
      )
      .mockResolvedValueOnce(new Response('missing', { status: 404 }))
      .mockResolvedValueOnce(new Response('x', { headers: { 'content-length': '3000000' } }))
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(new Uint8Array(2 * 1024 * 1024));
              stream.enqueue(new Uint8Array([1]));
            },
            cancel,
          }),
        ),
      );
    vi.stubGlobal('fetch', request);
    for (const message of ['失败', '失败', '大小', '大小']) {
      await expect(downloadWorkshopDependency(script, controller().signal)).rejects.toThrow(
        message,
      );
    }
    expect(cancel).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('取消后不发请求，读到一半时取消或超时都不会返回半份内容', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const request = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(new Uint8Array([1]));
            },
            cancel,
          }),
        ),
    );
    vi.stubGlobal('fetch', request);
    const before = controller();
    before.abort();
    await expect(downloadWorkshopDependency(script, before.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(request).not.toHaveBeenCalled();
    for (const timeout of [false, true]) {
      const active = controller();
      const aborted = expect(
        downloadWorkshopDependency(script, active.signal),
      ).rejects.toMatchObject({ name: timeout ? 'TimeoutError' : 'AbortError' });
      await vi.advanceTimersByTimeAsync(1);
      if (timeout) await vi.advanceTimersByTimeAsync(15000);
      else active.abort();
      await aborted;
    }
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
