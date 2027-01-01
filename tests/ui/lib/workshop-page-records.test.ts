import { describe, expect, it } from 'vitest';
import type { BeautifierRule } from '@engine/types/types';
import { workshopRuleId } from '@engine/workshop/workshop-types';
import type { FloorUI } from '@ui/lib/floor-ui';
import { workshopPageRecords } from '@ui/lib/workshop-page-records';

const rule: BeautifierRule = {
  id: workshopRuleId('example', 'card'),
  name: '图鉴',
  enabled: true,
  isBuiltin: false,
  scope: 'maintext',
  order: 0,
  pattern: '\\[([^\\]]+)\\]',
  flags: 'g',
  replacement: '<details><summary>$1</summary></details>',
};

const filter = (text: string) => text.replace(/\[过滤\]/g, '');
function entry(id: string, text: string, input = '', kind = 'story') {
  return { id, kind, data: { text, input, raw: '[原始回复]' } };
}
function floor(history: ReturnType<typeof entry>[], rewrites = {}) {
  return { view: { history }, notes: { rewrites } } as unknown as FloorUI;
}

describe('工坊旧页可查的正文片段', () => {
  it('仅返回截至指定楼的采纳正文命中，使用重写和过滤后的片段并保留楼号、段落顺序', () => {
    const ui = floor(
      [
        entry('a', '[旧内容]', '[玩家输入]'),
        entry('b', '[行动]', '', 'local'),
        entry('c', '[尝试]', '', 'attempt'),
        entry('d', '普通正文[甲]中间文字[乙][过滤]'),
        entry('e', '[后续]'),
      ],
      { a: '改写[序]' },
    );
    expect(workshopPageRecords(ui, [rule], 'd', filter)).toEqual(
      [
        ['0', '序'],
        ['3', '甲'],
        ['3', '乙'],
      ].map(([index, title]) => ({
        messageId: Number(index),
        source: '[' + title + ']',
        html: '<details><summary>' + title + '</summary></details>',
      })),
    );
    expect(workshopPageRecords(ui, [rule], '别的分支', filter)).toEqual([]);
  });

  it('原生面板、配图、思考及内部更新不能成为直接或跨段的匹配内容', () => {
    const text =
      '<think>[思考]</think><UpdateVariable>[内部]</UpdateVariable>' +
      '<char_info>[人物]</char_info><action_info>[行动]</action_info>' +
      '[前<scene_image>[意图]</scene_image>后][可见]<analysis>[未闭合]';
    const records = workshopPageRecords(floor([entry('a', text)]), [rule], 'a', filter);
    expect(records.map((part) => part.source)).toEqual(['[可见]']);
  });

  it('沿实际分支计算对话深度，包括指定楼之后的对话，跳过本地操作并尊重作者显示范围', () => {
    const ui = floor([entry('a', '[旧]'), entry('b', '', '', 'local'), entry('c', '[新]', '输入')]);
    const scoped = { ...rule, minDepth: 2, maxDepth: 2 };
    expect(workshopPageRecords(ui, [scoped], 'a', filter).map((part) => part.source)).toEqual([
      '[旧]',
    ]);
    for (const change of [
      { enabled: false },
      { maxDepth: 1 },
      { workshopTarget: 'prompt' },
      { workshopTarget: 'user' },
      { scope: 'summary' },
    ] as const)
      expect(workshopPageRecords(ui, [{ ...scoped, ...change }], 'a', filter)).toEqual([]);
  });

  it('保留展开和翻页控件，捕获为文本，不携带事件、脚本、嵌套文档或外部资源', () => {
    const template =
      '<style>.page{color:red}</style><style>@import "https://example.invalid";</style>' +
      '<input type="checkbox" id="page"><label for="page" onclick="go()">$1</label>' +
      '<script>evil()</script><iframe srcdoc="bad"></iframe><img src="https://example.invalid">' +
      '<svg><script>evil()</script></svg><a href="javascript:go()">链接</a>';
    const ui = floor([entry('a', '[&lt;img src=x onerror=evil()&gt;]')]);
    const [record] = workshopPageRecords(ui, [{ ...rule, replacement: template }], 'a', filter);
    expect(record.html).toContain('<style>.page{color:red}</style>');
    expect(record.html).toContain('<input type="checkbox" id="page"><label for="page">&lt;img');
    expect(record.html).not.toMatch(/<script|<img|<svg|onclick|<iframe|javascript:|https:/i);
  });

  it('替换串的左右文本引用和旁观捕获不能把未命中的邻接正文带进页面', () => {
    const ui = floor([entry('a', '前文[可见]后文')]);
    const contextual = { ...rule, replacement: "<p>$\u0060$1$'</p>" };
    const [record] = workshopPageRecords(ui, [contextual], 'a', filter);
    expect(record.html).toBe('<p>可见</p>');
    const ahead = { ...rule, pattern: '\\[可见\\](?=(后文))' };
    expect(workshopPageRecords(ui, [ahead], 'a', filter)).toEqual([]);
  });

  it('保留模板内置位图和响应式样式，剔除能请求外部资源的样式和纯脚本卡片', () => {
    const css =
      '<style>/* narrow */ @container (max-width:500px){.page{background:url("data:image/webp;base64,AA==")}}</style>';
    const replacement =
      css +
      '<style>div{background:image-set("https://example.invalid" 1x)}</style>' +
      '<p style="background:url(https://example.invalid)">$1</p>';
    const ui = floor([entry('a', '[正文]')]);
    expect(workshopPageRecords(ui, [{ ...rule, replacement }], 'a', filter)[0].html).toBe(
      css + '<p>正文</p>',
    );
    const script = { ...rule, replacement: '<script>boot("$1")</script>' };
    expect(workshopPageRecords(ui, [script], 'a', filter)).toEqual([]);
  });

  it('同一楼层遵循原文删改和先匹配先占用，不能把合成数据当成历史命中', () => {
    const ui = floor([entry('a', '[甲] [乙]')]);
    const source: BeautifierRule = {
      ...rule,
      id: workshopRuleId('example', 'source'),
      pattern: '\\[甲\\]',
      replacement: '[合成]',
      workshopStage: 'source',
    };
    const other = { ...rule, id: workshopRuleId('example', 'other'), replacement: '<p>$1</p>' };
    expect(workshopPageRecords(ui, [rule, other, source], 'a', filter)).toEqual([
      { messageId: 0, source: '[乙]', html: '<details><summary>乙</summary></details>' },
    ]);
  });

  it('长历史和大模板优先保留近期片段，同时限制复制体积', () => {
    const ui = floor(Array.from({ length: 120 }, (_, i) => entry(String(i), '[' + i + ']')));
    const large = { ...rule, replacement: '<div>$1' + '字'.repeat(48000) + '</div>' };
    const records = workshopPageRecords(ui, [large], '119', filter);
    expect(records[records.length - 1]?.source).toBe('[119]');
    expect(records.reduce((sum, record) => sum + record.html.length, 0)).toBeLessThanOrEqual(
      262144,
    );
  });
});
