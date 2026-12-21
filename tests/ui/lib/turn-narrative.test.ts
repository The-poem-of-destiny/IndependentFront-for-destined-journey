import { describe, expect, it } from 'vitest';
import { splitTurnNarrative, turnNarrativeText } from '@ui/lib/turn-narrative';

describe('原卡正文只读展示', () => {
  it('保留图文顺序、语义卡片和行动表，将注释和外部样式排除在检索之外', () => {
    const raw = [
      '正文甲<!-- 局部计算 -->',
      '<scene_info><style>.scene { background: url(https://example.invalid) }</style>',
      '<div title="a>b">名称<br>地点 &amp; 说明</div></scene_info>',
      '<action_info>{检定}\n|结论: 成功|</action_info>',
      '<char_info>姓名：甲\n属性：示例</char_info>',
      '<task_info>文本乙</task_info>正文丙',
    ].join('');
    expect(splitTurnNarrative(raw)).toEqual([
      { kind: 'story', text: '正文甲' },
      { kind: 'card', title: '场景', text: '名称\n地点 & 说明', character: false },
      { kind: 'action', text: '{检定}\n|结论: 成功|' },
      { kind: 'card', title: '人物 · 甲', text: '姓名：甲\n属性：示例', character: true },
      { kind: 'card', title: '任务', text: '文本乙', character: false },
      { kind: 'story', text: '正文丙' },
    ]);
    expect(turnNarrativeText(raw)).not.toMatch(/局部计算|example|style|<action/);
  });
  it.each([
    '<st',
    '<style>.a{',
    '<div title=">',
    '<!-- 说明',
    '<script>内部',
    '<recorder_thinking>内部',
    '<UpdateVariable>变量',
  ])('未收到闭合的 %s 不闪现', (suffix) => {
    expect(splitTurnNarrative('正文' + suffix, true)).toEqual([{ kind: 'story', text: '正文' }]);
  });
  it('转义的标签保持字面量，纯文本比较符与换行保留', () => {
    expect(turnNarrativeText('A < B，1 < 2\n&lt;style&gt; &#x7532;')).toBe(
      'A < B，1 < 2\n<style> 甲',
    );
  });
});
