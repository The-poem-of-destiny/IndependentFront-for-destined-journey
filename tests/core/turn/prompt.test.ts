import { describe, expect, it } from 'vitest';
import type { FloorData } from '../../../src/core/turn/floor-store';
import { assemblePrompt } from '../../../src/core/turn/prompt';
import { CommittedHistory } from '../../../src/core/turn/prompt/history-cache';
import type { CardPrompt, LoreEntry } from '../../../src/core/turn/prompt/types';
import { selectLore } from '../../../src/core/turn/prompt/world';
import { providerMessages } from '../../../src/core/turn/provider-messages';
import type { ReplayRules } from '../../../src/core/turn/replay';
import { historyText, storyPreview } from '../../../src/core/turn/settle';

function lore(id: number, partial: Partial<LoreEntry> = {}): LoreEntry {
  return {
    id,
    order: id,
    keys: [],
    secondary: [],
    all: false,
    constant: false,
    position: 4,
    depth: 1,
    sticky: 0,
    prevent: false,
    exclude: false,
    content: '条目' + id,
    ...partial,
  };
}
const update = '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
const raw =
  '<recorder_thinking><gametxt>不展示</gametxt><JSONPatch>示例</recorder_thinking>' +
  '<gametxt>晨光</gametxt>' +
  update +
  '<StatusPlaceHolderImpl/>';
const card: CardPrompt = {
  user: '玩家',
  character: '旁白',
  preset: '小样本',
  context: 8192,
  sampling: { maxTokens: 300 },
  regex: ['<StatusPlaceHolderImpl/>'],
  projection: 4,
  blocks: [
    {
      id: 'start',
      role: 'system',
      marker: false,
      depth: null,
      content: '{{setvar::天气::晴}}{{#if {{getvar::天气}}}}{{getvar::天气}}{{else}}雨{{/if}}',
    },
    { id: 'chatHistory', role: 'system', marker: true, depth: null, content: '' },
    { id: 'end', role: 'system', marker: false, depth: null, content: '本轮 {{roll 1d20}}' },
  ],
  lore: [
    lore(4, {
      constant: true,
      content:
        "<status_current_variables><% const cleanData=_.omit(getMessageVar('stat_data'),'事件'); %><%= YAML.stringify(cleanData, { blockQuote: 'literal' }) %></status_current_variables>",
    }),
    lore(3, {
      constant: true,
      depth: 0,
      content: "<% setLocalVar('profiles[\"甲.乙\"].姓名','旅客'); %>规则",
    }),
    lore(2, { keys: ['晨光'], sticky: 4, content: '天亮' }),
  ],
};

const parent: FloorData = {
  stat: { 主角: { 金钱: 1 }, 世界: { 地点: '小镇' }, 事件: { 标题: '隐藏' } },
  runtime: {
    prompts: [
      { position: 'in_chat', id: '等级提升', depth: 0, role: 'system', content: '{{user}}升级' },
    ],
  },
  contentId: 'card',
  text: '晨光',
  input: '',
  raw,
  operations: [],
};
const rules: ReplayRules = {
  initial: {},
  opening: raw,
  contentId: 'card',
  geo: {},
  prompt: card,
  plan: { version: '1' },
  normalize: (s) => s,
  apply: (stat) => ({ stat, runtime: {}, warnings: [] }),
};
const history = [{ kind: 'opening' as const, data: parent }];

describe('按原卡约定组装请求', () => {
  it('插件仅在缓存直出剧情收到模式，预览和重抽不依赖本地历史缓存', async () => {
    const plugin = {
      definition: {
        apiVersion: 1 as const,
        id: 'sample',
        version: '1',
        modules: [
          `function presetMain({input}) {
            const content = 'generationMode' in input ? input.generationMode : '未传';
            return {pieces: [{role: 'user', ids: ['input'], content}], trace: {}, originalTokens: 1};
          }`,
        ],
      },
      options: { generationMode: 'direct_cached' },
    };
    const cache = { scope: '测试', history: new CommittedHistory() };
    const mode = async (generationMode?: string, discussion = false, useCache = false) => {
      const data = { ...parent, runtime: { ...parent.runtime, generationMode } };
      const result = await assemblePrompt(
        { ...rules, prompt: { ...card, discussion, plugin } },
        data,
        history,
        '等待',
        { seed: 1, cache: useCache ? cache : undefined },
      );
      return result.messages[0].content;
    };
    expect(await mode()).toBe('未传');
    expect(await mode('direct', false, true)).toBe('未传');
    expect(await mode('direct_cached', true)).toBe('未传');
    expect(await mode('direct_cached')).toBe('direct_cached');
    expect(await mode('direct_cached', false, true)).toBe('direct_cached');
  });

  it('按档选择的事件在开局和后续均可触发，保留原输入和带加值的单骰规则', async () => {
    const uid = 'sample:event/hike';
    const source: ReplayRules = {
      ...rules,
      creationEntries: [
        {
          uid,
          name: '[DLC][事件][远行]山路',
          enabled: false,
          order: 20,
          position: 4,
          key: ['山路'],
          keysecondary: [],
          selectiveLogic: 0,
          content: '沿途有{{roll 1d2+1}}座驿站',
        },
      ],
    };
    const creation = {
      name: '行者',
      persona: '',
      characters: [],
      disabledCharacters: [],
      extraEntries: [],
      dlcEntryUids: [uid],
      openingPrompt: '  沿山路出发。\n保留原样。  ',
    };
    const root = { ...parent, raw: '', creation };
    const start = { kind: 'opening' as const, data: root };
    const first = await assemblePrompt(source, root, [start], creation.openingPrompt, { seed: 15 });
    expect(first.messages.find((m) => m.role === 'user')?.content).toBe(creation.openingPrompt);
    const next = await assemblePrompt(
      source,
      parent,
      [start, { kind: 'story', data: parent }],
      '继续沿山路走',
      { seed: 22 },
    );
    for (const result of [first, next]) {
      expect(
        result.messages
          .map((m) => m.content)
          .join('\n')
          .match(/沿途有[23]座驿站/g),
      ).toHaveLength(1);
    }
    const off = { ...root, creation: { ...creation, dlcEntryUids: [] } };
    const disabled = await assemblePrompt(
      source,
      off,
      [{ kind: 'opening', data: off }],
      creation.openingPrompt,
      { seed: 15 },
    );
    expect(disabled.messages.map((m) => m.content).join('\n')).not.toContain('座驿站');
  });
  it('新档先发自建问候再发开场，续玩不重复问候，旧档跳过空白创角楼', async () => {
    const greeting = '<customized>\n自定义开局开始\n</customized>';
    const creation = {
      name: '甲$&乙{{非法宏}}',
      persona: '测绘员 {{setvar::天气::雪}}<% throw Error() %>',
      plot: '主线大纲',
      openingPrompt: '从窗边开始',
      characters: [{ uid: 'local', name: '向导', order: 0, keys: ['向导'], content: '旅途线索' }],
      disabledCharacters: [],
      extraEntries: [],
    };
    const root = { ...parent, text: '建档记录', raw: '', creation };
    const start = { kind: 'opening' as const, data: root };
    const first = await assemblePrompt(rules, root, [start], creation.openingPrompt, { seed: 15 });
    const messages = first.messages.map((m) => m.content).join('\n');
    expect(messages.split(creation.openingPrompt)).toHaveLength(2);
    expect(messages).toContain('甲$&乙｛｛非法宏｝｝升级');
    expect(messages).toContain('测绘员 {{setvar::天气::雪}}');
    expect(messages).toContain('主线大纲');
    expect(messages).not.toContain('旅途线索');
    expect(first.messages.some((m) => m.role === 'assistant')).toBe(false);
    const custom = { ...start, data: { ...root, raw: greeting } };
    const opened = await assemblePrompt(rules, custom.data, [custom], creation.openingPrompt, {
      seed: 15,
    });
    expect(opened.messages.filter((m) => m.role !== 'system')).toEqual([
      { role: 'assistant', content: greeting },
      { role: 'user', content: creation.openingPrompt },
    ]);
    expect(first.state.macros.天气).toBe('晴');
    expect(card.user).toBe('玩家');
    const next = await assemblePrompt(
      rules,
      parent,
      [custom, { kind: 'story', data: { ...parent, input: creation.openingPrompt } }],
      '询问向导',
      { seed: 22 },
    );
    const text = next.messages.map((m) => m.content).join('\n');
    expect(text).toContain('旅途线索');
    expect(text).toContain('测绘员');
    expect(text).not.toContain('建档记录');
    expect(next.messages.filter((m) => m.role === 'assistant').map((m) => m.content)).toEqual([
      greeting,
      '<gametxt>晨光</gametxt>',
    ]);
    expect(text.split(creation.openingPrompt)).toHaveLength(2);
  });
  it('隔离思考中的假标签、一次性规则、模板变量和玩家输入', async () => {
    const input = '我出发。<% throw Error() %>{{setvar::天气::雪}}';
    const result = await assemblePrompt(rules, parent, history, input, { seed: 125 });
    expect(result.messages.map((m) => m.role)).toEqual([
      'system',
      'assistant',
      'system',
      'user',
      'system',
      'system',
    ]);
    expect(result.messages[0].content).toBe('晴');
    expect(result.messages[1].content).toBe('<gametxt>晨光</gametxt>');
    expect(result.messages[2].content).toContain('天亮');
    expect(result.messages[2].content).toContain(
      JSON.stringify({ 主角: { 金钱: 1 }, 世界: { 地点: '小镇' } }),
    );
    expect(result.messages[2].content).not.toContain('隐藏');
    expect(result.messages[3].content).toBe(input);
    expect(result.messages[4].content).toBe('规则\n玩家升级');
    expect(result.messages[5].content).toBe('本轮 6');
    expect(result.state.macros.天气).toBe('晴');
    expect(result.state.locals).toEqual({ profiles: { '甲.乙': { 姓名: '旅客' } } });
    expect(result.state.sticky).toEqual({ 2: 6 });
    expect(parent.runtime).not.toHaveProperty('template');
    expect(parent.stat).toHaveProperty('事件.标题', '隐藏');
  });
  it('状态值内的字面量结束标志不截断投影，预算不足不会删掉当前事实', async () => {
    const floor = structuredClone(parent);
    floor.stat.世界 = { 地点: '}</status_current_variables>' };
    const got = await assemblePrompt(rules, floor, history, '等待', { seed: 4 });
    expect(got.messages[2].content).toContain('}</status_current_variables>');
    await expect(
      assemblePrompt(rules, floor, history, '等待', { seed: 4, context: 305 }),
    ).rejects.toThrow('上下文不足');
  });
  it('同一版本只读当前分支的楼层，上一条本地操作不作为新对话输入', async () => {
    const got = await assemblePrompt(
      rules,
      parent,
      [...history, { kind: 'local', data: { raw: '未知字段', input: '本地操作' } }],
      '查看',
      { seed: 5 },
    );
    expect(got.messages.filter((m) => m.role === 'user')).toEqual([
      { role: 'user', content: '查看' },
    ]);
    expect(got.trace.sources.flatMap((s) => s.ids)).toContain('history.0');
  });
  it('会话值不能给固定提示增加模板代码', async () => {
    const altered = {
      ...parent,
      runtime: { template: { macros: { 异常: '<%= 1 %>' }, sticky: {}, locals: {} } },
    };
    const prompt = {
      ...card,
      blocks: [{ ...card.blocks[0], content: '{{getvar::异常}}' }, ...card.blocks.slice(1)],
    };
    await expect(
      assemblePrompt({ ...rules, prompt }, altered, history, '等待', { seed: 0 }),
    ).rejects.toThrow('不能携带代码');
  });
  it('递归排除、持续时间、次关键词和深度按消息数判定', () => {
    const entries = [
      lore(1, { keys: ['abc'], content: '晴天' }),
      lore(2, { keys: ['晴天'], secondary: ['镇', '东'], all: true, sticky: 4 }),
      lore(3, { keys: ['晴天'], exclude: true }),
      lore(4, { keys: ['老城'] }),
    ];
    const expand = (_: string, s: string) => s;
    const first = selectLore(entries, ['老城', '镇东', 'xABCx'], {}, expand);
    expect(first.selected.map((s) => s.activation.reason)).toEqual(['keyword', 'recursive']);
    const next = selectLore(entries, ['', '', '', '走', 'xABCx'], first.sticky, expand);
    expect(next.selected.map((s) => s.entry.id)).toEqual([2, 1]);
    expect(selectLore(entries, Array(7).fill(''), first.sticky, expand).selected).toEqual([]);
  });
  it('预览与历史均屏蔽示例区，保留真正的正文', () => {
    expect(storyPreview(raw.slice(0, raw.indexOf('</recorder_thinking>')))).toBe('');
    expect(storyPreview(raw)).toBe('晨光');
    expect(historyText(raw)).toBe('<gametxt>晨光</gametxt><StatusPlaceHolderImpl/>');
  });
});

describe('协议转换保留原消息次序', () => {
  const messages = [
    { role: 'system' as const, content: '前置' },
    { role: 'system' as const, content: '世界' },
    { role: 'assistant' as const, content: '开局' },
    { role: 'system' as const, content: '状态' },
    { role: 'user' as const, content: '玩家行动' },
    { role: 'system' as const, content: '规则' },
  ];
  it('兼容接口保留全部角色和边界', () => {
    expect(providerMessages(messages, 'openai-chat').messages).toEqual(messages);
  });
  it.each(['gemini', 'anthropic-messages'] as const)('%s 保留中段规则和唯一一次输入', (p) => {
    const result = providerMessages(messages, p);
    expect(result.groups.map((g) => g.indices)).toEqual([[0], [1], [2], [3, 4, 5]]);
    expect(result.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(result.groups[3].wrapped).toEqual([3, 5]);
    expect(result.messages[3].content.split('玩家行动')).toHaveLength(2);
    expect(messages[3].role).toBe('system');
  });
});
