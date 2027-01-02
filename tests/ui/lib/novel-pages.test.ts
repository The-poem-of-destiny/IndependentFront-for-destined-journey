import { describe, expect, it } from 'vitest';
import { getBuiltinRules } from '@engine/story/beautifier';
import type { BeautifierRule } from '@engine/types/types';
import { floorStory } from '@ui/lib/turn-chat';
import { narrativeParts } from '@ui/lib/narrative-parts';
import { novelLines, novelPages, type NovelSource } from '@ui/lib/novel-pages';
import {
  createStagePlayback,
  deriveStagePlayback,
  stepStagePlayback,
} from '@ui/lib/stage-playback';

function source(text: string): NovelSource {
  const { content, backgrounds } = floorStory(text);
  return {
    id: 'second',
    saveId: 'save',
    content,
    backgrounds,
    depth: 0,
    view: null,
    draft: false,
    streaming: false,
    handoff: false,
  };
}
const custom: BeautifierRule = {
  id: 'twist',
  name: '自定义',
  scope: 'maintext',
  enabled: true,
  isBuiltin: false,
  order: 1,
  pattern: '<voice mood="(.*?)" name="(.*?)">([^]*?)</voice>',
  flags: 'g',
  replacement: '<article>$2 / $1 / $3</article>',
  maxDepth: 0,
};

describe('视觉小说只分页已渲染、已揭晓的内容', () => {
  it('工坊外壳不挤占换景位置，注释插槽独立成页，交互捕获仍按数据转义', () => {
    const body = {
      ...custom,
      id: 'workshop-rule:book:body',
      pattern: '<gametxt>([^]*)</gametxt>',
      replacement: '<b>$1</b>',
    };
    const hook = {
      ...custom,
      id: 'workshop-rule:book:hook',
      pattern: '<!--PANEL-->',
      replacement: '<i>入口</i>',
    };
    const data = source('甲 &amp; 乙\n<bg location="林间"/>\n<!--PANEL-->丙');
    data.workshop = {
      envelope: { open: '<gametxt>', close: '</gametxt>', ruleIds: [body.id] },
      cards: { interactive: { value: new Set([body.id]) } } as NonNullable<
        NovelSource['workshop']
      >['cards'],
    };
    const lines = novelLines(data, [body, hook], () => false);
    expect(lines.map((l) => l.rich)).toMatchObject([
      { segments: [{ ruleId: body.id, replacement: expect.stringContaining('&amp;') }] },
      { segments: [{ ruleId: hook.id }] },
      { segments: [{ ruleId: body.id }] },
    ]);
    expect(lines[1].background?.location).toBe('林间');
    expect(novelPages(lines, 1, 1)).toHaveLength(3);
  });
  it('授权的独立页只在已接纳且揭晓完毕的正文末尾出现一次', () => {
    const text = '第一节<beat/>第二节';
    const data = source(text);
    const page = {
      kind: 'match' as const,
      ruleId: 'workshop-rule:book:page',
      origin: 'rule' as const,
      ruleName: '状态页',
      source: '<status/>',
      occurrence: 0,
      captures: [],
      replacement: '<b>页面</b>',
    };
    data.workshop = { pages: [page] };
    const view = deriveStagePlayback(createStagePlayback({ ...floorStory(text), closed: true }));
    const rich = (source: NovelSource) =>
      novelLines(source, [], () => false).flatMap((l) => l.rich ?? []);
    expect(rich({ ...data, draft: true })).toEqual([]);
    expect(rich({ ...data, streaming: true })).toEqual([]);
    expect(rich({ ...data, view })).toEqual([]);
    expect(rich(data)).toEqual([{ kind: 'prose', segments: [page] }]);
  });

  it('同一节的标题隐藏、上下文断言和非全局规则不会随背景重复匹配', () => {
    const data = source(
      '<bg location="公会大厅"/>\n\n  章节开头\n大厅。\n\n<bg location="旧水闸"/>\n旧水闸。\n河边有人。',
    );
    const heading = { ...custom, pattern: '^[^\\n]+\\n', replacement: '' };
    const lines = novelLines(data, [heading], () => false);
    expect(lines.map((l) => [l.background?.location, l.text])).toEqual([
      ['公会大厅', '大厅。'],
      ['旧水闸', '旧水闸。\n河边有人。'],
    ]);
    const asserted = novelLines(
      data,
      [{ ...custom, pattern: '(?<=大厅。\\n\\n)旧水闸。', replacement: '<b>$&</b>' }],
      () => false,
    );
    expect(asserted[1]).toMatchObject({
      background: { location: '旧水闸' },
      rich: { kind: 'prose', segments: [{ source: '旧水闸。' }] },
    });
    const single = novelLines(
      data,
      [{ ...custom, pattern: '。', flags: '', replacement: '<b>$&</b>' }],
      () => false,
    );
    expect(single.filter((l) => l.rich)).toHaveLength(1);
    const inserted = novelLines(
      data,
      [{ ...custom, pattern: '(?=旧水闸。)', replacement: '<b>目的地</b>' }],
      () => false,
    );
    expect(inserted.filter((l) => l.background?.location === '旧水闸')).toHaveLength(1);
    expect(inserted[1]).toMatchObject({
      background: { location: '旧水闸' },
      rich: { kind: 'prose' },
    });
  });
  it('相邻标签合并成一张卡时忽略内部换景，后面正常换景', () => {
    const data = source(
      '<bg location="公会"/>\n<row>甲</row>\n<bg location="客栈"/>\n<row>乙</row>\n下一行。\n<bg location="河堤"/>\n到岸了。',
    );
    const lines = novelLines(
      data,
      [
        {
          ...custom,
          pattern: '<row>(.*?)</row>\\s*<row>(.*?)</row>',
          replacement: '<b>$1 / $2</b>',
        },
      ],
      () => false,
    );
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({
      background: { location: '公会' },
      rich: { kind: 'prose', segments: [{ replacement: '<b>甲 / 乙</b>' }] },
    });
    expect(lines[1].background).toBeUndefined();
    expect(lines[2]).toMatchObject({ background: { location: '河堤' }, text: '到岸了。' });
  });
  it.each([true, false])('单换行、重复文本和实体按位置分屏，流式 %s', (streaming) => {
    const data = source(
      '<bg location="客栈"/>\n\n  𠮷 &amp; 名。\n<bg location="公会"/>\n  𠮷 &amp; 名。\n<bg location="水闸"/>\n[来客]("你好。")',
    );
    const lines = novelLines({ ...data, streaming }, getBuiltinRules(), () => false);
    expect(lines.map((l) => [l.background?.location, l.speaker, l.text])).toEqual([
      ['客栈', '', '𠮷 & 名。'],
      ['公会', '', '𠮷 & 名。'],
      ['水闸', '来客', '你好。'],
    ]);
  });
  it('配图、卡片和未揭晓段落均沿用原有边界', () => {
    const text =
      '序章。\n<bg location="公会"/>\n<scene_image title="甲">图意</scene_image>\n<bg location="柜台"/>\n<task_info>任务</task_info>\n<bg location="资料室"/>\n查阅。<beat/>\n<bg location="客栈"/>\n未读。';
    const view = deriveStagePlayback(createStagePlayback({ ...floorStory(text), closed: true }));
    const lines = novelLines({ ...source(text), view }, [], () => true);
    expect(lines.map((l) => [l.background?.location, l.rich?.kind, l.text])).toEqual([
      [undefined, undefined, '序章。'],
      ['公会', 'image', ''],
      ['柜台', 'card', ''],
      ['资料室', undefined, '查阅。'],
    ]);
  });
  it('规则保留的实体、整张卡、空替换和隐藏图片不改变后文的换景位置', () => {
    const sourceText =
      '相同 &amp; 旁白。\n<bg location="公会"/>\n<voice mood="静" name="甲">甲。</voice>\n相同 &amp; 旁白。\n<bg location="码头"/>\n隐藏标题\n<scene_image title="码头">图意</scene_image>\n岸边。';
    const rules = [custom, { ...custom, id: 'remove', pattern: '隐藏标题', replacement: '' }];
    const lines = novelLines(source(sourceText), rules, () => false);
    expect(lines.map((l) => [l.background?.location, l.speaker, l.text])).toEqual([
      [undefined, '', '相同 & 旁白。'],
      ['公会', '甲', ''],
      [undefined, '', '相同 & 旁白。'],
      ['码头', '', '岸边。'],
    ]);
  });
  it('角色不占对白页，初见跟随后一句旁白并更新立绘', () => {
    const data = source('[旅人]("你好。")\n\n<char_info>姓名：店主</char_info>\n\n雨停了。');
    const lines = novelLines(data, getBuiltinRules(), () => false);
    expect(lines[1].entrances?.[0].name).toBe('店主');
    expect(lines[1].text).toBe('雨停了。');
    expect(lines.map((line) => line.portrait)).toEqual(['旅人', '店主']);
  });

  it('自定义捕获组显式署名、原生对白、旁白和关闭美化分别处理', () => {
    const data = source(
      '[来客]{微笑}("早。")\n\n旁白甲。\n\n<voice mood="低声" name="行人">上\n\n下</voice>\n\n旁白乙。',
    );
    const rules = [custom, ...getBuiltinRules()];
    const lines = novelLines(data, rules, () => false);
    expect(lines.map((l) => [l.speaker, l.portrait, l.text])).toEqual([
      ['来客', '来客', '早。'],
      ['', '来客', '旁白甲。'],
      ['行人', '行人', ''],
      ['', '行人', '旁白乙。'],
    ]);
    const parts = narrativeParts({
      text: data.content,
      depth: data.depth,
      streaming: false,
      floor: true,
      rules,
    });
    const match = parts
      .flatMap((p) => (p.kind === 'prose' ? p.segments : []))
      .find((s) => s.kind === 'match' && s.ruleId === 'twist');
    expect(match).toMatchObject({ replacement: '<article>行人 / 低声 / 上\n\n下</article>' });
    expect(lines[2].rich).toEqual({ kind: 'prose', segments: [match] });
    const deep = novelLines({ ...data, depth: 1 }, rules, () => false);
    expect(deep.some((l) => l.rich)).toBe(false);
    const plain = novelLines(data, undefined, () => false);
    expect(plain[0]).toMatchObject({ speaker: '来客', mood: '微笑', text: '早。' });
    expect(plain.some((l) => l.rich)).toBe(false);
  });
  it('只认独立的姓名属性，不把道具或节点的 data-name 当作角色', () => {
    const lines = novelLines(
      source('<voice data-name="按钮">走</voice>\n\n<voice name="旅人">好。</voice>'),
      [{ ...custom, pattern: '<voice [^>]+>(.*?)</voice>', replacement: '<span>$1</span>' }],
      () => false,
    );
    expect(lines.map((line) => line.speaker)).toEqual(['', '旅人']);
  });
  it('任意规则不猜名字，空替换不产生空白页，转义文本不再解码一次', () => {
    const rules = [
      { ...custom, pattern: '谜面(.*?)。', replacement: '<b>$1</b>' },
      { ...custom, id: 'drop', pattern: '答案。', replacement: '' },
    ];
    const lines = novelLines(
      source('谜面匿名。\n\n答案。\n\n&lt;b&gt;正文&lt;/b&gt;'),
      rules,
      () => false,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ speaker: '', portrait: '', rich: { kind: 'prose' } });
    expect(lines[1].text).toBe('<b>正文</b>');
  });
  it('跟随推进边界，在整楼延续配图编号，跳过没有记录且未开启配图的标记', () => {
    const text =
      '山路。<scene_image title="路">山路图意</scene_image><beat/>码头。<scene_image title="岸">码头图意</scene_image><beat/>未读。';
    const data = source(text);
    const state = createStagePlayback({ ...floorStory(text), closed: true });
    const view = deriveStagePlayback(stepStagePlayback(state, { type: 'advance' }));
    const shown = novelLines({ ...data, view }, [], (n) => n === 1);
    expect(shown.map((l) => l.text)).toEqual(['山路。', '码头。', '']);
    expect(shown[2].rich).toMatchObject({ kind: 'image', occurrence: 1 });
    const partial = novelLines(
      { ...data, view: { ...view, visibleEnd: view.sections[1].start + 2 } },
      [],
      () => false,
    );
    expect(partial.map((l) => l.text)).toEqual(['山路。', '码头']);
  });
  it('跨页按句读断行，不拆分码点、正则、原生卡或行动面板', () => {
    const long = '第一句很长。第二句很长。𠮷'.repeat(12);
    const data = source(
      long +
        '\n\n<task_info>任务</task_info>\n\n<action_info>| 掷骰 | 12 |\n| 结果 | 成功 |</action_info>\n\n<voice mood="轻" name="一">好多字</voice>',
    );
    const lines = novelLines(data, [custom], () => false);
    const pages = novelPages(lines, 10, 1);
    expect(pages[0].text).toBe('第一句很长。');
    expect(pages.map((p) => p.text).join('')).toBe(long);
    expect(pages.filter((p) => p.rich).map((p) => p.rich?.kind)).toEqual([
      'card',
      'panel',
      'prose',
    ]);
    expect(pages.every((p) => !/[\ud800-\udbff]$|^[\udc00-\udfff]/.test(p.text))).toBe(true);
  });
});
