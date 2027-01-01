import { describe, expect, it } from 'vitest';
import { compileBeautifierSegments, serializeBeautifierSegments } from '@engine/story/beautifier';
import type { BeautifierRule } from '@engine/types/types';
import { workshopBookId, workshopRuleId } from '@engine/workshop/workshop-types';
import { replaceWorkshopText } from '@engine/workshop/workshop-replacement';

function rule(
  order: number,
  pattern: string,
  replacement: string,
  owner = 'draft',
): BeautifierRule {
  return {
    id: workshopRuleId(owner, String(order)),
    name: '模板' + order,
    enabled: true,
    order,
    pattern,
    flags: 'g',
    replacement,
    scope: 'maintext',
    isBuiltin: false,
    autoEnable: { worldBookIds: [workshopBookId(owner)] },
  };
}
const line = rule(1, '(?:(>)|^|\\n)(\\w+):([^<\\n]+)', '$1<b data-author="$2">$3</b>');
const wrap = rule(2, '<article\\b[^>]*>([\\s\\S]*?)</article>', '<div class="entry">$1</div>');
const input = '<article a="a:1">a:你好\nb:收到</article>';
const expected = '<div class="entry"><b data-author="a">你好</b><b data-author="b">收到</b></div>';
const compile = (text: string, rules: BeautifierRule[], interactive: string[] = []) =>
  compileBeautifierSegments(text, 'maintext', rules, {
    protectTags: true,
    escapeCaptures: new Set(interactive),
    workshopUser: () => '阿&乙',
  });
const render = (text: string, rules: BeautifierRule[]) =>
  serializeBeautifierSegments(compile(text, rules));

describe('同作品静态正文嵌套', () => {
  it('首行交还标签末尾，连同换行后的匹配插入完整外框，保留原文与发生次序', () => {
    const segments = compile('前' + input + '中' + input + '后', [wrap, line]);
    expect(serializeBeautifierSegments(segments)).toBe('前' + expected + '中' + expected + '后');
    expect(segments.filter((s) => s.kind === 'match')).toMatchObject([
      { ruleId: wrap.id, source: input, captures: ['a:你好\nb:收到'], occurrence: 0 },
      { ruleId: wrap.id, source: input, occurrence: 1 },
    ]);
  });
  it('具名正文、多级包裹与独立卡并存，不重扫生成的内容和捕获里的美元符号', () => {
    const named = rule(
      2,
      '<article[^>]*>(?<text>[\\s\\S]*?)</article>',
      '<section>$<text></section>',
    );
    const outer = rule(3, '<board>([\\s\\S]+?)</board>', '<main>$1</main>');
    const single = rule(0, '<card/>', '<p>左</p>', 'other');
    const bad = rule(4, '<b[^>]*>.*?</b>', '<s>重扫</s>');
    expect(
      render('<card/><board><article>a:$1 {{user}}</article></board>尾', [
        single,
        line,
        named,
        outer,
        bad,
      ]),
    ).toBe('<p>左</p><main><section><b data-author="a">$1 {{user}}</b></section></main>尾');
  });
  it('未被外框选中的片段保持原位，启用范围按实际深度计算', () => {
    const word = rule(1, '\\[(.*?)\\]', '<em>$1</em>');
    const text = '[前]<article>[内]外</article>[后]';
    expect(render(text, [word, wrap])).toBe(
      '<em>前</em><div class="entry"><em>内</em>外</div><em>后</em>',
    );
    expect(render(text, [word, { ...wrap, minDepth: 1 }])).toBe(
      '<em>前</em>&lt;article&gt;<em>内</em>外&lt;/article&gt;<em>后</em>',
    );
  });
  it('绝不合并其他项目、可执行片段、属性槽或只截取半段的规则', () => {
    const word = rule(1, '\\[a\\]', '<strong>甲</strong>');
    const text = '<article>[a]</article>';
    for (const [inner, outer, auth] of [
      [word, rule(2, wrap.pattern, wrap.replacement, 'second'), []],
      [word, wrap, [word.id]],
      [word, wrap, [wrap.id]],
      [word, { ...wrap, replacement: '<div data-x="$1"></div>' }, []],
      [word, { ...wrap, replacement: '<style>$1</style>' }, []],
      [word, { ...wrap, replacement: '<textarea>$1</textarea>' }, []],
      [word, { ...wrap, replacement: '<div title=">$1<"></div>' }, []],
      [word, { ...wrap, replacement: '<!-- >$1< -->' }, []],
      [word, { ...wrap, replacement: '<script>log("$1")</script>' }, []],
      [word, { ...wrap, replacement: '<p onclick="open()">$1</p>' }, []],
      [word, { ...wrap, pattern: '<article>\\[(a)\\]</article>' }, []],
      [{ ...word, replacement: '<b onclick="go()">甲</b>' }, wrap, []],
    ] as const) {
      const s = compile(text, [inner, outer], [...auth]);
      expect(s.filter((x) => x.kind === 'match').map((x) => x.ruleId)).toEqual([word.id]);
    }
    const native = compile('<article><task_info>甲</task_info></article>', [wrap]);
    expect(native.filter((x) => x.kind === 'match')).toMatchObject([{ origin: 'model' }]);
  });
  it('整段直接替换仍按先后优先，不把相同区间误判为内层', () => {
    const same = rule(3, '(<article>[\\s\\S]+?</article>)', '<section>$1</section>');
    expect(render('<article>原文</article>', [wrap, same])).toBe('<div class="entry">原文</div>');
  });
  it('同一楼中一个不完整的正文槽不会使其他外框失效', () => {
    const first = rule(1, '\\[(.*?)\\]', '<em>$1</em>');
    const second = rule(2, '<outer>([^|]*)\\|([^|]*)</outer>', '<div data-key="$1">$2</div>');
    const text = '<outer>一|[甲]</outer>接<outer>[乙]|二</outer>';
    expect(render(text, [first, second])).toBe(
      '<div data-key="一"><em>甲</em></div>接&lt;outer&gt;<em>乙</em>|二&lt;/outer&gt;',
    );
  });
  it('无全局标志时跳过不可嵌套的竞争位置，只处理后面首个可用外框', () => {
    const claimed = rule(1, '<group>甲</group>', '<b>先</b>');
    const outer = { ...rule(2, '<group>(.*?)</group>', '<p>$1</p>'), flags: '' };
    expect(render('<group>甲</group><group>乙</group><group>丙</group>', [claimed, outer])).toBe(
      '<b>先</b><p>乙</p>&lt;group&gt;丙&lt;/group&gt;',
    );
  });
  it('原文阶段移除占位符后，显示阶段无法追加面板', () => {
    const remove = { ...rule(3, '<pane/>', ''), workshopStage: 'source' as const };
    const append = rule(1, '<pane/>', '$0<b>后</b>');
    expect(compile('前<pane/>后', [append, remove])).toEqual([{ kind: 'text', text: '前后' }]);
  });
  it('前置和追加面板识别整段宏，保留转义及数字组', () => {
    const main = rule(0, '<pane/>', '<p>正文</p>');
    for (const marker of ['$0', '$&', '{{Match}}']) {
      expect(
        render('<pane/>', [
          main,
          rule(1, '<pane/>', marker + '<b>后</b>'),
          rule(2, '<pane/>', '<i>前</i>' + marker),
        ]),
      ).toBe('<i>前</i><p>正文</p><b>后</b>');
    }
    for (const literal of ['$$0', '$$&', '$01'])
      expect(render('<pane/>', [main, rule(1, '<pane/>', literal + '<p>其他</p>')])).toBe(
        '<p>正文</p>',
      );
  });
});

describe('工坊整段匹配、玩家名与纯文本', () => {
  it('前序纯文本的玩家称呼不能经由后续脚本卡片回读', () => {
    const source = { ...rule(1, '访客', '{{user}}'), workshopStage: 'source' as const };
    const capture = rule(2, '(阿&乙)', '<script>show("$1")</script>', 'other');
    expect(compile('您好，访客。', [source, capture], [capture.id])).toEqual([
      { kind: 'text', text: '您好，阿&乙。', containsWorkshopName: true },
    ]);
  });
  it('消息宏不递归，工坊与普通美化各用原本的数字组语义', () => {
    const r = rule(
      1,
      '\\[(?<user>.+?)\\]',
      '<p>$0 {{MaTcH}} $& $01 $<user> $$0 {{User}} <USER></p>',
    );
    const text = '[{{user}}]';
    expect(render(text, [r])).toBe(
      '<p>[{{user}}] [{{user}}] [{{user}}] {{user}} {{user}} $0 阿&amp;乙 阿&amp;乙</p>',
    );
    expect(render(text, [{ ...r, id: 'local' }])).toContain('<p>$0 {{MaTcH}}');
    expect(
      replaceWorkshopText(
        '甲:a',
        /甲:(?<user>.)/,
        '$0 {{match}} $<user> $1 {{user}} <user> $$0',
        '$1&',
      ),
    ).toBe('甲:a 甲:a a a $1& $1& $0');
  });
  it('整段与角色名的 HTML 上下文转义一次，原始捕获不变', () => {
    const r = rule(1, '(.*)', '<i title="{{user}}">$0</i>');
    const s = compileBeautifierSegments('<x>', 'maintext', [{ ...r, flags: '' }], {
      escapeCaptures: new Set([r.id]),
      workshopUser: () => '"$1&',
    });
    expect(s).toMatchObject([
      { replacement: '<i title="&quot;$1&amp;">&lt;x&gt;</i>', captures: ['<x>'] },
    ]);
  });
  it('原文先于双通道，词语连用仍是宿主文本，空替换隐藏且具名组不被当作标签', () => {
    const source = { ...rule(3, '描写', '新词'), workshopStage: 'source' as const };
    const rewrite = {
      ...rule(1, '(?<name>新词)', '<user>$<name>'),
      workshopStage: 'both' as const,
    };
    const remove = { ...rule(2, '删去', ''), workshopStage: 'source' as const };
    expect(compile('前描写删去后', [source, rewrite, remove])).toEqual([
      { kind: 'text', text: '前阿&乙新词后', containsWorkshopName: true },
    ]);
    expect(compile('删去', [remove])).toEqual([]);
  });
});
