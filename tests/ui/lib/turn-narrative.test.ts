import { describe, expect, it } from 'vitest';
import { floorRuleMarkers, splitTurnNarrative, turnNarrativeText } from '@ui/lib/turn-narrative';
import type { BeautifierRule } from '@engine/types/types';
import { floorProse, floorStory } from '@ui/lib/turn-chat';

function dataRule(pattern: string): BeautifierRule {
  return {
    id: 'workshop-rule:project:source',
    name: '数据面板',
    scope: 'maintext',
    pattern,
    flags: 'gi',
    replacement: '<article>$1</article>',
    enabled: true,
    order: 0,
    isBuiltin: false,
  };
}

describe('当前楼层的工坊数据标签', () => {
  it('展开标签名中的嵌套分组、可选分支、前后缀和回引，受深度与开关限制', () => {
    const rule = dataRule(String.raw`<(panel(?:_next|_end)?)(?:\s[^<>]+)?>([^<]*)<\/\1>`);
    const markers = floorRuleMarkers([rule]);
    expect([...markers].sort()).toEqual(['panel', 'panel_end', 'panel_next']);
    const raw = '<panel>一</panel><panel_next mood="明">二</panel_next><panel_end>三</panel_end>';
    expect(splitTurnNarrative(floorStory(raw).content, false, markers)).toEqual([
      { kind: 'story', text: raw },
    ]);
    expect(
      [...floorRuleMarkers([dataRule('<sub-(?<kind>book|pen)(?:-left|-right)?_slot>')])].sort(),
    ).toEqual([
      'sub-book-left_slot',
      'sub-book-right_slot',
      'sub-book_slot',
      'sub-pen-left_slot',
      'sub-pen-right_slot',
      'sub-pen_slot',
    ]);
    expect(floorRuleMarkers([{ ...rule, minDepth: 1 }], 0).size).toBe(0);
    expect(floorRuleMarkers([{ ...rule, enabled: false }]).size).toBe(0);
    expect(
      floorRuleMarkers([dataRule('<(a|b)'.concat('(a|b)'.repeat(18), '>'))]).size,
    ).toBeLessThanOrEqual(64);
  });

  it('仅在规则点名的完整数据块中保留未点名的子字段，复制、流式与非工坊规则不扩展可见范围', () => {
    const rule = dataRule(String.raw`<manifest>([\s\S]*?)<\/manifest>`);
    const inner = '<entry_item type="书"><book-name>渡口</book-name></entry_item>';
    const nested = '<manifest>标题\n' + inner + inner + '</manifest>';
    const source = floorStory(inner + nested + inner).content;
    const tags = floorRuleMarkers([rule]);
    expect(splitTurnNarrative(source, false, tags)).toEqual([
      { kind: 'story', text: '渡口' + nested + '渡口' },
    ]);
    expect(floorProse(source)).toBe('渡口标题\n渡口渡口渡口');
    expect(splitTurnNarrative(source, true, tags)[0].text).not.toContain('entry_item');
    expect(
      splitTurnNarrative(source, false, floorRuleMarkers([{ ...rule, id: 'private' }]))[0].text,
    ).not.toContain('entry_item');
    expect(splitTurnNarrative('<manifest>' + inner, false, tags)[0].text).toBe('<manifest>渡口');
  });

  it('保留数据时不复活 HTML 或隐藏内容，原生卡片仍切断前后数据', () => {
    const tags = floorRuleMarkers([dataRule('<manifest>(.*)</manifest>')]);
    const raw =
      '<manifest><unit_price>12</unit_price><think>隐藏</think><script>隐藏</script>' +
      '<span>公开</span><img src="秘密"><char_info>姓名：夜舟</char_info><unit_price>8</unit_price></manifest>';
    const parts = splitTurnNarrative(floorStory(raw).content, false, tags);
    expect(parts).toMatchObject([
      { kind: 'story', text: '<manifest>12公开 ' },
      { kind: 'card', character: true, text: '姓名：夜舟' },
      { kind: 'story', text: '8</manifest>' },
    ]);
    const visible = splitTurnNarrative(
      '<manifest><entry><think>隐藏</think><style>隐藏</style><b>展示</b></entry></manifest>',
      false,
      tags,
    )[0];
    expect(visible.text).toBe('<manifest><entry>展示</entry></manifest>');
  });
});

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
    '<character_updates>{"characters":[',
    '<event_trigger name="回执',
  ])('未收到闭合的 %s 不闪现', (suffix) => {
    expect(splitTurnNarrative('正文' + suffix, true)).toEqual([{ kind: 'story', text: '正文' }]);
  });
  it('角色面板内部的空行、分节标记都不会拆卡或生成登场锚点', () => {
    const story = floorStory(
      '甲<beat enter="路人"/><char_info>姓名: 乙\n\n<beat/>技能: []</char_info>丙',
    );
    expect(story.enters).toEqual([]);
    expect(story.breaks).toEqual([3]);
    expect(story.content).not.toContain('<beat');
    expect(splitTurnNarrative('<char_info>姓名: 乙', true)).toEqual([]);
    expect(splitTurnNarrative('<char_info>姓名: 乙')).toMatchObject([
      { kind: 'card', character: false },
    ]);
  });
  it('转义的标签保持字面量，纯文本比较符与换行保留', () => {
    expect(turnNarrativeText('A < B，1 < 2\n&lt;style&gt; &#x7532;')).toBe(
      'A < B，1 < 2\n<style> 甲',
    );
  });
});

describe('楼层可见文字', () => {
  it('单标记只保留惰性候选，未点名的标记不能进入规则或复制文字', () => {
    const source =
      '甲<!--NOTE--><entry-slot /><!-- 含正文的注释 --><img src="x"/>' +
      '<input/><iframe/><think/><entry-slot data-secret="私有"/>乙';
    const story = floorStory(source).content;
    expect(story).toBe('甲<!--NOTE--><entry-slot />乙');
    expect(floorStory(source, true).content).toBe('甲乙');
    expect(floorProse(story)).toBe('甲乙');
    expect(splitTurnNarrative(story, false, new Set(['another']))).toEqual([
      { kind: 'story', text: '甲乙' },
    ]);
  });

  it('仅保留真实存在的孤立 HTML 结束标记，隐藏块和完整脚本的结束标记不能被认领', () => {
    const source = '甲<script>隐藏</script><think>隐藏</think></think></script></body>乙';
    const story = floorStory(source).content;
    expect(story).toBe('甲</script></body>乙');
    expect(floorProse(story)).toBe('甲乙');
    expect(splitTurnNarrative(story, false, new Set(['script', 'body']))[0].text).toBe(
      '甲</body>乙',
    );
    expect(floorStory('甲<script>隐藏').content).toBe('甲');
  });

  it('清除单行背景而保留地点里的路径分隔符，分节和场景各自定位到可见正文', () => {
    const one = '<bg location="外城 > 河港 > 旅馆" type="旅馆客房" tags="临河, 木质，单间、室内"/>';
    const two = "<BG type='公会大厅' tags=“任务板，柜台”/>";
    const raw =
      '  ' + one + '\r\n𠮷。\n<beat/>\n' + two + '\n门开了。\n<bg tags="河堤"/>\n起风了。';
    const { content, breaks, backgrounds } = floorStory(raw);
    expect(content).toBe('𠮷。\n\n门开了。\n起风了。');
    expect(breaks).toEqual([content.indexOf('门')]);
    expect(backgrounds).toEqual([
      {
        at: 0,
        location: '外城 > 河港 > 旅馆',
        type: '旅馆客房',
        tags: ['临河', '木质', '单间', '室内'],
      },
      { at: breaks[0], type: '公会大厅', tags: ['任务板', '柜台'] },
      { at: content.indexOf('起'), tags: ['河堤'] },
    ]);
    expect(floorProse(raw)).not.toMatch(/<bg|河港|任务板|单间|tags=/i);
    expect(splitTurnNarrative(raw, false, new Set(['bg']))[0].text).not.toMatch(/tags|河港/);
  });

  it('半截或坏的背景标记不露属性、不吞下一行，不为尾部空场景制造分节', () => {
    const cue = '<bg location="城 > 河港" type="旅馆" tags="室内"/>';
    for (let end = 1; end < cue.length; end++) {
      const draft = floorStory('第一行。\n' + cue.slice(0, end), true);
      expect(draft.content.trim()).toBe('第一行。');
      expect(draft.backgrounds).toEqual([]);
    }
    const source = '<bg location="未完成\n甲。\n<beat/><bg/>\n乙。<beat/>' + cue;
    expect(floorStory(source)).toMatchObject({
      content: '甲。\n\n乙。',
      breaks: [4],
      backgrounds: [],
    });
    const tooLong = '<bg location="' + '山'.repeat(2000) + '"/>\n路。';
    expect(floorStory(tooLong)).toMatchObject({ content: '路。', backgrounds: [] });
  });

  it('忽略隐藏块、对白和卡内的背景；连续标记只应用最后一个，普通旧文不重排', () => {
    const cue = '<bg location="河堤"/>';
    const text = [
      '<think>' + cue + '</think>',
      '<!--' + cue + '-->',
      '他说「' + cue + '」。',
      ...['action_info', 'item_info', 'scene_info', 'char_info', 'voice', 'scene_image'].map(
        (name) => '<' + name + '>\n' + cue + '\n甲\n</' + name + '>',
      ),
    ].join('\n');
    const story = floorStory(text);
    expect(story.content).not.toMatch(/河堤|<bg/);
    expect(story.backgrounds).toEqual([]);
    expect(floorStory(cue + '\n<bg type="森林"/>\n远山。').backgrounds).toEqual([
      { at: 0, type: '森林', tags: [] },
    ]);
    const old = '  甲\r\n\r\n乙  ';
    expect(floorStory(old)).toMatchObject({ content: old, backgrounds: [], breaks: [] });
    expect(floorProse('&lt;bg/&gt;')).toBe('<bg/>');
  });
  it('回看旧楼、润色或复制不会显示编年史 JSON 和事件回执', () => {
    const raw =
      '甲<character_updates>{"characters":[]}</character_updates><event_trigger name="回执"/>乙';
    expect(floorStory(raw).content).toBe('甲乙');
    expect(floorProse(raw)).toBe('甲乙');
    expect(floorStory('甲<event_trigger name="回执">乙').content).toBe('甲乙');
  });

  it('复制时保留卡片文字，排除图意、思考与分节标记', () => {
    const anchors = [
      '<item_info>剑</item_info>',
      '<scene_info>城门</scene_info>',
      '<task_info>进城</task_info>',
      '<skill_visual>发光</skill_visual>',
      '<beat enter="甲"/>',
      '<scene_image>图意</scene_image>',
    ].join('\n');
    const text = floorProse(
      floorStory('早晨  \n' + anchors + '\n  入城<think>测试</think>').content,
    );
    expect(text).toContain('剑');
    expect(text).toContain('入城');
    expect(text).not.toMatch(/图意|测试|beat|scene_image/);
  });
  it('转义标签保持字面量', () => {
    const text = '&lt;beat/&gt; A &amp; B';
    expect(floorStory(text).breaks).toEqual([]);
    expect(floorProse(floorStory(text).content)).toBe('<beat/> A & B');
  });

  it('P2-11: keepTags 优先于标准 HTML 块/行内标签剥离，但卡片内部仍剥离标签', () => {
    const raw =
      '前文<details><summary>标题</summary><div class="box"><span>内容</span></div></details>' +
      '<scene_info><div>卡片内</div></scene_info>';
    const kept = splitTurnNarrative(raw, false, new Set(['details', 'summary', 'div', 'span']));
    expect(kept[0]).toEqual({
      kind: 'story',
      text: '前文<details><summary>标题</summary><div class="box"><span>内容</span></div></details>',
    });
    expect(kept[1]).toEqual({
      kind: 'card',
      title: '场景',
      text: '卡片内',
      character: false,
    });
    // 未传入 keepTags 时保持原有剥离行为
    const stripped = splitTurnNarrative(raw, false);
    expect(stripped[0]?.text).not.toContain('<details>');
    expect(stripped[0]?.text).not.toContain('<div');
  });
});
