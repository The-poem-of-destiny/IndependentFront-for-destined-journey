import { webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import {
  loadWorkshopResources,
  resourceForRule,
  workshopScriptHash,
} from '@ui/lib/workshop-resources';

afterEach(() => vi.unstubAllGlobals());

it('在下载指纹校验后只编译声明替换的页面副本，共用原文件的其他规则不变', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const url = 'https://cdn.example.org/release/status/index.html';
  const text = '<p>内容</p><script>window.loadValue="old"</script>';
  const template =
    '<script>$.ajaxPrefilter(o=>{if(o.url==="' +
    url +
    '")o.dataFilter=t=>t.replace("old","new")})</script>';
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(text)),
  );
  const { files, fingerprints } = await loadWorkshopResources([url], new AbortController().signal);
  const file = files.get(url)!;
  expect(fingerprints).toEqual([await workshopScriptHash(text)]);
  const changed = resourceForRule(file, template);
  expect(changed.plan.scripts[0]).toContain('"new"');
  expect(changed.resources[0].source).toContain('"new"');
  expect(resourceForRule(file, template.replace('status', 'other'))).toBe(file);
  expect(file.plan.scripts[0]).toContain('"old"');
  expect(file.resources[0].source).toContain('"old"');
});

it('多个入口可各自加载静态数据，单页最多八个，同一作品最多十六个', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const pages = ['first', 'second', 'third'].map(
    (name) => 'https://cdn.example.org/release/' + name + '/index.html',
  );
  const html =
    '<script>' +
    Array.from({ length: 9 }, (_, i) => 'fetch("' + i + '.json");').join('') +
    '</script>';
  const fetch = vi.fn(async (url: string) => new Response(pages.includes(url) ? html : '{}'));
  vi.stubGlobal('fetch', fetch);
  const { files } = await loadWorkshopResources(pages, new AbortController().signal);
  expect(
    pages.map((page) => files.get(page)?.resources.filter((file) => file.kind === 'data').length),
  ).toEqual([8, 8, 0]);
  expect(fetch).toHaveBeenCalledTimes(19);
});
