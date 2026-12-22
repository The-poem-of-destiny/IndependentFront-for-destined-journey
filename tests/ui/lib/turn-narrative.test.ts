import { describe, expect, it } from 'vitest';
import { splitTurnNarrative, turnNarrativeText } from '@ui/lib/turn-narrative';
import { floorProse, floorRewritePlan, floorStory } from '@ui/lib/turn-chat';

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

describe('楼层润色分段', () => {
  it('多段保留图意、卡片、分节与空白，只改写叙述，第二次润色沿用新正文', () => {
    const anchors = [
      '<item_info>剑</item_info>',
      '<scene_info>城门</scene_info>',
      '<task_info>进城</task_info>',
      '<skill_visual>发光</skill_visual>',
      '<beat enter="甲"/>',
      '<scene_image>图意</scene_image>',
    ].join('\n');
    const plan = floorRewritePlan('早晨  \n' + anchors + '\n  入城<think>测试</think>');
    expect(plan.input).toBe('【第1段】\n早晨\n\n【第2段】\n入城');
    const polished = plan.restore(
      '【第1段】拂晓<scene_image>新图</scene_image>\n【第2段】进门<char_info>新卡</char_info>',
    );
    expect(polished).toBe('拂晓  \n' + anchors + '\n  进门');
    expect(floorRewritePlan(polished).input).toBe('【第1段】\n拂晓\n\n【第2段】\n进门');
    expect(floorProse(floorStory(polished).content)).not.toMatch(/新卡|图意|新图|测试|【第/);
  });
  it.each([
    '少段',
    '【第1段】甲',
    '【第1段】甲【第2段】',
    '【第2段】甲【第1段】乙',
    '【第1段】甲【第1段】乙',
  ])('多段回复格式不完整时不替换原楼层（%s）', (reply) => {
    expect(() => floorRewritePlan('甲<beat/>乙').restore(reply)).toThrow(/分段不完整/);
  });
  it('没有正文时不发请求，不接纳隐藏或仅卡片的回复，转义标签保持字面量', () => {
    expect(() =>
      floorRewritePlan('<char_info>来客</char_info><scene_image>图意</scene_image>'),
    ).toThrow(/没有可润色/);
    const plan = floorRewritePlan('正文');
    expect(() => plan.restore('<char_info>来客</char_info><think>推理</think>')).toThrow(
      /没有收到/,
    );
    const text = plan.restore('&lt;beat/&gt; A &amp; B');
    expect(floorStory(text).breaks).toEqual([]);
    expect(floorProse(floorStory(text).content)).toBe('<beat/> A & B');
  });
});
