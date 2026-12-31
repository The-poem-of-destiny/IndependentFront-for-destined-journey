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
  return {
    id: 'second',
    saveId: 'save',
    content: floorStory(text).content,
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
