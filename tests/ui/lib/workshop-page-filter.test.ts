import { afterEach, describe, expect, it, vi } from 'vitest';
import { workshopPageFilter } from '@ui/lib/workshop-page-filter';

const page = 'https://cdn.example.org/sample/index.html';
function loader(expr: string) {
  return (
    '<script>(function(){const entry="' +
    page +
    '";' +
    '$.ajaxPrefilter(function(opts){if(opts.url===entry)opts.dataFilter=function(src){return ' +
    expr +
    "}}); $('body').load(entry);})();</script>"
  );
}
const example = loader("src.replace('alpha','beta')");
afterEach(() => vi.unstubAllGlobals());

describe('工坊入口的静态 dataFilter', () => {
  it('按链顺序修改入口副本，不执行模板的其他操作', () => {
    const run = vi.fn();
    vi.stubGlobal('run', run);
    const script = loader(
      String.raw`src.replace(/read\s*\(\s*['"]id['"]\s*\)/,"input()").replace(/input\(\)/g,"output()")`,
    ).replace('const entry', 'run();const entry');
    const html = `<script>read( 'id' );input();read("id")</script>`;
    expect(workshopPageFilter(script, page, html)).toBe(
      `<script>output();output();read("id")</script>`,
    );
    expect(run).not.toHaveBeenCalled();
    expect(workshopPageFilter(script, page + '.html', html)).toBe(html);
  });

  it('识别固定 URL、箭头函数和带花括号的条件', () => {
    const script = `<script>jQuery.ajaxPrefilter(x => {
      if (x.url === '${page}') { x.dataFilter = s => s.replace(/hello/gi, 'hi') }
    })</script>`;
    expect(workshopPageFilter(script, page, 'Hello hello!')).toBe('hi hi!');
  });

  it.each([
    example.replace('const entry', 'let entry'),
    example.replace('const entry', 'const $ = other; const entry'),
    example.replace('opts.url', 'other.url'),
    example.replace('opts.dataFilter', 'other.dataFilter'),
    example.replace('===entry', '===getUrl()'),
    example.replace('$.ajaxPrefilter', 'if(enabled) $.ajaxPrefilter'),
    example.replace('})();', '});'),
    example.replace('return src', 'return other'),
    example.replace('return src', 'run();return src'),
    example.replace('<script>', '<script type="application/json">'),
    example.replace('<script>', '<script src="other.js">'),
    example + example,
    '<!--' + example + '-->',
    example.replace('const entry', 'const ='),
  ])('无法静态确认登记、目标或数据来源时保留入口 #%#', (script) => {
    expect(workshopPageFilter(script, page, 'alpha')).toBe('alpha');
  });

  it.each([
    'replace(/beta/, getValue())',
    "replace(/beta/, () => 'x')",
    "replace(dynamic,'x')",
    "replace(/beta/, '$1')",
    "replace(/beta/, '{{user}}')",
    "replace(/beta/, '$&')",
    'replace(/beta/, "$\'")',
    "replace(/(b+)+$/, 'x')",
    "replace(/b.*a/, 'x')",
    String.raw`replace(/\s*b/, 'x')`,
    String.raw`replace(/b\s*\s*e/, 'x')`,
    String.raw`replace(/b\s*[ \t]\s*a/, 'x')`,
    "replace(/b|e/, 'x')",
    "replace(/b*/, 'x')",
    "replace(/b{1,10000}/, 'x')",
  ])('有动态值或未支持的模式则整条链回退 #%#', (tail) => {
    const script = loader("src.replace('alpha','beta')." + tail);
    expect(workshopPageFilter(script, page, 'alpha')).toBe('alpha');
  });

  it('限制替换次数和总输出，超限时不返回部分结果', () => {
    const many = 'x'.repeat(1025);
    expect(workshopPageFilter(loader("src.replace(/x/g, 'y')"), page, many)).toBe(many);
    const growing = loader("src.replace(/x/g, '" + 'y'.repeat(4096) + "')");
    expect(workshopPageFilter(growing, page, 'x'.repeat(600))).toBe('x'.repeat(600));
    expect(workshopPageFilter(loader('src' + ".replace('x','y')".repeat(9)), page, 'x')).toBe('x');
  });
});
