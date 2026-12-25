import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { buildStartLoadout } from '@engine/content/start-loadout';
import { sanitizeCustomCatalogItem } from '@engine/content/start-custom-entries';
import { applyLocalAction } from '@engine/turn/actions';
import { equipPlan, equipmentBonus, unequipPlan } from '@engine/turn/actions/inventory';
import { rentPlan, travelPlan } from '@engine/turn/actions/world';
import { changesBetween } from '@engine/turn/changes';
import { assertQuestDeliveries } from '@engine/turn/delivery';
import { floorNotices } from '@engine/turn/floor-notices';
import { FloorStore, type FloorData } from '@engine/turn/floor-store';
import { OutputDocument, type OutputTool } from '@engine/turn/output-tool';
import { applyPatches } from '@engine/turn/patch';
import { providerMessages } from '@engine/turn/provider-messages';
import type { ReplayRules } from '@engine/turn/replay';
import { TurnSession } from '@engine/turn/session';
import { settle } from '@engine/turn/settle';
import { buildStartingStat } from '@engine/turn/starting-stat';
import { createDefaultCharacterState } from '@engine/types/types';

function baseRules(overrides: Partial<ReplayRules> = {}): ReplayRules {
  return {
    initial: {},
    opening: '',
    contentId: 'v3-fix',
    plan: { version: '1' },
    normalize: structuredClone,
    apply: (stat, _prev, runtime) => ({ stat, runtime, warnings: [] }),
    ...overrides,
  };
}

describe('P1-5 & P3-7：穿脱装备 _隐藏:false 兼容与上限词条空白/句号', () => {
  it('已穿戴装备带 _隐藏:false 时，无论背包有无同名堆叠都能正常卸下并通过校验', () => {
    const normalizeWithHidden = (stat: Record<string, unknown>) => {
      const copy = structuredClone(stat) as {
        主角: {
          背包: Record<string, Record<string, unknown>>;
          装备: Record<string, Record<string, unknown>>;
        };
      };
      for (const item of Object.values(copy.主角.背包)) item._隐藏 ??= false;
      for (const item of Object.values(copy.主角.装备)) item._隐藏 ??= false;
      return copy;
    };
    const rules = baseRules({ normalize: normalizeWithHidden });
    const makeParent = (bag: Record<string, unknown>): FloorData => ({
      stat: {
        主角: {
          生命值: { 当前: 100, 上限: { _基础: 100, 额外: 10 } },
          状态效果: {},
          装备: {
            银戒: {
              位置: '饰品',
              类型: '戒指',
              效果: { 护佑: ' 生命值上限+10。 ' },
              _隐藏: false,
            },
          },
          背包: bag,
        },
      },
      runtime: { messageId: 2 },
      text: '',
      input: '',
      raw: '',
      operations: [],
      contentId: 'v3-fix',
    });

    const unequippedNoStack = applyLocalAction(
      rules,
      makeParent({}),
      { kind: 'unequip', name: '银戒' },
      1,
    );
    expect(unequippedNoStack.stat).toMatchObject({
      主角: {
        生命值: { 上限: { 额外: 0 } },
        装备: {},
        背包: { 银戒: { 数量: 1, _隐藏: false } },
      },
    });

    // 再穿回装备区，Schema 对 /主角/装备/ 补 _隐藏:false 时 verify 也应放行
    const reEquipped = applyLocalAction(
      rules,
      unequippedNoStack,
      { kind: 'equip', name: '银戒', slot: '饰品' },
      2,
    );
    expect(reEquipped.stat).toMatchObject({
      主角: {
        生命值: { 上限: { 额外: 10 } },
        装备: { 银戒: { 位置: '饰品', _隐藏: false } },
        背包: {},
      },
    });

    // 背包已有同名堆叠时卸下也不报属性不一致
    const stackedPlan = unequipPlan(
      makeParent({
        银戒: {
          数量: 2,
          类型: '戒指',
          效果: { 护佑: ' 生命值上限+10。 ' },
          _隐藏: false,
        },
      }).stat.主角 as Record<string, unknown>,
      '银戒',
    );
    expect(stackedPlan.operations).toContainEqual({
      op: 'replace',
      path: '/主角/背包/银戒/数量',
      value: 3,
    });
  });

  it('equipmentBonus 允许首尾空白和句末中文句号，仍拒绝条件词条', () => {
    expect(equipmentBonus('护佑', ' 生命值上限+10。 ')).toBeTruthy();
    expect(equipmentBonus(' 体力值上限 ', ' -5。')).toBeTruthy();
    expect(equipmentBonus('濒死时', '生命值上限+10。')).toBeNull();
  });
});

describe('P1-6：clock 兼容非「…纪元」后缀和空纪元名', () => {
  const geo = {
    places: [
      { id: 'a', name: '甲城' },
      { id: 'b', name: '乙城' },
    ],
    edges: [{ from: 'a', to: 'b', segments: [{ days: 2, transport: '步行' }] }],
  };

  it.each(['元年', '星历', ''])('纪元名 %j 建档后可执行旅行与收租', (era) => {
    const char = createDefaultCharacterState({ type: 'player', name: '旅人', location: '甲城' });
    const stat = buildStartingStat(
      baseRules({ initial: { 世界: { 时间: '', 地点: '' } } }),
      char,
      0,
      { era },
    );
    const travel = travelPlan(stat, geo, 0, 'a', 'b');
    expect(travel.operations).toContainEqual({
      op: 'replace',
      path: '/世界/时间',
      value: `${era}488年-1月-3日-星期二-08:00`,
    });

    (stat.主角 as Record<string, unknown>).资产 = {
      店铺: { 结算: '固定日租金: 10Z|上次结算日: 0487-12-31', 标签: [] },
    };
    const rent = rentPlan(stat, '店铺');
    expect(rent.operations).toContainEqual({ op: 'replace', path: '/主角/金钱', value: 10 });
  });
});

describe('P1-7、P1-8、P2-13：OutputDocument 流式大括号配平、同片提前闭合与 Gemini 结束帧', () => {
  const tool: OutputTool = {
    name: 'return_note',
    description: '返回便笺',
    field: 'note',
    fieldDescription: '正文',
    until: '</end>',
    bodyStarts: ['<main>', '<page>'],
  };

  it('同 index 重复 fn.name 的末尾空参帧与嵌套额外尾字段均不误判为多次调用', () => {
    const chunks: string[] = [];
    const doc = new OutputDocument(tool, (s) => chunks.push(s));
    doc.accept(
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, function: { name: tool.name, arguments: '{"note":"<main>甲</end>"' } },
              ],
            },
          },
        ],
      },
      'openai-chat',
    );
    doc.accept(
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, function: { name: tool.name, arguments: ',"meta":{"a":1}' } },
              ],
            },
          },
        ],
      },
      'openai-chat',
    );
    doc.accept(
      {
        choices: [
          { delta: { tool_calls: [{ index: 0, function: { name: tool.name, arguments: '}' } }] } },
        ],
      },
      'openai-chat',
    );
    doc.accept(
      {
        choices: [
          {
            delta: { tool_calls: [{ index: 0, function: { name: tool.name, arguments: '' } }] },
            finish_reason: 'tool_calls',
          },
        ],
      },
      'openai-chat',
    );
    doc.finish();
    expect(doc.text).toBe('<main>甲</end>');
    expect(chunks.join('')).toBe('<main>甲</end>');
  });

  it('完整调用后收到真正的新参数或不同函数名仍拒收为多次工具调用', () => {
    const doc = new OutputDocument(tool, () => {});
    doc.accept(
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, function: { name: tool.name, arguments: '{"note":"<main>甲</end>"}' } },
              ],
            },
          },
        ],
      },
      'openai-chat',
    );
    expect(() =>
      doc.accept(
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, function: { name: tool.name, arguments: '{"note":"乙"}' } },
                ],
              },
            },
          ],
        },
        'openai-chat',
      ),
    ).toThrow('多次工具调用');
  });

  it('非流式或单分片中 bodyStarts 之前的提前 until 标签与跨分片流式一致被剥离', () => {
    const doc = new OutputDocument(tool, () => {});
    doc.accept(
      {
        choices: [
          {
            message: {
              tool_calls: [
                {
                  index: 0,
                  function: {
                    name: tool.name,
                    arguments: '{"note":"计划\\n</end>\\n<page>正文</end>"}',
                  },
                },
              ],
            },
          },
        ],
      },
      'openai-chat',
    );
    doc.finish();
    expect(doc.text).toBe('计划\n<page>正文</end>');
  });

  it('Gemini 增量流无 partialArgs 的 { willContinue: false } 终止帧正常收口', () => {
    const doc = new OutputDocument(tool, () => {});
    doc.accept(
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    name: tool.name,
                    partialArgs: [{ jsonPath: '$.note', stringValue: '<main>正文</end>' }],
                    willContinue: true,
                  },
                },
              ],
            },
          },
        ],
      },
      'gemini',
    );
    doc.accept(
      {
        candidates: [
          { content: { parts: [{ functionCall: { willContinue: false } }] }, finishReason: 'STOP' },
        ],
      },
      'gemini',
    );
    doc.finish();
    expect(doc.text).toBe('<main>正文</end>');
  });
});

describe('P2-9：providerMessages 无前置 system 且 assistant 开局合法化', () => {
  it.each(['anthropic-messages', 'gemini'] as const)(
    '%s 将无前置 system 的首条 assistant 转为 user 并合并后续 user',
    (protocol) => {
      const res = providerMessages(
        [
          { role: 'assistant', content: '开场白' },
          { role: 'user', content: '继续' },
        ],
        protocol,
      );
      expect(res.messages).toEqual([{ role: 'user', content: '开场白\n\n继续' }]);
      expect(res.groups).toEqual([{ role: 'user', indices: [0, 1], wrapped: [] }]);
    },
  );
});

describe('P2-10、P2-11、P3-9：交付隔离与口语数量解析', () => {
  const herb = (n: number) => ({ 数量: n, 品质: '普通', 标签: ['材料'], _隐藏: false });
  const normHerb = (stat: Record<string, unknown>) => {
    const copy = structuredClone(stat) as {
      主角: { 背包: Record<string, { 数量: number; _隐藏?: boolean }> };
      关系列表: Record<string, { 背包: Record<string, { 数量: number; _隐藏?: boolean }> }>;
    };
    for (const bag of [copy.主角.背包, ...Object.values(copy.关系列表).map((r) => r.背包)]) {
      if (bag.草药 && bag.草药.数量 <= 0) delete bag.草药;
      if (bag.草药) bag.草药._隐藏 ??= false;
    }
    return copy;
  };

  it('同回合显式赠礼给同伴 + 向药商交付同名物品并结单，守恒时放行、超发时仍拒收', () => {
    const before = {
      主角: { 金钱: 0, 背包: { 草药: herb(10) }, 装备: {} },
      关系列表: {
        药商: { 在场: true, 背包: {}, 装备: {} },
        同伴: { 在场: true, 背包: {}, 装备: {} },
      },
      任务列表: { 采药委托: { 状态: '进行中', 目标: '向药商交付「草药」×5', 奖励: '100Z' } },
    };
    const valid = applyPatches(
      before,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        { op: 'insert', path: '/关系列表/同伴/背包/草药', value: herb(5) },
        { op: 'insert', path: '/关系列表/药商/背包/草药', value: herb(5) },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
        { op: 'delta', path: '/主角/金钱', value: 100 },
      ],
      normHerb,
    );
    expect(() =>
      assertQuestDeliveries(before, valid.stat, valid.inventory, undefined, undefined, {
        gift: { item: '草药', recipient: '同伴', quantity: 5 },
      }),
    ).not.toThrow();

    // 同伴额外多拿到 1 株时仍拦截
    const tampered = applyPatches(
      before,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        { op: 'insert', path: '/关系列表/同伴/背包/草药', value: herb(6) },
        { op: 'insert', path: '/关系列表/药商/背包/草药', value: herb(5) },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normHerb,
    );
    expect(() =>
      assertQuestDeliveries(before, tampered.stat, tampered.inventory, undefined, undefined, {
        gift: { item: '草药', recipient: '同伴', quantity: 5 },
      }),
    ).toThrow('其他人物持有的同名物品');
  });

  it('小数赠礼同样从委托供应池扣除，不再因整数校验抛错被静默吞成 0', () => {
    const before = {
      主角: { 金钱: 0, 背包: { 草药: herb(5) }, 装备: {} },
      关系列表: { 同伴: { 在场: true, 背包: {}, 装备: {} } },
      任务列表: { 采药委托: { 状态: '进行中', 目标: '交付「草药」×3', 奖励: '50Z' } },
    };
    const patched = applyPatches(
      before,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: 0.5 },
        { op: 'delta', path: '/主角/背包/草药/数量', value: -3.5 },
        { op: 'insert', path: '/关系列表/同伴/背包/草药', value: herb(2.5) },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
        { op: 'delta', path: '/主角/金钱', value: 50 },
      ],
      structuredClone,
    );
    expect(() =>
      assertQuestDeliveries(before, patched.stat, patched.inventory, undefined, undefined, {
        gift: { item: '草药', recipient: '同伴', quantity: 2.5 },
      }),
    ).toThrow('交付未结清');
  });

  it('parseQuantity 正确解析「一万二」「一千五」「一百二」及带零写法「一万零二」', () => {
    const checkQty = (phrase: string, expected: number) => {
      const beforeExact = {
        主角: { 金钱: 0, 背包: { 铁矿: { 数量: expected, _隐藏: false } } },
        关系列表: {},
        任务列表: { 军需: { 状态: '进行中', 目标: `交付${phrase}块铁矿`, 奖励: '100Z' } },
      };
      const beforeShort = {
        主角: { 金钱: 0, 背包: { 铁矿: { 数量: expected - 1, _隐藏: false } } },
        关系列表: {},
        任务列表: { 军需: { 状态: '进行中', 目标: `交付${phrase}块铁矿`, 奖励: '100Z' } },
      };
      const after = {
        主角: { 金钱: 100, 背包: {} },
        关系列表: {},
        任务列表: { 军需: { 状态: '已完成', 目标: `交付${phrase}块铁矿`, 奖励: '100Z' } },
      };
      expect(() => assertQuestDeliveries(beforeExact, after)).not.toThrow();
      expect(() => assertQuestDeliveries(beforeShort, after)).toThrow('交付未结清');
    };
    checkQty('一万二', 12000);
    checkQty('一万零二', 10002);
    checkQty('一千五', 1500);
    checkQty('一百二', 120);
  });
});

describe('P2-12：starting-stat 自制条目空串 type/consume 回退归一化兜底', () => {
  it('空 type 的自制装备落为「装备」且可穿戴，空 consume 的技能回退 formatSkillCost', () => {
    const customEq = sanitizeCustomCatalogItem({
      id: 'custom_equipment_12345678',
      name: '自制护符',
      category: 'equipment',
      type: '',
      rarity: 'rare',
      tag: [],
      effect: {},
      description: '测试',
      cost: 10,
    })!;
    const customSkill = sanitizeCustomCatalogItem({
      id: 'custom_skill_12345678',
      name: '自制技',
      category: 'skill',
      type: '主动',
      rarity: 'common',
      tag: [],
      effect: {},
      description: '测试',
      cost: 10,
    })!;
    customSkill.consume = '';
    const loadout = { equipments: [customEq], items: [], skills: [customSkill] };
    const built = buildStartLoadout(loadout);
    built.skills[0].cost = { type: 'MP', amount: 15 };
    const char = createDefaultCharacterState({ type: 'player', name: 'A', ...built });
    const stat = buildStartingStat(baseRules({ initial: { 世界: {} } }), char, 0, {
      era: '测试纪元',
      loadout,
    });
    expect(stat).toMatchObject({
      主角: {
        背包: { 自制护符: { 类型: '装备' } },
        技能: { 自制技: { 消耗: '15MP' } },
      },
    });
    expect(() => equipPlan(stat.主角 as Record<string, unknown>, '自制护符', '饰品')).not.toThrow();
  });
});

describe('P2-14、P2-15、P2-16、P3-8：$internal 清理、忽略区反引号、repair 容错与 4 级通知路径', () => {
  it('applyLocalAction 删除顶层 $internal 且不计入 changes/automation', () => {
    const rules = baseRules({
      apply: (stat, _prev, runtime) => ({
        stat: Object.freeze({ ...stat, $internal: { tmp: 1 } }),
        runtime,
        warnings: [],
      }),
    });
    const parent: FloorData = {
      stat: {
        主角: {
          生命值: { 当前: 100, 上限: { _基础: 100, 额外: 0 } },
          状态效果: {},
          背包: {},
          装备: {},
        },
        关系列表: { 甲: { 在场: false } },
      },
      runtime: { messageId: 2 },
      text: '',
      input: '',
      raw: '',
      operations: [],
      contentId: 'v3-fix',
    };
    const next = applyLocalAction(
      rules,
      parent,
      { kind: 'presence', name: '甲', present: true },
      1,
    );
    expect(next.stat).not.toHaveProperty('$internal');
    expect(next.runtime.changes).not.toContainEqual(
      expect.objectContaining({ path: '/$internal' }),
    );
    expect(next.runtime.automation).not.toContainEqual(
      expect.objectContaining({ path: '/$internal' }),
    );
  });

  it('settle 跳过 <thinking>/<Analysis> 内未配对的反引号与 <!-- 注释', () => {
    const raw =
      '<thinking>注意不要漏掉 ` 符号或 <!-- 注释</thinking><gametxt>正文</gametxt>' +
      '<UpdateVariable><Analysis>内部 ` 笔记</Analysis>' +
      '<JSONPatch>[{"op":"delta","path":"/主角/金钱","value":1}]</JSONPatch></UpdateVariable>';
    const res = settle({ 主角: { 金钱: 0 } }, raw, structuredClone);
    expect(res.text).toBe('正文');
    expect(res.stat).toEqual({ 主角: { 金钱: 1 } });
  });

  it('TurnSession.repair 带显式 plugin 修正坏草稿时仍落盘返回 draft 而非未捕获抛错', async () => {
    const dbName = 'repair-plugin-' + crypto.randomUUID();
    const store = new FloorStore(dbName);
    try {
      const opening: FloorData = {
        stat: { 主角: { 金钱: 10 } },
        runtime: { messageId: 0 },
        text: '开场',
        input: '',
        raw: '',
        operations: [],
        contentId: 'v3-fix',
      };
      await store.start('s1', opening);
      const session = new TurnSession(store, baseRules());
      const badDraft = {
        id: 'd1',
        expected: { headId: '0', revision: 0 },
        parent: '0',
        input: '前进',
        raw: '旧坏草稿',
        stage: 'settle' as const,
        runtime: {
          request: {
            model: 'm',
            provider: 'openai-chat',
            sampling: {},
            messages: [{ role: 'user', content: '前进' }],
          },
          sources: {
            preset: 'p',
            seed: 1,
            active: [],
            sources: [],
            estimatedTokens: 1,
            omittedMessages: 0,
            reads: [],
            writes: [],
            random: [],
          },
          template: { macros: {}, locals: {}, sticky: {} },
        },
      };
      await store.saveDraft('s1', badDraft, null);
      const outcome = await session.repair('s1', badDraft, '<gametxt>仍缺更新块</gametxt>', {
        plugin: {
          definition: {
            apiVersion: 1,
            id: 'demo-plugin',
            version: '1.0.0',
            modules: ['function presetMain() { return { summary: "ok" }; }'],
          },
          options: {},
        },
      });
      expect(outcome.status).toBe('draft');
      if (outcome.status === 'draft') {
        expect(outcome.persisted).toBe(true);
        expect(outcome.draft.raw).toBe('<gametxt>仍缺更新块</gametxt>');
        expect(outcome.draft.error).toContain('UpdateVariable');
      }
    } finally {
      store.close();
      await Dexie.delete(dbName);
    }
  });

  it('floorNotices 保留 4 级及以上子键路径，不静默截断末段键名', () => {
    const prev = {
      主角: {
        装备: { 铁剑: { 效果: { 锋利: '旧' } } },
        技能: { 火球术: { 效果: { 灼烧: '1回合' } } },
        登神长阶: { 要素: { 火焰: { 等级: 1 } } },
      },
    };
    const next = {
      主角: {
        装备: { 铁剑: { 效果: { 锋利: '新' } } },
        技能: { 火球术: { 效果: { 灼烧: '2回合' } } },
        登神长阶: { 要素: { 火焰: { 等级: 2 } } },
      },
    };
    const changes = changesBetween(prev, next);
    const notices = floorNotices({
      stat: next,
      runtime: { changes },
      text: '',
      input: '',
      raw: '',
      operations: [],
      contentId: 'v3-fix',
    });
    expect(notices).toEqual(
      expect.arrayContaining([
        { type: 'item_update', name: '铁剑', details: ['主角 · 装备 · 效果 · 锋利 旧 → 新'] },
        expect.objectContaining({
          type: 'character_update',
          name: '主角',
          details: expect.arrayContaining([
            '技能 · 火球术 · 效果 · 灼烧 1回合 → 2回合',
            '登神长阶 · 要素 · 火焰 · 等级 1 → 2',
          ]),
        }),
      ]),
    );
  });
});
