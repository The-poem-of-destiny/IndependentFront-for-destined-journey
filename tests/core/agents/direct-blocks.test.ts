/**
 * 直出区块定位与计数（审查 A1，2026-11-25）：思考块或前置文字里提到标签名不再整楼拒收，
 * 计数只认「闭标签向前配最近开标签」的完整块，真截断与多块仍拒收。
 */
import { describe, expect, it } from 'vitest';
import { locateDirectBlocks } from '../../../src/core/agents/direct-blocks';
import { parseDirectOutput } from '../../../src/core/agents/direct-output';
import type { DirectDicePool } from '../../../src/core/agents/direct-dice';

const POOL: DirectDicePool = [{ sides: 20, values: [7] }];
const UPDATES = {
  version: 1,
  world: {},
  time: { delta_time: 5 },
  entities: [],
  state: {},
  effects: [],
  plot: {},
  combat: null,
  diceUsed: [],
};
const BODY = '<maintext>铁匠抬头看了你一眼。</maintext><options>1. 等待\n2. 离开</options>';
const TAIL = `<character_updates>{"characters":[]}</character_updates><direct_updates>${JSON.stringify(UPDATES)}</direct_updates>`;
const VALID = BODY + TAIL;

describe('locateDirectBlocks：只认完整块', () => {
  it('合法输出：一块正文、一块更新', () => {
    const layout = locateDirectBlocks(VALID);
    expect(layout.envelopeOk).toBe(true);
    expect(layout.updatesOpens).toBe(1);
    expect(JSON.parse(layout.updatesInner!)).toEqual(UPDATES);
  });

  it('think / thinking 块里的标签不参与计数', () => {
    const raw = `<think>先写 <maintext> 再写 <direct_updates>{"x":1}</think><thinking><maintext>草稿</maintext></thinking>${VALID}`;
    const layout = locateDirectBlocks(raw);
    expect(layout.envelopeOk).toBe(true);
    expect(layout.updatesOpens).toBe(1);
    expect(layout.text).not.toContain('草稿');
  });

  it('被后一个同名开标签越过的开标签算孤立提及', () => {
    const raw = `我要用 <maintext> 包正文，再用 <direct_updates> 写更新。\n${VALID}`;
    const layout = locateDirectBlocks(raw);
    expect(layout.envelopeOk).toBe(true);
    expect(JSON.parse(layout.updatesInner!)).toEqual(UPDATES);
    // 孤立开标签已从投影文本剔除
    expect(layout.text.match(/<maintext>/g)).toHaveLength(1);
  });

  it('最后一个闭标签之后的未配开标签算截断', () => {
    expect(locateDirectBlocks(`${VALID}<direct_updates>{`).updatesInner).toBeNull();
    expect(locateDirectBlocks(`${VALID}<maintext>续写`).envelopeOk).toBe(false);
  });

  it('两个完整块不算唯一', () => {
    expect(
      locateDirectBlocks(`${VALID}<direct_updates>{}</direct_updates>`).updatesInner,
    ).toBeNull();
    expect(locateDirectBlocks(`${BODY}${VALID}`).envelopeOk).toBe(false);
  });
});

describe('parseDirectOutput：标签提及不再整楼拒收（A1）', () => {
  it('<think> 内提到 <maintext>、<direct_updates>，后接合法输出 → 接纳', () => {
    const raw = `<think>按格式先写 <maintext> 正文，再写 <direct_updates> 更新块，别忘了 </direct_updates>。</think>\n${VALID}`;
    const draft = parseDirectOutput(raw, POOL);
    expect(draft.content).toBe('铁匠抬头看了你一眼。');
    expect(draft.options).toEqual(['等待', '离开']);
    expect(draft.updates.time).toEqual({ delta_time: 5 });
    expect(draft.updatesMissing).toBeUndefined();
    expect(draft.raw).toBe(raw);
  });

  it('无包裹的前置文字提到两个开标签，后接合法输出 → 接纳，正文与 JSON 取真实块', () => {
    const raw = `好的，我先用 <maintext> 写正文（这里不是正文），然后用 <direct_updates> 写更新（这里也不是）。\n${VALID}`;
    const draft = parseDirectOutput(raw, POOL);
    expect(draft.content).toBe('铁匠抬头看了你一眼。');
    expect(draft.updates.time).toEqual({ delta_time: 5 });
    expect(draft.normalized).toBeUndefined();
  });

  it('两个完整 direct_updates 块仍拒收', () => {
    expect(() =>
      parseDirectOutput(
        `${VALID}<direct_updates>${JSON.stringify(UPDATES)}</direct_updates>`,
        POOL,
      ),
    ).toThrow('需要一个完整的 direct_updates 区块');
  });

  it('两个完整 maintext 块仍拒收', () => {
    expect(() => parseDirectOutput(`<maintext>前文</maintext>${VALID}`, POOL)).toThrow(
      '需要一个完整的 maintext（或 gametxt）区块',
    );
  });

  it('真截断（有开无闭）仍拒收', () => {
    expect(() => parseDirectOutput(`${BODY}<direct_updates>{"version":1`, POOL)).toThrow(
      '需要一个完整的 direct_updates 区块',
    );
    expect(() => parseDirectOutput(`<maintext>铁匠抬头看了你一眼。${TAIL}`, POOL)).toThrow(
      '需要一个完整的 maintext（或 gametxt）区块',
    );
  });

  it('前置提及 + 真块截断仍拒收', () => {
    expect(() =>
      parseDirectOutput(`先写 <direct_updates> 更新。\n${BODY}<direct_updates>{"version":1`, POOL),
    ).toThrow('需要一个完整的 direct_updates 区块');
  });

  it('零个开标签仍按 updatesMissing 接纳', () => {
    const draft = parseDirectOutput(
      `${BODY}<character_updates>{"characters":[]}</character_updates>`,
      POOL,
    );
    expect(draft.updatesMissing).toBe(true);
  });

  it('正文内部再写一次 <maintext>：接纳但丢掉前半段（与前置提及结构上无法区分，已接受）', () => {
    const raw = `<maintext>他提起笔，在纸上写下 <maintext> 这个词，又把笔放下。</maintext><options>1. 等待\n2. 离开</options>${TAIL}`;
    const draft = parseDirectOutput(raw, POOL);
    // 闭标签配最近的那个开标签，真正的开标签被当成孤立提及剔除：正文只剩后半段
    expect(draft.content).toBe('这个词，又把笔放下。');
    expect(draft.content).not.toContain('他提起笔');
    expect(draft.updates.time).toEqual({ delta_time: 5 });
    expect(draft.raw).toBe(raw);
  });

  it('整份输出包在闭合的 <think> 内 → 拒收（思考块整块剔除后没有正文）', () => {
    expect(() => parseDirectOutput(`<think>${VALID}</think>`, POOL)).toThrow(
      '需要一个完整的 maintext（或 gametxt）区块',
    );
  });

  it('只在思考块里提到 direct_updates 等同零个开标签', () => {
    const draft = parseDirectOutput(
      `<think>这轮不用写 <direct_updates></direct_updates></think>${BODY}<character_updates>{"characters":[]}</character_updates>`,
      POOL,
    );
    expect(draft.updatesMissing).toBe(true);
    expect(draft.content).toBe('铁匠抬头看了你一眼。');
  });
});

/**
 * 外壳缺失时救回（2026-11-28，分支 fix/direct-envelope-fallback）：零个信封开标签、
 * 且有唯一完整 direct_updates 块时，把正文补回信封；其余形态照旧拒收。形态取自真机样本。
 */
const ENVELOPE_ERROR = '需要一个完整的 maintext（或 gametxt）区块';
const DIRECT_UPDATES_ERROR = '需要一个完整的 direct_updates 区块';
const CLOSE_ONLY_NOTE = '<maintext>：缺少开标签，已按闭标签之前的内容接纳为正文';
const BARE_NOTE = 'maintext：缺少正文外壳，已按首个结构区块之前的内容接纳为正文';
const OPTIONS = '<options>\n1. 等待\n2. 离开\n</options>';
const CHARS = '<character_updates>\n{"characters":[]}\n</character_updates>';
const FULL_UPDATES = `<direct_updates>\n${JSON.stringify(UPDATES)}\n</direct_updates>`;
const STRUCT = `${OPTIONS}\n\n${CHARS}\n\n${FULL_UPDATES}`;
const BARE_BODY = [
  '商队离开艾瑟嘉德城郊时，天色已暗。',
  '<beat/>',
  '护卫们在车旁点起火把。',
  '<!-- actionSheet:',
  '[DECL] 压制<user>一方｜只填数据，不推演',
  '-->',
  '<action_info>',
  '{战前资源推演}',
  '| 项 | 值 |',
  '</action_info>',
  '<item_info>',
  '| 物品 | 数量 |',
  '</item_info>',
  '<event_trigger name="夜袭"/>',
  '钢铁的冷光在林间闪动。',
  '',
].join('\n');

/** 救回后的投影文本能被再次定位为正常信封，且不再标记救回（幂等） */
function expectIdempotent(raw: string, kind: 'close-only' | 'bare'): void {
  const layout = locateDirectBlocks(raw);
  expect(layout.envelopeOk).toBe(true);
  expect(layout.envelopeRescue).toBe(kind);
  const again = locateDirectBlocks(layout.text);
  expect(again.envelopeOk).toBe(true);
  expect(again.envelopeRescue).toBeUndefined();
}

describe('外壳缺失时救回：正例', () => {
  it('A：只有 </maintext> → 按闭标签之前的内容接纳（close-only）', () => {
    const raw = `“铛！铛！——笃！”\n\n车底传出三记闷响。\n<beat/>\n马车停了下来。\n<event_trigger name="初抵王都"/>\n</maintext>\n\n${STRUCT}`;
    const draft = parseDirectOutput(raw, POOL);
    expect(draft.content).toContain('车底传出三记闷响。');
    expect(draft.content).toContain('马车停了下来。');
    expect(draft.content).not.toContain('</maintext>');
    expect(draft.content).not.toContain('event_trigger');
    expect(draft.options).toEqual(['等待', '离开']);
    expect(draft.normalized).toEqual([CLOSE_ONLY_NOTE]);
    expect(draft.updates.time).toEqual({ delta_time: 5 });
    expect(draft.raw).toBe(raw);
    expectIdempotent(raw, 'close-only');
  });

  it('A 的 gametxt 版：记录里写实际标签名', () => {
    const raw = `车底传出三记闷响。\n</gametxt>\n${STRUCT}`;
    const draft = parseDirectOutput(raw, POOL);
    expect(draft.content).toBe('车底传出三记闷响。');
    expect(draft.options).toEqual(['等待', '离开']);
    expect(draft.normalized).toEqual(['<gametxt>：缺少开标签，已按闭标签之前的内容接纳为正文']);
    expectIdempotent(raw, 'close-only');
  });

  it('B：全裸正文 → 按首个结构区块之前的内容接纳（bare），面板与注释保留', () => {
    const raw = `${BARE_BODY}${STRUCT}`;
    const draft = parseDirectOutput(raw, POOL);
    expect(draft.content).toContain('商队离开艾瑟嘉德城郊时');
    expect(draft.content).toContain('钢铁的冷光在林间闪动。');
    expect(draft.content).toContain('<!-- actionSheet:');
    expect(draft.content).toContain('<user>');
    expect(draft.content).toContain('<action_info>');
    expect(draft.content).toContain('<item_info>');
    expect(draft.content).not.toContain('event_trigger');
    expect(draft.content).not.toContain('<beat');
    expect(draft.stage?.breaks.length).toBeGreaterThan(0);
    expect(draft.options).toEqual(['等待', '离开']);
    expect(draft.normalized).toEqual([BARE_NOTE]);
    expect(draft.raw).toBe(raw);
    expectIdempotent(raw, 'bare');
  });

  it('B 在 stateProtocol tree + 空补丁下同样接纳', () => {
    const raw = `${BARE_BODY}${OPTIONS}\n${CHARS}\n<direct_updates>{"version":2,"patch":[]}</direct_updates>`;
    const draft = parseDirectOutput(raw, POOL, { stateProtocol: 'tree' });
    expect(draft.content).toContain('钢铁的冷光在林间闪动。');
    expect(draft.options).toEqual(['等待', '离开']);
    expect(draft.normalized).toEqual([BARE_NOTE]);
    expectIdempotent(raw, 'bare');
  });

  it('C：<thinking>（内含 <maintext> 与 <direct_updates> 提及）后紧跟裸正文', () => {
    const raw = `<thinking>\nStep 5: 输出结构终检\n- thinking -> maintext -> options -> direct_updates.\n先写 <maintext> 再写 <direct_updates>。\n</thinking>莱恩扯过一条毯子。\n<beat/>\n火堆噼啪作响。\n${STRUCT}`;
    const draft = parseDirectOutput(raw, POOL);
    expect(draft.content).toContain('莱恩扯过一条毯子。');
    expect(draft.content).toContain('火堆噼啪作响。');
    expect(draft.content).not.toContain('Step 5');
    expect(draft.options).toEqual(['等待', '离开']);
    expect(draft.normalized).toEqual([BARE_NOTE]);
    expectIdempotent(raw, 'bare');
  });

  it('</direct_updates> 之后的尾巴不进正文', () => {
    const raw = `<think>想一想</think>莱恩扯过一条毯子。\n${STRUCT}\n以上就是本轮输出。`;
    const draft = parseDirectOutput(raw, POOL);
    expect(draft.content).toBe('莱恩扯过一条毯子。');
    expect(draft.options).toEqual(['等待', '离开']);
    expect(draft.normalized).toEqual([BARE_NOTE]);
    expectIdempotent(raw, 'bare');
  });

  it('A 在 stateProtocol tree + 空补丁下同样接纳', () => {
    const raw = `车底传出三记闷响。\n</maintext>\n${OPTIONS}\n${CHARS}\n<direct_updates>{"version":2,"patch":[]}</direct_updates>`;
    const draft = parseDirectOutput(raw, POOL, { stateProtocol: 'tree' });
    expect(draft.content).toBe('车底传出三记闷响。');
    expect(draft.options).toEqual(['等待', '离开']);
    expect(draft.normalized).toEqual([CLOSE_ONLY_NOTE]);
    expectIdempotent(raw, 'close-only');
  });

  it('整份输出包在代码围栏里：围栏首行不进正文，末尾围栏也不进', () => {
    const raw = '```xml\n莱恩扯过一条毯子。\n' + STRUCT + '\n```';
    const draft = parseDirectOutput(raw, POOL);
    expect(draft.content).toBe('莱恩扯过一条毯子。');
    expect(draft.options).toEqual(['等待', '离开']);
    expect(draft.normalized).toEqual([BARE_NOTE]);
    expectIdempotent(raw, 'bare');
    const closeOnly = '```\n车底传出三记闷响。\n</maintext>\n' + STRUCT + '\n```';
    expect(parseDirectOutput(closeOnly, POOL).content).toBe('车底传出三记闷响。');
    expectIdempotent(closeOnly, 'close-only');
  });

  it('代码围栏首行之后紧跟思考块：围栏行不算思考块之前的正文', () => {
    const raw = '```xml\n<thinking>想一想</thinking>莱恩扯过一条毯子。\n' + STRUCT + '\n```';
    const draft = parseDirectOutput(raw, POOL);
    expect(draft.content).toBe('莱恩扯过一条毯子。');
    expectIdempotent(raw, 'bare');
  });

  it('CRLF 换行的样本同样救回', () => {
    const bare = `${BARE_BODY}${STRUCT}`.replace(/\n/g, '\r\n');
    const draft = parseDirectOutput(bare, POOL);
    expect(draft.content).toContain('钢铁的冷光在林间闪动。');
    expect(draft.options).toEqual(['等待', '离开']);
    expect(draft.normalized).toEqual([BARE_NOTE]);
    expect(draft.raw).toBe(bare);
    expectIdempotent(bare, 'bare');
    const closeOnly = `车底传出三记闷响。\n</maintext>\n${STRUCT}`.replace(/\n/g, '\r\n');
    const closeDraft = parseDirectOutput(closeOnly, POOL);
    expect(closeDraft.content).toBe('车底传出三记闷响。');
    expect(closeDraft.options).toEqual(['等待', '离开']);
    expect(closeDraft.normalized).toEqual([CLOSE_ONLY_NOTE]);
    expectIdempotent(closeOnly, 'close-only');
  });
});

describe('外壳缺失时救回：反例（仍拒收）', () => {
  it('截断的裸正文（没有 options / direct_updates）', () => {
    expect(() => parseDirectOutput('商队离开艾瑟嘉德城郊时，天色', POOL)).toThrow(ENVELOPE_ERROR);
  });

  it('裸正文 + options + character_updates，但零个 direct_updates', () => {
    expect(() => parseDirectOutput(`铁匠抬头看了你一眼。${OPTIONS}${CHARS}`, POOL)).toThrow(
      ENVELOPE_ERROR,
    );
  });

  it('裸正文 + 完整结构块之后又写 <maintext>（A1 截断规则）', () => {
    expect(() => parseDirectOutput(`铁匠抬头。${STRUCT}<maintext>续写`, POOL)).toThrow(
      ENVELOPE_ERROR,
    );
  });

  it('前言提到 <maintext> + 裸正文 + 完整结构块', () => {
    expect(() =>
      parseDirectOutput(`我会用 <maintext> 包正文。\n铁匠抬头。${STRUCT}`, POOL),
    ).toThrow(ENVELOPE_ERROR);
  });

  it('两个 </maintext>', () => {
    expect(() => parseDirectOutput(`前半</maintext>后半</maintext>${STRUCT}`, POOL)).toThrow(
      ENVELOPE_ERROR,
    );
  });

  it('</maintext> 排在 <options> 块之后', () => {
    expect(() =>
      parseDirectOutput(`铁匠抬头。${OPTIONS}</maintext>${CHARS}${FULL_UPDATES}`, POOL),
    ).toThrow(ENVELOPE_ERROR);
  });

  it('未闭合的 <thinking> + 裸正文', () => {
    expect(() => parseDirectOutput(`<thinking>想一想\n铁匠抬头。${STRUCT}`, POOL)).toThrow(
      ENVELOPE_ERROR,
    );
  });

  it('只有结构块，没有正文', () => {
    expect(() => parseDirectOutput(`  \n${STRUCT}`, POOL)).toThrow(ENVELOPE_ERROR);
    expect(() => parseDirectOutput(`<think>想一想</think>\n${STRUCT}`, POOL)).toThrow(
      ENVELOPE_ERROR,
    );
  });

  it('裸正文 + direct_updates 有开无闭', () => {
    expect(() =>
      parseDirectOutput(`铁匠抬头。${OPTIONS}${CHARS}<direct_updates>{"version":1`, POOL),
    ).toThrow(DIRECT_UPDATES_ERROR);
  });

  it('裸正文 + 两个完整 direct_updates', () => {
    expect(() =>
      parseDirectOutput(`铁匠抬头。${OPTIONS}${CHARS}${FULL_UPDATES}${FULL_UPDATES}`, POOL),
    ).toThrow(DIRECT_UPDATES_ERROR);
  });

  it('bare：正文候选里提到 <options>（下游会按它截断正文）', () => {
    expect(() =>
      parseDirectOutput(
        `输出顺序：正文 -> <options> -> 更新。\n\n莱恩扯过一条毯子。\n${STRUCT}`,
        POOL,
      ),
    ).toThrow(ENVELOPE_ERROR);
  });

  it('close-only：正文候选里提到 </options>', () => {
    expect(() =>
      parseDirectOutput(
        `先写正文再写 </options>。\n车底传出三记闷响。\n</maintext>\n${STRUCT}`,
        POOL,
      ),
    ).toThrow(ENVELOPE_ERROR);
  });

  it('正文候选里提到 <character_updates>', () => {
    expect(() =>
      parseDirectOutput(`别忘了 <character_updates>。\n莱恩扯过一条毯子。\n${STRUCT}`, POOL),
    ).toThrow(ENVELOPE_ERROR);
  });

  it('闭标签缺 >（</maintext 后直接接 <options>）', () => {
    const raw = `车底传出三记闷响。\n</maintext\n${STRUCT}`;
    expect(locateDirectBlocks(raw).envelopeOk).toBe(false);
    expect(() => parseDirectOutput(raw, POOL)).toThrow(ENVELOPE_ERROR);
  });

  it('P3-11: 有开标签但闭标签缺 >（行尾截断或后接结构块）不视作完整块，不把 </maintext 漏入正文', () => {
    const eofTruncated = `<maintext>铁匠抬头看了你一眼。</maintext`;
    expect(locateDirectBlocks(eofTruncated).envelopeOk).toBe(false);
    expect(() => parseDirectOutput(eofTruncated, POOL)).toThrow(ENVELOPE_ERROR);

    const brokenClose = `<maintext>铁匠抬头看了你一眼。</maintext\n${STRUCT}`;
    expect(locateDirectBlocks(brokenClose).envelopeOk).toBe(false);
    expect(() => parseDirectOutput(brokenClose, POOL)).toThrow(ENVELOPE_ERROR);

    const brokenUpdates = `${BODY}${CHARS}<direct_updates>${JSON.stringify(UPDATES)}</direct_updates`;
    expect(locateDirectBlocks(brokenUpdates).updatesInner).toBeNull();
    expect(() => parseDirectOutput(brokenUpdates, POOL)).toThrow(DIRECT_UPDATES_ERROR);
  });

  it('思考块之前还有文字（前言或正文中段夹一个思考块）', () => {
    expect(() => parseDirectOutput(`第一段。<think>x</think>第二段。\n${STRUCT}`, POOL)).toThrow(
      ENVELOPE_ERROR,
    );
    expect(() =>
      parseDirectOutput(
        `好的，下面开始。\n<think>想一想</think>莱恩扯过一条毯子。\n${STRUCT}`,
        POOL,
      ),
    ).toThrow(ENVELOPE_ERROR);
  });

  it('裸正文 + direct_updates 内是坏 JSON', () => {
    expect(() =>
      parseDirectOutput(`铁匠抬头。${OPTIONS}${CHARS}<direct_updates>{坏</direct_updates>`, POOL),
    ).toThrow('不是合法 JSON');
  });
});
