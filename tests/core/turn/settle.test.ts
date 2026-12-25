import { describe, expect, it, vi } from 'vitest';
import {
  discussionText,
  editedReply,
  floorResponseMetadata,
  historyText,
  settle,
  storyPreview,
  stripUnopenedThinking,
} from '../../../src/core/turn/settle';

const initial = { 主角: { 金钱: 10, 种族: '' } };
const normalize = (v: Record<string, unknown>) => v;
const block = (json: string) => '<JSONPatch>' + json + '</JSONPatch>';
const update = (s: string) => '<UpdateVariable>' + s + '</UpdateVariable>';
const gain = block('[{"op":"delta","path":"/主角/金钱","value":1}]');

describe('原卡更新区域', () => {
  it('编年史和回执在正文、历史和预览中隐藏，只读取独立区块并保留随后补丁', () => {
    const receipt = '<event_trigger name="港口来信"/>';
    const quoted = '<event_trigger name="示例"/>';
    const chronicle =
      '<character_updates>' +
      JSON.stringify({
        characters: [{ name: '甲', chronicle: [{ summary: quoted + '_.set("x")' }] }],
      }) +
      '</character_updates>';
    const patch = block(JSON.stringify([{ op: 'replace', path: '/主角/种族', value: quoted }]));
    const story = '<gametxt>来信。</gametxt>';
    const raw =
      '<think>' +
      quoted +
      chronicle +
      '</think>' +
      '<example>' +
      quoted +
      '</example>' +
      '```' +
      quoted +
      '```' +
      story +
      chronicle +
      receipt +
      update(patch + gain);
    expect(floorResponseMetadata(raw, 'event_trigger')).toBe(receipt);
    expect(floorResponseMetadata(raw, 'character_updates')).toBe(chronicle);
    expect(historyText(raw)).toBe(story);
    expect(editedReply(raw.replace('来信。', '拆信。'))).toEqual({ text: '拆信。', choices: [] });
    for (let length = 1; length <= (chronicle + receipt).length; length++) {
      expect(storyPreview('来信。' + (chronicle + receipt).slice(0, length))).toBe('来信。');
    }
    expect(storyPreview(raw)).toBe('来信。');
    expect(storyPreview('来信。<character_updates>{"characters":')).toBe('来信。');
    expect(settle(initial, raw, normalize)).toMatchObject({
      text: '来信。',
      stat: { 主角: { 金钱: 11, 种族: quoted } },
    });
    expect(
      floorResponseMetadata('<gametxt>' + receipt + '</gametxt>' + update(gain), 'event_trigger'),
    ).toBe('');
  });

  it('损坏的可选编年史不阻塞有效变量或把协议漏进无标签正文', () => {
    const raw = '正文<character_updates>{"characters":[]}' + update(gain);
    expect(historyText(raw)).toBe('正文');
    expect(settle(initial, raw, normalize).stat).toMatchObject({ 主角: { 金钱: 11 } });
  });

  it('编年史的字符串截断时以明确闭合标签恢复，后续补丁仍只执行一次', () => {
    const broken = '<character_updates>{"characters":[{"name":"测试</character_updates>';
    const raw = '<gametxt>观察。</gametxt>' + broken + update(gain);
    expect(historyText(raw)).toBe('<gametxt>观察。</gametxt>');
    expect(floorResponseMetadata(raw, 'character_updates')).toBe(broken);
    expect(settle(initial, raw, normalize).stat).toMatchObject({ 主角: { 金钱: 11 } });
  });

  it('合法编年史字符串里的伪闭合和补丁不能提前结束区块或参与结算', () => {
    const quoted = '</character_updates>' + update(gain) + '<event_trigger name="伪事件"/>';
    const chronicle =
      '<character_updates>' +
      JSON.stringify({ characters: [{ name: '甲', chronicle: [{ summary: quoted }] }] }) +
      '</character_updates>';
    const raw = '<gametxt>观察。</gametxt>' + chronicle + update(gain);
    expect(floorResponseMetadata(raw, 'character_updates')).toBe(chronicle);
    expect(floorResponseMetadata(raw, 'event_trigger')).toBe('');
    expect(historyText(raw)).toBe('<gametxt>观察。</gametxt>');
    expect(settle(initial, raw, normalize).stat).toMatchObject({ 主角: { 金钱: 11 } });
  });

  it('展示与讨论只读取真正的答复，跳过示例、代码、内部推理和状态更新', () => {
    for (const name of ['example', 'reasoning', 'analyze', 'code', 'pre', 'thinking']) {
      const before =
        '<' +
        name +
        '><gametxt>例</gametxt><action_options>1. 隐藏</action_options></' +
        name +
        '>';
      expect(historyText(before + '<gametxt>故事</gametxt>' + update(gain))).toBe(
        '<gametxt>故事</gametxt>',
      );
      expect(discussionText(before + '回答' + update(gain))).toBe('回答');
      expect(discussionText('回答<' + name + '>未闭合')).toBe('回答');
    }
  });
  it('多个正文或两份相同文档无法重复执行状态更新，示例里的标签不计入', () => {
    const raw = '<letter_output><gametxt>正文</gametxt>' + update(gain) + '</letter_output>';
    const validate = vi.fn(normalize);
    for (const source of [raw + raw, '<gametxt>其他</gametxt>' + raw])
      expect(() => settle(initial, source, validate)).toThrow('多份正文');
    expect(validate).not.toHaveBeenCalled();
    expect(
      settle(initial, '<x-test_thinking>' + raw + '</x-test_thinking>' + raw, normalize).stat,
    ).toHaveProperty('主角.金钱', 11);
  });
  it('行动选项支持属性，损坏的模块只提示，不扣住整楼或污染下一轮', () => {
    const story = '<gametxt>前往港口。</gametxt>';
    const options = '<options id="next">1. 进城\n2. 等待</options>';
    expect(settle(initial, story + options + update(gain), normalize).choices).toEqual([
      '进城',
      '等待',
    ]);
    const raw = story + '<options>1. 过期选择</action_options>' + update(gain);
    const result = settle(initial, raw, normalize);
    expect(result.stat).toHaveProperty('主角.金钱', 11);
    expect(result.choices).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringContaining('行动选项')]);
    expect(historyText(raw)).toBe(story);
  });
  it.each([
    ['recorder_thinking', '<recorder_body>', '</recorder_body>'],
    ['thinking', '<tp>时间</tp>', ''],
    ['think', '', ''],
  ])('缺少 %s 开标签时，首段示例补丁不进入正文、历史和结算', (name, start, end) => {
    const prefix = '内部示例' + update(gain) + '</' + name + '>\n';
    const text = start + '<gametxt>正文</gametxt>' + end;
    const raw = prefix + text + update(gain);
    expect(storyPreview(raw, true)).toBe('正文');
    expect(historyText(raw)).toBe(text);
    const result = settle(initial, raw, normalize);
    expect(result.text).toBe('正文');
    expect(result.operations).toHaveLength(1);
    expect(result.stat).toHaveProperty('主角.金钱', 11);
    expect(() => settle(initial, prefix + text, normalize)).toThrow('缺少 UpdateVariable');
  });
  it('Prime 流式预览等待正文边界，单独的正文容器也可显示', () => {
    expect(storyPreview('首段没有开标签', true)).toBe('');
    expect(storyPreview('内部</think><recorder_bo', true)).toBe('');
    expect(storyPreview('内部</think><recorder_body><tp>时间', true)).toBe('');
    expect(storyPreview('内部</think><recorder_body><tp>时间</tp>正文', true)).toBe('正文');
    expect(storyPreview('内部</think><recorder_body>正文</recorder_body>', true)).toBe('正文');
  });
  it('不从正文、示例区或补丁字符串里截取伪装的边界', () => {
    const marker = '</think><gametxt>示例</gametxt>';
    for (const raw of [
      '<gametxt>正文</gametxt>' + marker,
      '<recorder_body>正文' + marker,
      '<example>' + marker + '</example>正文',
      '<!-- ' + marker + ' -->正文',
      '正文</think>其他文字<gametxt>正文</gametxt>',
      '正文</think><gametxt-example>例子</gametxt-example>',
    ])
      expect(stripUnopenedThinking(raw)).toBe(raw);
    const value = '</JSONPatch>' + marker;
    const raw =
      '正文' + update(block(JSON.stringify([{ op: 'replace', path: '/主角/种族', value }])));
    expect(stripUnopenedThinking(raw)).toBe(raw);
    expect(settle(initial, raw, normalize).stat).toHaveProperty('主角.种族', value);
    expect(historyText(raw)).toBe('正文');
  });
  it('流式预览跨过正文内面板，屏蔽思考、注释与正文后的协议', () => {
    const prefix =
      '<recorder_output><recorder_thinking>内部</recorder_thinking><recorder_body>位置';
    expect(storyPreview(prefix)).toBe('');
    const start = prefix + '<gametxt><!-- 计算过程 --><scene_info>庭院</scene_info>推开门';
    expect(storyPreview(start + '<cha')).toBe('<scene_info>庭院</scene_info>推开门');
    expect(
      storyPreview(start + '</gametxt></recorder_body><summary>摘要</summary>' + update(gain)),
    ).toBe('<scene_info>庭院</scene_info>推开门');
    expect(storyPreview('普通正文<UpdateVar')).toBe('普通正文');
    const panel = '<details><summary>线索</summary>一封信</details>推开门';
    expect(storyPreview('<gametxt>' + panel + '</gametxt><summary>尾注')).toBe(panel);
  });
  it('无正文标签时不显示隐藏区的文本，也不接纳未闭合区域', () => {
    const raw = '<thinking>内部文字</thinking>可见正文' + update(gain);
    expect(settle(initial, raw, normalize).text).toBe('可见正文');
    expect(() => settle(initial, raw + '<example>', normalize)).toThrow('未闭合');
  });
  it('按原文顺序只执行有效补丁，数据中的闭合标签、旧命令和示例不执行', () => {
    const race = '</JSONPatch> _.add("金钱",5) <!-- 示例 --> ' + update(gain);
    const example = update(gain);
    const raw =
      '<think>' +
      example +
      '</think><!-- ' +
      example +
      ' -->' +
      '<example>' +
      example +
      '</example>' +
      '```' +
      example +
      '```' +
      '<gametxt>正文</gametxt>' +
      update(
        '<Analysis>_.add("金钱",2)</Analysis>' +
          block(
            JSON.stringify([
              { op: 'replace', path: '/主角/种族', value: race },
              { op: 'replace', path: '/主角/金钱', value: 5 },
            ]),
          ) +
          gain,
      ) +
      update(gain) +
      '<StatusPlaceHolderImpl/>';
    const result = settle(initial, raw, normalize);
    expect(result.text).toBe('正文');
    expect(result.stat).toEqual({ 主角: { 金钱: 7, 种族: race } });
    expect(result.operations).toHaveLength(4);
  });

  it('只清理 JSONPatch 内容外层的代码围栏，保留字段内的反引号', () => {
    const payload = JSON.stringify([{ op: 'replace', path: '/主角/种族', value: '```文字```' }]);
    const result = settle(initial, update(block('\n```json\n' + payload + '\n```\n')), normalize);
    expect(result.stat.主角).toEqual({ 金钱: 10, 种族: '```文字```' });
  });

  it('区分空更新和缺少更新，空更新不重跑转换', () => {
    const fn = vi.fn(normalize);
    const result = settle(initial, '拒绝。' + update(block('[]')), fn);
    expect(result).toEqual({ stat: initial, text: '拒绝。', warnings: [], operations: [] });
    expect(result.stat).not.toBe(initial);
    expect(fn).not.toHaveBeenCalled();
  });

  it.each([
    ['无块', '没有更新', /缺少/],
    ['仅有说明', update('<Analysis>无</Analysis>'), /缺少/],
    ['缺少外层', gain, /区域/],
    ['截断 JSON', update(block('[{')), /JSON 无效/],
    ['损坏第二块', update(gain + block('[1,')), /第 2 个/],
    ['第二块未闭合', update(gain) + '<UpdateVariable><JSONPatch>[', /第 2 个/],
    ['截断外层', '<UpdateVariable>' + gain, /未闭合/],
    ['对象冒充数组', update(block('{}')), /数组/],
    ['旧协议混用', update(gain + '_.set("金钱", 1)'), /混用/],
    ['两套更新', update(gain) + '<direct_updates>{}</direct_updates>', /混用/],
  ] as const)('%s 时整楼拒收', (_, raw, error) => {
    const fn = vi.fn(normalize);
    expect(() => settle(initial, raw, fn)).toThrow(error);
    expect(fn).not.toHaveBeenCalled();
  });

  it.each([null, [], { path: '/主角' }, { op: 'replace', to: '/主角', value: {} }])(
    '结构损坏时按原卡忽略该块，前后完整块继续执行 %#',
    (invalid) => {
      const broken = block(JSON.stringify([invalid, { op: 'remove', path: '/主角/金钱' }]));
      const result = settle(initial, update(gain + broken + gain), normalize);
      expect(result.stat).toEqual({ 主角: { 金钱: 12, 种族: '' } });
      expect(result.operations).toHaveLength(2);
      expect(result.warnings).toEqual([expect.stringMatching(/第 2 个 JSONPatch .*跳过该块/)]);
    },
  );

  it('未知操作标出序号和路径，不影响前后有效的更新，保留基准', () => {
    const raw = update(gain + block('[{"op":"未知","path":"/主角/金钱"}]') + gain);
    const result = settle(initial, raw, normalize);
    expect(result.warnings).toEqual([expect.stringMatching(/操作 2 .*金钱.*未知.*跳过/)]);
    expect(result.stat).toEqual({ 主角: { 金钱: 12, 种族: '' } });
    expect(result.operations).toHaveLength(3);
    expect(initial.主角.金钱).toBe(10);
  });
});
