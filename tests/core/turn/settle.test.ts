import { describe, expect, it, vi } from 'vitest';
import {
  discussionText,
  editedReply,
  floorDisplayMarkers,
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

describe('楼层显示标记', () => {
  const slot = '<StatusPlaceHolderImpl/>';
  const hook = '<!--OPEN_PANEL-->';
  const patch = update(block('[]'));
  it('从接纳的正文和独立尾段投影原标记，不改变结算、历史或编辑结果', () => {
    const raw =
      '<recorder_output><recorder_thinking><gametxt>样例</gametxt>' +
      slot +
      '</recorder_thinking><recorder_body><tp>夜</tp><GameTxt>甲' +
      hook +
      '乙</GameTxt></recorder_body><recorder_after_format>' +
      patch +
      '<summary>摘要</summary>' +
      slot +
      '</recorder_after_format></recorder_output>';
    const saved = settle(initial, raw, normalize);
    expect(saved.text).toBe('甲乙');
    expect(floorDisplayMarkers(raw, saved.text)).toEqual({
      text: '甲' + hook + '乙' + slot,
      envelope: { open: '<GameTxt>', close: '</GameTxt>' },
    });
    expect(editedReply(raw).text).toBe('甲乙');
    expect(historyText(raw)).not.toContain(hook);
    expect(storyPreview(raw)).toBe('甲乙');
  });

  it('补丁、思考、代码示例、注释、选项和摘要内的标记不触发，也不构造原文缺失的外壳', () => {
    const fake = '<gametxt>假</gametxt>' + slot + hook;
    const raw =
      '<think>' +
      fake +
      '</think><example>' +
      fake +
      '</example>甲' +
      slot +
      '乙' +
      update(block(JSON.stringify([{ op: 'replace', path: '/主角/名字', value: fake }])));
    expect(floorDisplayMarkers(raw, '甲乙')).toEqual({ text: '甲' + slot + '乙' });
    const plain =
      '<!--' +
      slot +
      '--><gametxt>正文</gametxt><summary>' +
      slot +
      hook +
      '</summary><options>' +
      slot +
      '</options>' +
      patch;
    expect(floorDisplayMarkers(plain, '正文')).toEqual({
      text: '正文',
      envelope: { open: '<gametxt>', close: '</gametxt>' },
    });
    expect(floorDisplayMarkers('甲乙' + patch, '甲乙')).toEqual({ text: '甲乙' });
    expect(floorDisplayMarkers(raw, '改写')).toBeUndefined();
    expect(floorDisplayMarkers('<think>' + slot + patch, '正文')).toBeUndefined();
  });
});

describe('原卡更新区域', () => {
  it('背景行保留在可编辑正文中，不能单独充当正文、混入回传历史或干预变量更新', () => {
    const marker = '<bg location="城 > 河港 > 旅馆" type="旅馆客房" tags="临河,室内"/>';
    const body = marker + '\n一盏油灯亮着。';
    const raw = '<gametxt>\n' + body + '</gametxt>' + update(gain);
    expect(editedReply(raw).text).toBe(body);
    expect(storyPreview(raw)).toBe(body);
    expect(settle(initial, raw, normalize)).toMatchObject({
      text: body,
      stat: { 主角: { 金钱: 11 } },
    });
    expect(historyText(raw)).toBe('<gametxt>\n一盏油灯亮着。</gametxt>');
    expect(() => editedReply('<gametxt><beat/>' + marker + '</gametxt>' + update(gain))).toThrow(
      '缺少正文',
    );
  });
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
  it.each([
    '`<recorder_output>` → `<recorder_thinking>` + `<recorder_body>`',
    '```xml\n<recorder_thinking>\n<gametxt>样例</gametxt>\n```',
    '<!-- <recorder_thinking> -->',
    '格式核对：<recorder_output><recorder_thinking><recorder_body><tp><gametxt><recorder_after_format><character_updates><UpdateVariable><summary>',
    '格式核对：<RECORDER_OUTPUT> → <RECORDER_THINKING> + <RECORDER_BODY> <gametxt> <RECORDER_AFTER_FORMAT>',
    '格式核对：<recorder_output>包裹<recorder_thinking>、<recorder_body>与<recorder_after_format>。',
    '格式核对：<recorder_thinking> 后是 <recorder_body>。',
  ])('自检区内的格式示例不改变外层边界：%s', (sample) => {
    const prefix = '<recorder_output><recorder_thinking>' + sample + update(gain);
    const body = '<recorder_body><gametxt>出发。</gametxt></recorder_body>';
    const receipt = '<event_trigger name="启程"/>';
    const raw =
      prefix + '</recorder_thinking>' + body + receipt + update(gain) + '</recorder_output>';
    expect(discussionText('前文<recorder_thinking>自检' + sample.slice(0, -1))).toBe('前文');
    expect(storyPreview(prefix, true)).toBe('');
    expect(storyPreview(raw, true)).toBe('出发。');
    expect(historyText(raw)).toBe('<recorder_output>' + body + '</recorder_output>');
    expect(floorResponseMetadata(raw, 'event_trigger')).toBe(receipt);
    expect(editedReply(raw)).toEqual({ text: '出发。', choices: [] });
    expect(settle(initial, raw, normalize)).toMatchObject({
      text: '出发。',
      operations: [{ op: 'delta', path: '/主角/金钱', value: 1 }],
      stat: { 主角: { 金钱: 11 } },
    });
  });
  it('反引号跨过真实嵌套时，保留外层自检并只执行正文后的更新', () => {
    const nested =
      '<think>字符 `<think>字符 `</think>内部<event_trigger name="示例"/>' + update(gain);
    const story = '<gametxt>出发。</gametxt>';
    const raw = nested + '</think>' + story + update(gain);
    for (let i = 1; i <= nested.length; i++) expect(storyPreview(nested.slice(0, i))).toBe('');
    expect(storyPreview(raw)).toBe('出发。');
    expect(historyText(raw)).toBe(story);
    expect(floorResponseMetadata(raw, 'event_trigger')).toBe('');
    expect(settle(initial, raw, normalize).stat).toHaveProperty('主角.金钱', 11);
  });
  it('普通思考区的孤立反引号不能借用正文里的行内代码', () => {
    const body = '<gametxt>查看 `field`。</gametxt>';
    const raw = '<think>字符 `</think>' + body + update(gain);
    expect(storyPreview(raw)).toBe('查看 `field`。');
    expect(historyText(raw)).toBe(body);
    expect(settle(initial, raw, normalize).stat).toHaveProperty('主角.金钱', 11);
  });
  it('自检内嵌的独立回复不能提前关闭外层，样例不得写入历史、回执或变量', () => {
    const open = '<recorder_output><recorder_thinking>';
    const end = '</recorder_output>';
    const sample =
      open +
      '示例 ' +
      open +
      '看 <recorder_body></recorder_thinking>' +
      '<recorder_body><gametxt>样例</gametxt></recorder_body><event_trigger name="示例"/>' +
      update(gain) +
      end;
    const validate = vi.fn(normalize);
    for (const bad of [sample, sample + '自检备注' + end]) {
      expect(storyPreview(bad, true)).toBe('');
      expect(floorResponseMetadata(bad, 'event_trigger')).toBe('');
      expect(() => historyText(bad)).toThrow('未闭合');
      expect(() => settle(initial, bad, validate)).toThrow('未闭合');
    }
    expect(validate).not.toHaveBeenCalled();
    const body = '<recorder_body><gametxt>出发。</gametxt></recorder_body>';
    const raw = sample + '备注</recorder_thinking>' + body + update(gain) + end;
    expect(storyPreview(raw, true)).toBe('出发。');
    expect(historyText(raw)).toBe('<recorder_output>' + body + end);
    expect(floorResponseMetadata(raw, 'event_trigger')).toBe('');
    expect(settle(initial, raw, normalize).stat).toHaveProperty('主角.金钱', 11);
  });
  it('自检提纲后的正文用外框标签收尾时，等完整后置区到齐再使用最外层边界', () => {
    const prefix =
      '<recorder_output><recorder_thinking>核对 <recorder_output>包含<recorder_thinking>、' +
      '<recorder_body>(<tp>和<gametxt>)与<recorder_after_format>。' +
      update(gain) +
      '</recorder_thinking>';
    const body = '<recorder_body><gametxt>守住苗圃</gametxt></recorder_output>';
    const receipt = '<event_trigger name="巡查"/>';
    const partial = prefix + body + '<recorder_after_format>' + receipt + update(gain);
    expect(storyPreview(prefix + body, true)).toBe('');
    expect(storyPreview(partial, true)).toBe('');
    expect(() => settle(initial, partial, normalize)).toThrow('未闭合');
    const raw = partial + '</recorder_after_format></recorder_output>';
    expect(storyPreview(raw, true)).toBe('守住苗圃');
    expect(floorResponseMetadata(raw, 'event_trigger')).toBe(receipt);
    expect(settle(initial, raw, normalize)).toMatchObject({
      text: '守住苗圃',
      operations: [{ op: 'delta', path: '/主角/金钱', value: 1 }],
      stat: { 主角: { 金钱: 11 } },
    });
    expect(() => settle(initial, raw.replace('</gametxt>', ''), normalize)).toThrow();
    expect(() => settle(initial, raw.replace('</recorder_after_format>', ''), normalize)).toThrow();
  });
  it('无引号提纲必须等到外框闭合，不能把嵌套示例当作已经收完的回复', () => {
    const prefix =
      '<recorder_output><recorder_thinking><recorder_thinking>看 <recorder_body> 示例</recorder_thinking>';
    const sample =
      '<recorder_body><gametxt>样例</gametxt></recorder_body>' +
      update(gain) +
      '<event_trigger name="样例"/>';
    const partial = prefix + sample;
    const validate = vi.fn(normalize);
    expect(() => settle(initial, partial, validate)).toThrow('未闭合');
    expect(validate).not.toHaveBeenCalled();
    expect(floorResponseMetadata(partial, 'event_trigger')).toBe('');
    for (let i = prefix.length; i <= partial.length; i++)
      expect(storyPreview(partial.slice(0, i), true)).toBe('');
    const raw =
      partial +
      '</recorder_thinking><recorder_body><gametxt>出发</gametxt></recorder_body>' +
      update(gain) +
      '</recorder_output>';
    expect(storyPreview(raw, true)).toBe('出发');
    expect(floorResponseMetadata(raw, 'event_trigger')).toBe('');
    expect(settle(initial, raw, normalize).stat).toHaveProperty('主角.金钱', 11);
  });
  it.each(['正文', '补丁'])('自检内孤立反引号不借用实际%s里的反引号', (where) => {
    const body = where === '正文' ? '核对 `field`' : '出发';
    const race = where === '补丁' ? '甲`乙' : '人类';
    const patch = block(JSON.stringify([{ op: 'replace', path: '/主角/种族', value: race }]));
    const raw =
      '<recorder_output><recorder_thinking>字符 `</recorder_thinking>' +
      '<recorder_body><gametxt>' +
      body +
      '</gametxt></recorder_body>' +
      update(patch) +
      '</recorder_output>';
    expect(storyPreview(raw, true)).toBe(body);
    expect(settle(initial, raw, normalize)).toMatchObject({
      text: body,
      stat: { 主角: { 种族: race } },
    });
  });
  it('自带闭标签的提纲仍按嵌套处理，后续自检不能泄露或参与结算', () => {
    const outline =
      '<recorder_output><recorder_thinking><recorder_body><tp><gametxt><recorder_after_format>';
    const receipt = '<event_trigger name="示例"/>';
    const hidden =
      '<recorder_thinking>' + outline + '</recorder_thinking>内部' + receipt + update(gain);
    const body = '<recorder_body><gametxt>真实</gametxt></recorder_body>';
    const raw = hidden + '</recorder_thinking>' + body + update(gain);
    expect(discussionText(hidden)).toBe('');
    expect(historyText(raw)).toBe(body);
    expect(floorResponseMetadata(raw, 'event_trigger')).toBe('');
    expect(settle(initial, raw, normalize).stat).toHaveProperty('主角.金钱', 11);
  });
  it('自检内缺失真实闭标签时，单独成行的嵌套区不能借用正文作为外层边界', () => {
    const nested = '<recorder_thinking>检查\n<recorder_thinking>\n内部\n</recorder_thinking>';
    const raw = nested + '<recorder_body><gametxt>示例</gametxt></recorder_body>' + update(gain);
    expect(storyPreview(raw, true)).toBe('');
    expect(() => settle(initial, raw, normalize)).toThrow('未闭合');
  });
  it('示例里的闭标签不会提前结束自检区，真实嵌套仍逐层闭合', () => {
    const fake = '<gametxt>示例</gametxt>' + update(gain) + '<event_trigger name="示例"/>';
    const hidden =
      '<recorder_thinking>`</recorder_thinking>`' +
      fake +
      '<recorder_thinking>内层</recorder_thinking>' +
      fake;
    const end = '</recorder_thinking><gametxt>正文</gametxt>' + update(gain);
    expect(storyPreview(hidden)).toBe('');
    expect(discussionText(hidden + '</recorder_thinking>回答')).toBe('回答');
    expect(floorResponseMetadata(hidden + end, 'event_trigger')).toBe('');
    expect(() => settle(initial, hidden, normalize)).toThrow('未闭合');
    expect(settle(initial, hidden + end, normalize).stat).toHaveProperty('主角.金钱', 11);
  });
  it('格式自检提纲缺少真实闭合时，不能执行提纲里的示例回复', () => {
    const outline =
      '<recorder_thinking><recorder_output><recorder_thinking><recorder_body><tp><gametxt><recorder_after_format>';
    const fake = '<gametxt>示例</gametxt>' + update(gain);
    const validate = vi.fn(normalize);
    expect(storyPreview(outline + fake, true)).toBe('');
    expect(() => settle(initial, outline + fake, validate)).toThrow('未闭合');
    expect(validate).not.toHaveBeenCalled();
    const nested =
      '<recorder_thinking><recorder_output><recorder_thinking><recorder_body>' +
      fake +
      '</recorder_body></recorder_thinking>';
    expect(() => settle(initial, nested + fake, validate)).toThrow('未闭合');
  });
  it('代码片段和变量分析里的孤立反引号不会跨区吞掉独立更新', () => {
    for (const sample of [
      '<code>字符 `</code>',
      '<pre>字符 `</pre>',
      '<Analysis>字符 `</Analysis>',
    ]) {
      const part = update(sample + gain);
      expect(historyText('出发。' + part)).toBe('出发。');
      expect(settle(initial, '出发。' + part + part, normalize).stat).toHaveProperty(
        '主角.金钱',
        12,
      );
      expect(
        settle(initial, '出发。' + sample + update(gain) + sample + update(gain), normalize).stat,
      ).toHaveProperty('主角.金钱', 12);
    }
  });
  it('自检内的反引号跨过两个区块时不能静默丢弃中间的更新', () => {
    const thought = '<recorder_thinking>字符 `</recorder_thinking>';
    const raw = '出发。' + thought + update(gain) + thought + update(gain);
    const validate = vi.fn(normalize);
    expect(() => settle(initial, raw, validate)).toThrow('跨越');
    expect(validate).not.toHaveBeenCalled();
    expect(storyPreview(raw)).toBe('出发。');
  });
  it.each([
    ['<!--', '-->'],
    ['`', '`'],
    ['```', '```'],
  ])('流式自检示例 %s 中的伪闭合不能提前生效', (start, end) => {
    const prefix = '<think>' + start + '</think><gametxt>样例</gametxt>' + update(gain) + end;
    for (let i = 1; i <= prefix.length; i++)
      expect(storyPreview(prefix.slice(0, i), true)).toBe('');
    expect(() => settle(initial, prefix, normalize)).toThrow();
    const raw = prefix + '</think><gametxt>出发</gametxt>' + update(gain);
    expect(storyPreview(raw, true)).toBe('出发');
    expect(settle(initial, raw, normalize).stat).toHaveProperty('主角.金钱', 11);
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
