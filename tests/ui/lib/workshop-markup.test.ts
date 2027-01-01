import { describe, expect, it } from 'vitest';
import { workshopMarkup } from '@ui/lib/workshop-markup';

describe('工坊替换模板的 HTML 边界', () => {
  it('在完整围栏文档中保留原始切片，按浏览器规则解析属性', () => {
    const attrs = ' TYPE="mod&#117;le" data-cmp="a>b" SRC=./a&#46;js';
    const body = '\r\nconst data = "原样 &amp; $1";\r\n';
    const script = '<ScRiPt' + attrs + '>' + body + '</SCRIPT >';
    const hook = '<!--PANEL-->';
    const html = [
      '  ```HTML',
      '<!doctype html><html><head onload="header()">',
      script,
      '</head><body onload="  start() &amp;&amp; go()  ">',
      '文字𠮷' + hook + '<button ONCLICK="pick(&quot;1&quot;)" onclick="second()">选择</button>',
      '<script src=""></script></body></html>',
      '```  ',
    ].join('\r\n');
    const { scripts, handlers, comments } = workshopMarkup(html);
    const start = html.indexOf(script);
    expect(scripts).toHaveLength(2);
    expect(scripts[0]).toEqual({
      start,
      end: start + script.length,
      attrs,
      body,
      type: 'module',
      src: './a.js',
    });
    expect(scripts[1]).toMatchObject({ src: '', type: undefined, attrs: ' src=""', body: '' });
    expect(handlers).toEqual(['header()', '  start() && go()  ', 'pick("1")']);
    const index = html.indexOf(hook);
    expect(comments).toEqual([{ start: index, end: index + hook.length, text: hook }]);
  });

  it('注释、属性、文本、惰性模板与原始文本元素中的相似内容均不参与授权', () => {
    const fake = '<script>bad()</script><a onclick="bad()">文字</a>';
    const comment = '<!--' + fake + '-->';
    const html = [
      comment,
      '<p> onclick="bad()" &lt;script&gt;bad()&lt;/script&gt;</p>',
      "<div data-example='" + fake + "'></div>",
      ...['style', 'title', 'textarea', 'template', 'noscript'].map(
        (tag) => '<' + tag + '>' + fake + '<!--HIDDEN--></' + tag + '>',
      ),
      '<script>const html = \'<!--EXAMPLE--><b onclick="bad()">\';</script>',
      '<input onchange=ok()>',
      '<script>missingClose()',
    ].join('');
    const { scripts, handlers, comments } = workshopMarkup(html);
    expect(scripts.map((script) => script.body)).toEqual([
      'const html = \'<!--EXAMPLE--><b onclick="bad()">\';',
    ]);
    expect(handlers).toEqual(['ok()']);
    expect(comments).toEqual([{ start: 0, end: comment.length, text: comment }]);
  });

  it('脚本及注释偏移均对应原文，兼容不同脚本类型、换行及无围栏片段', () => {
    const snippets = [
      '<script type="text/plain">$1</script>',
      '<script\nnonce="x">console.log(1)</script\n>',
      '<script>ok()</script>',
    ];
    const html = '𠮷\r\n' + snippets.join('<!--分隔-->');
    const { scripts, comments } = workshopMarkup(html);
    expect(scripts.map(({ start, end }) => html.slice(start, end))).toEqual(snippets);
    expect(comments.map(({ start, end }) => html.slice(start, end))).toEqual([
      '<!--分隔-->',
      '<!--分隔-->',
    ]);
    expect(scripts[2]).toMatchObject({ attrs: '', type: undefined, src: undefined });
  });

  it('大型文档和深层嵌套不用递归遍历', () => {
    const body = '/*' + '字'.repeat(150_000) + '*/';
    const html = '<div>'.repeat(6000) + '<script>' + body + '</script>' + '</div>'.repeat(6000);
    expect(workshopMarkup(html).scripts[0].body).toBe(body);
  });
});
