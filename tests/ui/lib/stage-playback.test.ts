/**
 * stage-playback.ts — 逐节演出的纯状态机
 *
 * 守的是：首节完整即自动放出；流式中只放完整的节；段落临时切不切开 action_info；
 * 从临时切换到模型断点时已放出的文字不回退；waiting / finished / canAdvance 三态互斥；
 * skipAll 之后后续完整节自动放出。
 */
import { describe, expect, it } from 'vitest';
import type { BeautifierRule } from '@engine/types/types';
import { novelLines } from '@ui/lib/novel-pages';
import { narrativeParts } from '@ui/lib/narrative-parts';
import {
  createStagePlayback,
  deriveStagePlayback,
  paragraphBreaks,
  protectStageCards,
  splitStageSections,
  stepStagePlayback,
  type StagePlaybackInput,
  type StagePlaybackState,
} from '../../../src/ui/lib/stage-playback';

function input(content: string, extra: Partial<StagePlaybackInput> = {}): StagePlaybackInput {
  return { content, breaks: [], enters: [], closed: false, ...extra };
}

function visible(state: StagePlaybackState): string {
  return state.input.content.slice(0, state.cursor);
}

const A = '第一段，雨落在石阶上。';
const B = '第二段，门被推开。';
const C = '第三段，她抬起头。';

describe('splitStageSections', () => {
  it('无断点时按段落临时切，最后一节流式中不完整', () => {
    const sections = splitStageSections(input(`${A}\n\n${B}\n\n${C}`));
    expect(sections.map((s) => s.text)).toEqual([A, B, C]);
    expect(sections.map((s) => s.complete)).toEqual([true, true, false]);
  });

  it('closed 后最后一节也完整', () => {
    const sections = splitStageSections(input(`${A}\n\n${B}`, { closed: true }));
    expect(sections.every((s) => s.complete)).toBe(true);
  });

  it('分隔符后还没有正文时不算下一段开始', () => {
    expect(paragraphBreaks(`${A}\n\n`)).toEqual([]);
    expect(splitStageSections(input(`${A}\n\n`)).map((s) => s.complete)).toEqual([false]);
  });

  it('不切开 action_info 块（含未闭合的）', () => {
    const closedBlock = `${A}\n\n<action_info>\n|行动者|甲|\n\n|行动|斩|\n</action_info>\n\n${B}`;
    expect(splitStageSections(input(closedBlock)).map((s) => s.text)).toEqual([
      A,
      '<action_info>\n|行动者|甲|\n\n|行动|斩|\n</action_info>',
      B,
    ]);
    const openBlock = `${A}\n\n<item_info>\n|名|剑|\n\n|品|稀有|`;
    expect(splitStageSections(input(openBlock))).toHaveLength(2);
  });

  it('有断点时按断点切，越界与重复的断点被丢弃', () => {
    const content = `${A}\n\n${B}\n\n${C}`;
    const at = content.indexOf(C);
    const sections = splitStageSections(input(content, { breaks: [at, at, 0, 9999] }));
    expect(sections.map((s) => s.text)).toEqual([`${A}\n\n${B}`, C]);
  });

  it('跨段美化按原始字符定位，保留卡外断点和超出深度限制的分节', () => {
    const left = '<row>第一行</row>';
    const right = '<row>第二行</row>';
    const pair = left + '\n\n' + right;
    const content = [A, pair, B, pair, C].join('\n\n');
    const stage = input(content, { breaks: paragraphBreaks(content), closed: true });
    const rule = {
      id: 'pair',
      name: '并排',
      isBuiltin: false,
      scope: 'maintext' as const,
      enabled: true,
      order: 1,
      pattern: '<row>(.*?)</row>\\s*<row>(.*?)</row>',
      flags: 'g',
      replacement: '<b>$1 / $2</b>',
      maxDepth: 0,
    };
    const grouped = protectStageCards(stage, [rule], 0);
    expect(splitStageSections(grouped).map((s) => s.text)).toEqual([A, pair, B, pair, C]);
    expect(protectStageCards(stage, [rule], 1)).toBe(stage);
  });

  it('同一标记的主页和挂件只占一份原文，分节和换景落在整组卡片之后', () => {
    const marker = '<StatusPlaceHolderImpl/>';
    const host: BeautifierRule = {
      id: 'workshop-rule:主页',
      name: '主页',
      isBuiltin: false,
      scope: 'maintext',
      enabled: true,
      order: 0,
      flags: 'g',
      pattern: marker,
      replacement: '<b>主页</b>',
    };
    const editor: BeautifierRule = {
      ...host,
      id: 'workshop-rule:编辑',
      flags: '',
      workshopSlot: 'append',
    };
    const pair = { ...host, id: '跨段卡', pattern: '甲\\s+乙', replacement: '<b>整卡</b>' };
    const rules = [host, editor, pair];
    const short = input(marker + '前\n\n后', { closed: true });
    expect(splitStageSections(protectStageCards(short, rules, 0)).map((s) => s.text)).toEqual([
      marker + '前',
      '后',
    ]);
    const prefix = '前'.repeat(30);
    const content = marker + prefix + '甲\n\n乙';
    const stage = protectStageCards(input(content, { closed: true }), rules, 0);
    expect(stage.whole).toBe(true);
    const backgrounds = [marker.length, content.indexOf('甲')].map((at) => ({ at, tags: [] }));
    const lines = novelLines(
      {
        id: '楼',
        saveId: '档',
        content,
        backgrounds,
        depth: 0,
        draft: false,
        streaming: false,
        handoff: false,
        view: deriveStagePlayback(createStagePlayback(stage)),
      },
      rules,
      () => false,
    );
    expect(lines.map((l) => l.background)).toEqual([undefined, undefined, ...backgrounds]);
    expect(lines[2].text).toBe(prefix);
    expect(lines[3].rich).toMatchObject({ segments: [{ ruleId: pair.id, source: '甲\n\n乙' }] });
  });

  const rewrite: BeautifierRule = {
    id: 'workshop-rule:改写',
    name: '改写',
    isBuiltin: false,
    scope: 'maintext',
    enabled: true,
    order: 0,
    flags: 'g',
    pattern: '原文',
    replacement: '很长很长的文字',
    workshopStage: 'source',
  };
  const across = {
    ...rewrite,
    id: '跨段卡',
    order: 2,
    pattern: '甲\\s+乙',
    replacement: '<b>卡</b>',
  };

  it.each(['很长 很长的文字', '短', '', '欢迎{{user}}'])(
    '改写为 %j 后按原文保留卡外分节，并将插画后的换景留给下一段',
    (replacement) => {
      const rules = [{ ...rewrite, replacement }, across];
      const content = '原文甲\n\n乙\n\n下一节';
      const breaks = [content.indexOf('乙'), content.indexOf('下一节')];
      const stage = protectStageCards(input(content, { closed: true, breaks }), rules, 0);
      expect(stage.breaks).toEqual([breaks[1]]);
      const text = '原文<scene_image>远景</scene_image>新景';
      const at = text.indexOf('新景');
      const parts = narrativeParts({
        text,
        floor: true,
        streaming: false,
        depth: 0,
        rules,
        breaks: [at],
      });
      expect(parts.filter((p) => p.breakAt !== undefined)).toEqual([
        { kind: 'prose', breakAt: at, segments: [{ kind: 'text', text: '新景' }] },
      ]);
    },
  );

  it('行动面板整体只占一个换景位置，内部改写不影响下一段', () => {
    const text = '<action_info>原文</action_info>新景一二三四五六七八九十甲乙丙丁戊己庚辛壬癸';
    const cues = ['新景', '乙', '丙'].map((s) => text.indexOf(s));
    const rules = [rewrite, { ...across, pattern: '<action_info>(.*?)</action_info>' }];
    const parts = narrativeParts({
      text,
      floor: true,
      streaming: false,
      depth: 0,
      rules,
      breaks: cues,
    });
    expect(parts.filter((p) => p.breakAt !== undefined)).toMatchObject([
      { breakAt: cues[0], segments: [{ kind: 'text', text: '新景一二三四五六七八九十甲' }] },
      { breakAt: cues[1], segments: [{ kind: 'text', text: '乙' }] },
      { breakAt: cues[2], segments: [{ kind: 'text', text: '丙丁戊己庚辛壬癸' }] },
    ]);
  });

  it('多段整体改写不从中间切开，替换后的合法段落断点仍返回原文位置', () => {
    const content = '原文\n\n被合并\n\n保留';
    const result = protectStageCards(
      input(content, { closed: true }),
      [{ ...rewrite, pattern: '原文\\s+被合并', replacement: '短' }],
      0,
    );
    expect(result.breaks).toEqual([content.indexOf('保留')]);
    expect(result.content).toBe(content);
  });

  it('同一轮多次改写再经双勾规则替换，后续整卡与未改写正文仍按原位置换景', () => {
    const rules = [
      rewrite,
      {
        ...rewrite,
        id: 'workshop-rule:二次',
        workshopStage: 'both' as const,
        order: 1,
        pattern: rewrite.replacement,
        replacement: '新',
      },
      across,
    ];
    const content = '原文原文甲\n\n乙原文结尾';
    const stage = protectStageCards(input(content, { closed: true }), rules, 0);
    expect(stage.whole).toBe(true);
    const cues = ['甲', '结尾'].map((s) => content.indexOf(s));
    const parts = narrativeParts({
      text: content,
      floor: true,
      streaming: false,
      depth: 0,
      rules,
      breaks: cues,
    });
    expect(parts.filter((p) => p.breakAt !== undefined)).toMatchObject([
      { breakAt: cues[0], segments: [{ kind: 'match', ruleId: across.id, source: '甲\n\n乙' }] },
      { breakAt: cues[1], segments: [{ kind: 'text', text: '结尾' }] },
    ]);
  });

  it('空正文没有节', () => {
    expect(splitStageSections(input('  \n'))).toEqual([]);
  });
});

describe('状态机', () => {
  it('首节不完整时不放出，完整后自动放出', () => {
    let state = createStagePlayback(input(A));
    expect(state.cursor).toBe(0);
    expect(deriveStagePlayback(state)).toMatchObject({ revealedCount: 0, waiting: true });

    state = stepStagePlayback(state, { type: 'sync', input: input(`${A}\n\n${B}`) });
    expect(visible(state)).toBe(`${A}\n\n`);
    expect(deriveStagePlayback(state)).toMatchObject({
      revealedCount: 1,
      waiting: true,
      canAdvance: false,
      finished: false,
    });
  });

  it('推进只放出完整的下一节，追上后等待，closed 后放完即结束', () => {
    const content = `${A}\n\n${B}\n\n${C}`;
    let state = createStagePlayback(input(content));
    expect(deriveStagePlayback(state)).toMatchObject({ revealedCount: 1, canAdvance: true });

    state = stepStagePlayback(state, { type: 'advance' });
    expect(deriveStagePlayback(state)).toMatchObject({ revealedCount: 2, waiting: true });

    // 末节不完整：推进无效
    const stuck = stepStagePlayback(state, { type: 'advance' });
    expect(stuck).toBe(state);

    state = stepStagePlayback(state, { type: 'sync', input: input(content, { closed: true }) });
    expect(deriveStagePlayback(state)).toMatchObject({ canAdvance: true, waiting: false });

    state = stepStagePlayback(state, { type: 'advance' });
    expect(deriveStagePlayback(state)).toMatchObject({
      revealedCount: 3,
      finished: true,
      waiting: false,
      canAdvance: false,
    });
    expect(visible(state)).toBe(content);
  });

  it('从段落临时切换到模型断点：游标所在的完整节并到节尾，已放出的文字不回退', () => {
    // 流式早期：没见到断点，按段落放出了 A
    let state = createStagePlayback(input(`${A}\n\n${B}`));
    expect(visible(state)).toBe(`${A}\n\n`);

    // 模型断点出现：第一节 = A+B，第二节从 C 开始
    const content = `${A}\n\n${B}\n\n${C}`;
    state = stepStagePlayback(state, {
      type: 'sync',
      input: input(content, { breaks: [content.indexOf(C)] }),
    });
    expect(visible(state)).toBe(`${A}\n\n${B}\n\n`);
    expect(deriveStagePlayback(state)).toMatchObject({ revealedCount: 1, waiting: true });
  });

  it('游标落在尚不完整的节内部时保持原位、算作部分放出并等待', () => {
    const content = `${A}\n\n${B}`;
    // 段落临时切已放出 A
    let state = createStagePlayback(input(content));
    expect(visible(state)).toBe(`${A}\n\n`);

    // 模型断点出现但都在正文之外（下一节还没写出来）：整段为一节且未完整
    state = stepStagePlayback(state, {
      type: 'sync',
      input: input(content, { breaks: [content.length + 5] }),
    });
    expect(visible(state)).toBe(`${A}\n\n`);
    expect(deriveStagePlayback(state)).toMatchObject({
      revealedCount: 1,
      waiting: true,
      canAdvance: false,
    });
    expect(stepStagePlayback(state, { type: 'advance' })).toBe(state);

    // 流结束：该节完整，放出剩余部分
    state = stepStagePlayback(state, {
      type: 'sync',
      input: input(content, { breaks: [content.length + 5], closed: true }),
    });
    expect(visible(state)).toBe(content);
    expect(deriveStagePlayback(state)).toMatchObject({ finished: true, revealedCount: 1 });
  });

  it('skipAll 放出全部完整节，之后同步进来的完整节也直接放出', () => {
    const content = `${A}\n\n${B}\n\n${C}`;
    let state = createStagePlayback(input(content));
    state = stepStagePlayback(state, { type: 'skipAll' });
    expect(visible(state)).toBe(`${A}\n\n${B}\n\n`);
    expect(deriveStagePlayback(state).waiting).toBe(true);

    state = stepStagePlayback(state, { type: 'sync', input: input(content, { closed: true }) });
    expect(deriveStagePlayback(state)).toMatchObject({ finished: true, revealedCount: 3 });
  });

  it('正文缩短时游标收进新长度', () => {
    let state = createStagePlayback(input(`${A}\n\n${B}\n\n${C}`, { closed: true }));
    state = stepStagePlayback(state, { type: 'skipAll' });
    state = stepStagePlayback(state, { type: 'sync', input: input(A, { closed: true }) });
    expect(state.cursor).toBe(A.length);
    expect(deriveStagePlayback(state).finished).toBe(true);
  });

  it('空正文：流式中等待，closed 即结束', () => {
    expect(deriveStagePlayback(createStagePlayback(input(''))).waiting).toBe(true);
    expect(deriveStagePlayback(createStagePlayback(input('', { closed: true })))).toMatchObject({
      finished: true,
      waiting: false,
      revealedCount: 0,
    });
  });
});
