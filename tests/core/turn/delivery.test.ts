import { describe, expect, it } from 'vitest';
import {
  assertDeliveryOutcome,
  assertQuestDeliveries,
  deliveryInput,
  normalizeQuestDeliveries,
  parseQuestDeliveryLedger,
  type DeliveryIntent,
} from '../../../src/core/turn/delivery';
import { applyPatches } from '../../../src/core/turn/patch';

const herb = (数量: number, 品质 = '普通') => ({
  数量,
  品质,
  标签: ['材料'],
  _隐藏: false,
});

function state(
  options: {
    held?: number;
    merchant?: number;
    other?: number;
    money?: number;
    questStatus?: string;
    questObjective?: string;
    questDetail?: string;
    questTarget?: Record<string, unknown> | Array<Record<string, unknown>>;
    extraHeroBag?: Record<string, ReturnType<typeof herb>>;
    extraMerchantBag?: Record<string, ReturnType<typeof herb>>;
    extraQuests?: Record<string, Record<string, unknown>>;
    merchantPresent?: boolean;
  } = {},
) {
  const {
    held = 20,
    merchant = 0,
    other = 0,
    money = 0,
    questStatus = '进行中',
    questObjective = '向药商交付「草药」×20',
    questDetail,
    questTarget,
    extraHeroBag = {},
    extraMerchantBag = {},
    extraQuests = {},
    merchantPresent = true,
  } = options;
  return {
    主角: {
      金钱: money,
      背包: {
        ...(held > 0 ? { 草药: herb(held) } : {}),
        ...extraHeroBag,
      } as Record<string, ReturnType<typeof herb>>,
      装备: {} as Record<string, unknown>,
    },
    关系列表: {
      药商: {
        在场: merchantPresent,
        _隐藏: false,
        背包: {
          ...(merchant > 0 ? { 草药: herb(merchant) } : {}),
          ...extraMerchantBag,
        } as Record<string, ReturnType<typeof herb>>,
        装备: {} as Record<string, unknown>,
      },
      旅人: {
        在场: false,
        背包: other > 0 ? { 草药: herb(other) } : ({} as Record<string, ReturnType<typeof herb>>),
        装备: {} as Record<string, unknown>,
      },
    },
    任务列表: {
      采药委托: {
        状态: questStatus,
        目标: questObjective,
        ...(questDetail !== undefined ? { 详情: questDetail } : {}),
        奖励: '350Z',
        ...(questTarget !== undefined ? { 交付目标: questTarget } : {}),
      },
      ...extraQuests,
    } as Record<string, Record<string, unknown>>,
  };
}

function normalize(stat: Record<string, unknown>) {
  const copy = structuredClone(stat) as ReturnType<typeof state>;
  for (const bag of [copy.主角.背包, copy.关系列表.药商.背包, copy.关系列表.旅人.背包]) {
    for (const [key, item] of Object.entries(bag)) {
      if (item?.数量 !== undefined && item.数量 <= 0) Reflect.deleteProperty(bag, key);
      else if (item) item._隐藏 ??= false;
    }
  }
  return copy;
}

const delivery: DeliveryIntent = {
  quest: '采药委托',
  item: '草药',
  quantity: 20,
  recipient: '药商',
};

describe('明确交付意图校验（DeliveryIntent）', () => {
  it('生成交付行动不要求回合前已凑齐库存，允许同回合先采后交或未结算时保持原样', () => {
    const before = state({ held: 12 });
    const text = deliveryInput(before, delivery);
    expect(text).toContain('草药');
    expect(text).toContain('20');
    expect(text).toContain('药商');
    expect(text).toContain('采药委托');

    // 未结算（任务仍在进行中）且双方数量不变时通过
    const deferred = state({ held: 12 });
    assertDeliveryOutcome(before, deferred, delivery, []);

    // 同回合先 +8 再 -20 转入药商 +20 并完成任务时通过
    const patched = applyPatches(
      before,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: 8 },
        { op: 'delta', path: '/主角/背包/草药/数量', value: -20 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 20, 品质: '普通', 标签: ['材料'] },
        },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    assertDeliveryOutcome(before, patched.stat, delivery, patched.inventory ?? []);
  });

  it('任务已完成、接收方缺席或存在同名装备时拒绝准备交付行动', () => {
    expect(() => deliveryInput(state({ questStatus: '已完成' }), delivery)).toThrow('已完成');
    expect(() => deliveryInput(state({ merchantPresent: false }), delivery)).toThrow('在场');
    const withEquip = state();
    withEquip.关系列表.药商.装备 = { 草药: {} };
    expect(() => deliveryInput(withEquip, delivery)).toThrow('同名装备');
    expect(() => deliveryInput(state(), { ...delivery, quantity: 0 })).toThrow();
  });

  it('遗漏扣货、数量不足、未入接收方背包、未结算却扣货或属性/第三方篡改均拒绝', () => {
    const before = state({ held: 8 });
    // 只发奖完成任务，省略扣货
    const omitted = state({ held: 8, money: 350, questStatus: '已完成' });
    expect(() => assertDeliveryOutcome(before, omitted, delivery, [])).toThrow('交付未结清');

    // 扣减 20 但未转入指定接收方
    const unilateral = applyPatches(
      state({ held: 20 }),
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -20 },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertDeliveryOutcome(state({ held: 20 }), unilateral.stat, delivery, unilateral.inventory),
    ).toThrow('转入药商背包');

    // 任务未结算却私自扣减物品
    const halfMove = applyPatches(
      state({ held: 20 }),
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -20 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 20, 品质: '普通', 标签: ['材料'] },
        },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertDeliveryOutcome(state({ held: 20 }), halfMove.stat, delivery, halfMove.inventory),
    ).toThrow('尚未完成结算');

    // 第三方同名背包同时变动被拒绝
    const tampered = state({ held: 0, merchant: 20, other: 1, money: 350, questStatus: '已完成' });
    expect(() => assertDeliveryOutcome(state({ held: 20 }), tampered, delivery)).toThrow(
      '其他人物',
    );
  });

  it('显式交付意图不得降低任务要求或绕过多物品/接收方要求；进行中任务允许显式部分转交', () => {
    // 1. 文本目标要求 20 株，显式行动降为 1 株并结单 → 拒绝
    const beforeText = state({ held: 20, questObjective: '向药商交付「草药」×20' });
    const reducedOne = applyPatches(
      beforeText,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -1 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 1, 品质: '普通', 标签: ['材料'] },
        },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    const oneIntent: DeliveryIntent = { ...delivery, quantity: 1 };
    expect(() =>
      assertDeliveryOutcome(beforeText, reducedOne.stat, oneIntent, reducedOne.inventory),
    ).toThrow('交付未结清');
    expect(() =>
      assertQuestDeliveries(beforeText, reducedOne.stat, reducedOne.inventory, oneIntent),
    ).toThrow('交付未结清');

    // 2. 结构化目标要求 20 株，显式行动降为 1 株并结单 → 拒绝
    const beforeStruct = state({
      held: 20,
      questTarget: { 物品: '草药', 数量: 20, 接收方: '药商' },
    });
    expect(() =>
      assertQuestDeliveries(beforeStruct, reducedOne.stat, reducedOne.inventory, oneIntent),
    ).toThrow('交付未结清');

    // 3. 多物品任务要求草药×20 + 药瓶×1，显式仅交草药×20 并结单 → 拒绝
    const beforeMulti = state({
      held: 20,
      extraHeroBag: { 药瓶: herb(1) },
      questObjective: '向药商交付「草药」×20 和「药瓶」×1',
    });
    const onlyHerbsDone = applyPatches(
      beforeMulti,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -20 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 20, 品质: '普通', 标签: ['材料'] },
        },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(beforeMulti, onlyHerbsDone.stat, onlyHerbsDone.inventory, delivery),
    ).toThrow('药瓶');

    // 4. 显式省略接收方但任务要求交付给药商 → 单边扣货仍被拒绝
    const omitRecipientIntent: DeliveryIntent = {
      quest: '采药委托',
      item: '草药',
      quantity: 20,
    };
    const unilateralDone = applyPatches(
      beforeText,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -20 },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(
        beforeText,
        unilateralDone.stat,
        unilateralDone.inventory,
        omitRecipientIntent,
      ),
    ).toThrow('转入药商背包');

    // 5. 显式部分交付（10 / 20）且任务保持进行中 → 合法分批转交通过
    const partialIntent: DeliveryIntent = { ...delivery, quantity: 10 };
    const partialInProgress = applyPatches(
      beforeText,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 10, 品质: '普通', 标签: ['材料'] },
        },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertDeliveryOutcome(
        beforeText,
        partialInProgress.stat,
        partialIntent,
        partialInProgress.inventory,
      ),
    ).not.toThrow();
    expect(() =>
      assertQuestDeliveries(
        beforeText,
        partialInProgress.stat,
        partialInProgress.inventory,
        partialIntent,
      ),
    ).not.toThrow();

    // 6. 显式部分交付但实际扣量与意图不符 → 拒绝
    const mismatchPartial = applyPatches(
      beforeText,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -5 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 5, 品质: '普通', 标签: ['材料'] },
        },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(
        beforeText,
        mismatchPartial.stat,
        mismatchPartial.inventory,
        partialIntent,
      ),
    ).toThrow('交付未结清');
  });
});

describe('任务列表交付契约自动校验（CTX-01b）', () => {
  it('拦截带明确交付目标（书名号/自然中文/结构化字段）的任务遗漏扣货', () => {
    // 1. 目标含「草药」×20 与接收方药商
    const beforeBracket = state({ held: 8, questObjective: '向药商交付「草药」×20' });
    const afterBracket = state({ held: 8, money: 350, questStatus: '已完成' });
    expect(() => assertQuestDeliveries(beforeBracket, afterBracket, [])).toThrow('交付未结清');

    // 2. 自然中文目标 + 背包中存在已知物品「草药」
    const beforeNatural = state({ held: 8, questObjective: '采集并向药商交付 20 株草药' });
    const afterNatural = state({
      held: 8,
      money: 350,
      questStatus: '已完成',
      questObjective: '采集并向药商交付 20 株草药',
    });
    expect(() => assertQuestDeliveries(beforeNatural, afterNatural, [])).toThrow('交付未结清');

    // 3. 结构化 交付目标 字段（即使初始背包为 0 也能拦截）
    const beforeStruct = state({
      held: 0,
      questObjective: '完成药商订单',
      questTarget: { 物品: '草药', 数量: 20, 接收方: '药商' },
    });
    const afterStruct = state({
      held: 0,
      money: 350,
      questStatus: '已完成',
      questObjective: '完成药商订单',
      questTarget: { 物品: '草药', 数量: 20, 接收方: '药商' },
    });
    expect(() => assertQuestDeliveries(beforeStruct, afterStruct, [])).toThrow('交付未结清');

    // 4. 即使模型顺手篡改目标文本企图绕过校验，也以回合前契约为准继续拦截
    const tamperedObjective = state({
      held: 8,
      money: 350,
      questStatus: '已完成',
      questObjective: '与药商闲聊',
    });
    expect(() => assertQuestDeliveries(beforeBracket, tamperedObjective, [])).toThrow('交付未结清');
  });

  it('任务完成领奖后直接删除任务条目时同样拦截遗漏扣货，纯放弃任务不误拦', () => {
    const before = state({ held: 8, questObjective: '向药商交付「草药」×20' });
    const removedWithReward = state({ held: 8, money: 350 });
    delete removedWithReward.任务列表.采药委托;
    expect(() => assertQuestDeliveries(before, removedWithReward, [])).toThrow('交付未结清');

    const abandoned = state({ held: 8, money: 0 });
    delete abandoned.任务列表.采药委托;
    expect(() => assertQuestDeliveries(before, abandoned, [])).not.toThrow();
  });

  it('未指定接收方的单方交付任务允许仅扣主角背包后完成', () => {
    const before = state({ held: 12, questObjective: '交付「草药」×20' });
    const patched = applyPatches(
      before,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: 8 },
        { op: 'delta', path: '/主角/背包/草药/数量', value: -20 },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(before, patched.stat, patched.inventory ?? []),
    ).not.toThrow();
  });

  it('放行独立收入、任务进展更新、无需交货任务及纯收集任务', () => {
    const before = state({
      held: 8,
      extraQuests: {
        城墙巡逻: { 状态: '进行中', 目标: '巡逻城南城墙并汇报', 奖励: '150Z' },
        草药储备: { 状态: '进行中', 目标: '收集 20 株草药留作备用', 奖励: '100Z' },
      },
    });

    // 独立收入（采药委托未完成）
    const income = state({
      held: 8,
      money: 200,
      extraQuests: before.任务列表.城墙巡逻
        ? {
            城墙巡逻: { 状态: '进行中', 目标: '巡逻城南城墙并汇报', 奖励: '150Z' },
            草药储备: { 状态: '进行中', 目标: '收集 20 株草药留作备用', 奖励: '100Z' },
          }
        : {},
    });
    expect(() => assertQuestDeliveries(before, income, [])).not.toThrow();

    // 完成非交付任务和纯收集任务（采药委托仍在进行中）
    const nonDeliveryDone = structuredClone(before);
    nonDeliveryDone.主角.金钱 = 250;
    nonDeliveryDone.任务列表.城墙巡逻.状态 = '已完成';
    nonDeliveryDone.任务列表.草药储备.状态 = '已完成';
    expect(() => assertQuestDeliveries(before, nonDeliveryDone, [])).not.toThrow();
  });

  it('支持中文数字、更广泛的交货动词与跨分句接收方解析（含空背包场景）', () => {
    const cases: Array<{ objective: string; qty: number; recipient?: string; held?: number }> = [
      {
        objective: '将二十株草药送至药铺，由药商亲手点数验收',
        qty: 20,
        recipient: '药商',
        held: 8,
      },
      {
        objective: '将二十株草药送至药铺，由药商亲手点数验收',
        qty: 20,
        recipient: '药商',
        held: 0,
      },
      { objective: '将20株草药送至药铺，由药商亲手点数验收', qty: 20, recipient: '药商', held: 8 },
      { objective: '将两株草药送往药铺，交予药商核收', qty: 2, recipient: '药商', held: 2 },
      { objective: '将十五株草药送到药铺，由药商清点验收', qty: 15, recipient: '药商', held: 15 },
      { objective: '把九十九株草药转交给药商', qty: 99, recipient: '药商', held: 99 },
      { objective: '将一百零五株草药呈交药商', qty: 105, recipient: '药商', held: 105 },
      { objective: '将两百株草药带给药商', qty: 200, recipient: '药商', held: 200 },
      { objective: '向药商交付20株草药', qty: 20, recipient: '药商', held: 8 },
      { objective: '将20株草药交给药商', qty: 20, recipient: '药商', held: 8 },
      { objective: '交付20株草药给药商', qty: 20, recipient: '药商', held: 8 },
      { objective: '将二十株草药送至药铺', qty: 20, held: 20 },
      { objective: '将20株草药交到药商手中', qty: 20, recipient: '药商', held: 20 },
      { objective: '将20株草药交至药铺', qty: 20, held: 20 },
      { objective: '向药商递交20株草药', qty: 20, recipient: '药商', held: 20 },
      { objective: '向药商上缴20株草药', qty: 20, recipient: '药商', held: 20 },
      { objective: '向药商缴纳20株草药', qty: 20, recipient: '药商', held: 20 },
      { objective: '将20株草药交由药商验收', qty: 20, recipient: '药商', held: 20 },
      { objective: '把20株草药交还药商', qty: 20, recipient: '药商', held: 20 },
      { objective: '把20株草药点交药商', qty: 20, recipient: '药商', held: 20 },
      { objective: '把20株草药拿给药商', qty: 20, recipient: '药商', held: 20 },
      { objective: '把20株草药捎给药商', qty: 20, recipient: '药商', held: 20 },
      { objective: '向药商奉上20株草药', qty: 20, recipient: '药商', held: 20 },
      { objective: '将20株草药献给药商', qty: 20, recipient: '药商', held: 20 },
      { objective: '将20株草药亲手交到药商手中', qty: 20, recipient: '药商', held: 20 },
      { objective: '交20株草药到药商手中', qty: 20, recipient: '药商', held: 20 },
    ];

    for (const c of cases) {
      const before = state({ held: c.held ?? c.qty, questObjective: c.objective });
      const omitted = state({
        held: c.held ?? c.qty,
        money: 350,
        questStatus: '已完成',
        questObjective: c.objective,
      });
      expect(() => assertQuestDeliveries(before, omitted, []), c.objective).toThrow('交付未结清');

      if ((c.held ?? c.qty) >= c.qty) {
        const ops: unknown[] = [
          { op: 'delta', path: '/主角/背包/草药/数量', value: -c.qty },
          ...(c.recipient
            ? [
                {
                  op: 'insert',
                  path: `/关系列表/${c.recipient}/背包/草药`,
                  value: { 数量: c.qty, 品质: '普通', 标签: ['材料'] },
                },
              ]
            : []),
          { op: 'delta', path: '/主角/金钱', value: 350 },
          { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
        ];
        const patched = applyPatches(before, ops, normalize, false);
        expect(
          () => assertQuestDeliveries(before, patched.stat, patched.inventory ?? []),
          c.objective,
        ).not.toThrow();
      }
    }
  });

  it('支持多物品结构化交付目标数组与多物品自然语言列表，逐项核对数量', () => {
    // 1. 结构化数组 交付目标
    const beforeStruct = state({
      held: 20,
      extraHeroBag: { 药瓶: herb(1) },
      questObjective: '交付药材套餐',
      questTarget: [
        { 物品: '草药', 数量: 20, 接收方: '药商' },
        { 物品: '药瓶', 数量: 1, 接收方: '药商' },
      ],
    });
    // 只扣草药漏扣药瓶 → 拦截
    const onlyHerb = applyPatches(
      beforeStruct,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -20 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 20, 品质: '普通', 标签: ['材料'] },
        },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(beforeStruct, onlyHerb.stat, onlyHerb.inventory ?? []),
    ).toThrow('药瓶');

    // 两项全部足额转交 → 通过
    const bothDone = applyPatches(
      beforeStruct,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -20 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 20, 品质: '普通', 标签: ['材料'] },
        },
        { op: 'delta', path: '/主角/背包/药瓶/数量', value: -1 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/药瓶',
          value: { 数量: 1, 品质: '普通', 标签: ['材料'] },
        },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(beforeStruct, bothDone.stat, bothDone.inventory ?? []),
    ).not.toThrow();

    // 空数组交付目标 → 报错
    const invalidEmpty = state({ held: 20, questTarget: [] });
    const invalidAfter = state({ held: 0, money: 350, questStatus: '已完成', questTarget: [] });
    expect(() => assertQuestDeliveries(invalidEmpty, invalidAfter, [])).toThrow('交付目标格式无效');

    // 2. 自然语言多物品列表（「和/与/及/、」）
    const beforeMulti = state({
      held: 20,
      extraHeroBag: { 药瓶: herb(1) },
      questObjective: '将二十株草药和一瓶药瓶交给药商',
    });
    const partialMulti = applyPatches(
      beforeMulti,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -20 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 20, 品质: '普通', 标签: ['材料'] },
        },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(beforeMulti, partialMulti.stat, partialMulti.inventory ?? []),
    ).toThrow('药瓶');
  });

  it('旧档模糊交货任务在未检测到有效扣货时默认失败封闭，支持通过有效扣货或补全交付目标通过', () => {
    const ambiguousObjectives = [
      '将一批草药送至药铺，由药商亲手点数验收',
      '向药商交付若干草药',
      '将二十余株草药送交药商',
      '将一两株草药交给药商',
      '将采集到的草药交给药商',
      '把那包货物送到码头仓库',
      '将一批草药交到药商手中',
      '将若干草药交至药铺',
      '向药商递交一批草药',
      '向药商上缴若干草药',
    ];
    for (const objective of ambiguousObjectives) {
      const before = state({ held: 10, questObjective: objective });
      const afterOmitted = state({
        held: 10,
        money: 350,
        questStatus: '已完成',
        questObjective: objective,
      });
      expect(() => assertQuestDeliveries(before, afterOmitted, []), objective).toThrow('交付目标');
    }

    // 仅扣无关物品（面包）或未转入明确接收方（药商）仍拦截
    const beforeHerb = state({
      held: 10,
      extraHeroBag: { 面包: herb(2) },
      questObjective: '向药商交付若干草药',
    });
    const wrongItem = applyPatches(
      beforeHerb,
      [
        { op: 'delta', path: '/主角/背包/面包/数量', value: -1 },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(beforeHerb, wrongItem.stat, wrongItem.inventory ?? []),
    ).toThrow('交付目标');

    const unilateralOnly = applyPatches(
      beforeHerb,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -5 },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(beforeHerb, unilateralOnly.stat, unilateralOnly.inventory ?? []),
    ).toThrow('交付目标');

    // 正常扣除草药并转入药商背包后通过
    const validDeduct = applyPatches(
      beforeHerb,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -5 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 5, 品质: '普通', 标签: ['材料'] },
        },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(beforeHerb, validDeduct.stat, validDeduct.inventory ?? []),
    ).not.toThrow();
  });

  it('不误拦非交付任务（战斗、探索、调查对话、护送、货币缴纳、抽象事务与自用采集锻造）', () => {
    const nonDeliveryObjectives = [
      '讨伐城郊10只哥布林',
      '击败盗贼头目并回报卫兵队长',
      '前往北境遗迹调查异常',
      '与药商交谈了解黑市传闻',
      '与药商交流草药行情',
      '与药商交涉采购条款',
      '与卫兵交手切磋武艺',
      '与盗贼在桥头正面交锋',
      '与药商交易日用品',
      '与城门卫兵交接班',
      '向队长交接巡逻任务',
      '向城主提交调查报告',
      '向城主递交调查报告',
      '把消息带给药商',
      '把口信捎给药商',
      '护送商队前往黑松镇',
      '将商队护送至药铺',
      '将旅人送至药铺',
      '把伤员送到医馆',
      '将二十两银子交给药商',
      '向药商交付50金币押金',
      '向城门官缴纳100金币入城税',
      '向公会缴纳50Z会费',
      '向税官上缴100金币税款',
      '向房东缴付200Z房租',
      '向城主缴纳100Z',
      '将此事交给药商处理',
      '将此事交由药商处理',
      '采集二十株草药留作自用',
      '向药商购买20株草药',
      '在铁匠铺锻造3把铁剑',
    ];
    for (const objective of nonDeliveryObjectives) {
      const before = state({ held: 8, questObjective: objective });
      const after = state({
        held: 8,
        money: 200,
        questStatus: '已完成',
        questObjective: objective,
      });
      expect(() => assertQuestDeliveries(before, after, []), objective).not.toThrow();
    }
  });

  it('normalizeQuestDeliveries 在新任务插入时规范化结构化交付目标，同时拒绝非法结构化目标', () => {
    const before = state({ held: 0 });
    const after = state({
      held: 0,
      extraQuests: {
        新委托: {
          状态: '进行中',
          目标: '将二十株草药送至药铺，由药商亲手点数验收',
          奖励: '350Z',
        },
        交到单: {
          状态: '进行中',
          目标: '将20株草药交到药商手中',
          奖励: '350Z',
        },
        交至单: {
          状态: '进行中',
          目标: '将20株草药交至药铺',
          奖励: '350Z',
        },
        递交单: {
          状态: '进行中',
          目标: '向药商递交20株草药',
          奖励: '350Z',
        },
        上缴单: {
          状态: '进行中',
          目标: '向药商上缴20株草药',
          奖励: '350Z',
        },
      },
    });
    normalizeQuestDeliveries(before, after, normalize);
    expect(after.任务列表.新委托.交付目标).toEqual({ 物品: '草药', 数量: 20, 接收方: '药商' });
    expect(after.任务列表.交到单.交付目标).toEqual({ 物品: '草药', 数量: 20, 接收方: '药商' });
    expect(after.任务列表.交至单.交付目标).toEqual({ 物品: '草药', 数量: 20 });
    expect(after.任务列表.递交单.交付目标).toEqual({ 物品: '草药', 数量: 20, 接收方: '药商' });
    expect(after.任务列表.上缴单.交付目标).toEqual({ 物品: '草药', 数量: 20, 接收方: '药商' });

    const invalidAfter = state({
      held: 0,
      extraQuests: {
        坏委托: {
          状态: '进行中',
          目标: '交付草药',
          交付目标: { 物品: '草药', 数量: 0 },
        },
      },
    });
    expect(() => normalizeQuestDeliveries(before, invalidAfter, normalize)).toThrow(
      '交付目标格式无效',
    );
  });

  it('跨回合累计账本：分批计件不跨任务重复分配、未更新任务不误记、结单或变更要求后自动隔离并校验损坏账本', () => {
    // 1. 两个并发任务同时要求向药商交付草药×20：自由输入下未更新任何任务时，绝不误记给未改动任务
    const twoQuestsBefore = state({
      held: 20,
      questObjective: '向药商交付「草药」×20',
      extraQuests: {
        第二药单: {
          状态: '进行中',
          目标: '向药商交付「草药」×20',
          奖励: '350Z',
        },
      },
    });
    const turn1Untouched = applyPatches(
      twoQuestsBefore,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 10, 品质: '普通', 标签: ['材料'] },
        },
      ],
      normalize,
      false,
    );
    expect(
      assertQuestDeliveries(twoQuestsBefore, turn1Untouched.stat, turn1Untouched.inventory),
    ).toBeUndefined();

    // 仅更新「采药委托」的正向交货进展时，只计入「采药委托」10 株，未变动的「第二药单」仍为 0
    const turn1 = applyPatches(
      twoQuestsBefore,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 10, 品质: '普通', 标签: ['材料'] },
        },
        {
          op: 'insert',
          path: '/任务列表/采药委托/进展',
          value: '任务已交 10 株，还差 10 株',
        },
      ],
      normalize,
      false,
    );
    const ledger1 = assertQuestDeliveries(twoQuestsBefore, turn1.stat, turn1.inventory);
    expect(ledger1).toEqual({
      采药委托: {
        requirements: [{ item: '草药', quantity: 20, recipient: '药商' }],
        delivered: [{ item: '草药', recipient: '药商', delivered: 10 }],
      },
    });

    // 即使两个任务同时改写正向进展，物理供应池只有 10 株也绝不双记 10+10
    const turn1BothUpdated = applyPatches(
      twoQuestsBefore,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 10, 品质: '普通', 标签: ['材料'] },
        },
        {
          op: 'insert',
          path: '/任务列表/采药委托/进展',
          value: '任务已交 10 株，还差 10 株',
        },
        {
          op: 'insert',
          path: '/任务列表/第二药单/进展',
          value: '任务已交 10 株，还差 10 株',
        },
      ],
      normalize,
      false,
    );
    const ledgerBoth = assertQuestDeliveries(
      twoQuestsBefore,
      turn1BothUpdated.stat,
      turn1BothUpdated.inventory,
    );
    const totalRecorded = Object.values(ledgerBoth ?? {}).reduce(
      (sum, rec) => sum + rec.delivered.reduce((s, d) => s + d.delivered, 0),
      0,
    );
    expect(totalRecorded).toBe(10);

    // 第二轮再交 10 株企图同时结清两个任务 → 仍需 30，实际只有 10，必拒
    const bothDone = applyPatches(
      turn1.stat,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        { op: 'delta', path: '/关系列表/药商/背包/草药/数量', value: 10 },
        { op: 'delta', path: '/主角/金钱', value: 700 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
        { op: 'replace', path: '/任务列表/第二药单/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(turn1.stat, bothDone.stat, bothDone.inventory, undefined, ledger1),
    ).toThrow('交付未结清');

    // 第二轮仅结清已累计 10 株的「采药委托」→ 成功，账本清空（第二药单仍为 0）
    const onlyFirstDone = applyPatches(
      turn1.stat,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        { op: 'delta', path: '/关系列表/药商/背包/草药/数量', value: 10 },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    const ledger2 = assertQuestDeliveries(
      turn1.stat,
      onlyFirstDone.stat,
      onlyFirstDone.inventory,
      undefined,
      ledger1,
    );
    expect(ledger2).toBeUndefined();

    // 2. 已累计 10/20 时，若显式行动交出最后 10 株却未结单 → 仍按「尚未完成结算」拦截
    const singleBefore = state({ held: 10, merchant: 10 });
    const prior10 = {
      采药委托: {
        requirements: [{ item: '草药', quantity: 20, recipient: '药商' }],
        delivered: [{ item: '草药', recipient: '药商', delivered: 10 }],
      },
    };
    const final10Unsettled = applyPatches(
      singleBefore,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        { op: 'delta', path: '/关系列表/药商/背包/草药/数量', value: 10 },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertDeliveryOutcome(
        singleBefore,
        final10Unsettled.stat,
        { ...delivery, quantity: 10 },
        final10Unsettled.inventory,
        prior10,
      ),
    ).toThrow('尚未完成结算');

    // 3. 任务要求签名变化（例如同名新任务改为要求 30 株）时，旧账本进度自动失效不串用
    const changedReqBefore = state({ held: 10, questObjective: '向药商交付「草药」×30' });
    const changedReqAfter = applyPatches(
      changedReqBefore,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        {
          op: 'insert',
          path: '/关系列表/药商/背包/草药',
          value: { 数量: 10, 品质: '普通', 标签: ['材料'] },
        },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(
        changedReqBefore,
        changedReqAfter.stat,
        changedReqAfter.inventory,
        undefined,
        prior10,
      ),
    ).toThrow('交付未结清');

    // 4. 损坏的账本数据由 Zod 严格拒绝
    expect(() =>
      parseQuestDeliveryLedger({ 采药委托: { requirements: [], delivered: [] } }),
    ).toThrow('损坏');
    expect(() =>
      parseQuestDeliveryLedger({
        采药委托: {
          requirements: [{ item: '草药', quantity: 20, recipient: '药商' }],
          delivered: [{ item: '药瓶', recipient: '药商', delivered: 1 }],
        },
      }),
    ).toThrow('损坏');
    expect(() =>
      parseQuestDeliveryLedger({
        采药委托: {
          requirements: [{ item: '草药', quantity: 20 }],
          delivered: [{ item: '草药', delivered: 0 }],
        },
      }),
    ).toThrow('损坏');
  });

  it.each([
    ['已交付10株草药，已交付1个药瓶', { 草药: 10, 药瓶: 0 }, 0],
    ['已交付10株草药并自用1个药瓶', undefined, 0],
    ['已交付1个药瓶和10株草药', undefined, 1],
    ['已交付10株草药、另用掉1个药瓶', undefined, 0],
    ['已交付「药瓶」×1、「草药」×10', undefined, 1],
  ] as const)('复合委托逐项核对分批数量 %s', (progress, counts, bottles) => {
    const before = state({
      questObjective: '交付「草药」×20 和「药瓶」×1',
      extraHeroBag: { 药瓶: herb(1) },
    });
    const result = applyPatches(
      before,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        { op: 'delta', path: '/主角/背包/药瓶/数量', value: -1 },
        { op: 'insert', path: '/任务列表/采药委托/进展', value: progress },
        ...(counts
          ? [{ op: 'insert' as const, path: '/任务列表/采药委托/交付进度', value: counts }]
          : []),
      ],
      normalize,
      false,
    );
    const ledger = assertQuestDeliveries(before, result.stat, result.inventory);
    expect(ledger?.采药委托.delivered).toEqual([
      { item: '草药', delivered: 10 },
      ...(bottles ? [{ item: '药瓶', delivered: bottles }] : []),
    ]);
  });

  it('分批入账与赠礼隔离：非交货备注、夸大进展、同轮自用混扣、显式赠礼及明确排除输入均按物理供应与正向关联严格核定', () => {
    // 1. 进展改写为非交货备注（含「尚未交货」）即使扣 10 株也不入账
    const shopBefore = state({ held: 20, questObjective: '将20株草药交至药铺' });
    const nonDeliveryNote = applyPatches(
      shopBefore,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -10 },
        {
          op: 'insert',
          path: '/任务列表/采药委托/进展',
          value: '前往北坡采药，自用10株熬药，委托尚未交货',
        },
      ],
      normalize,
      false,
    );
    expect(
      assertQuestDeliveries(shopBefore, nonDeliveryNote.stat, nonDeliveryNote.inventory),
    ).toBeUndefined();

    // 2. 同轮自用 5 株 + 交付 10 株（总扣 15 株，进展写已交 10 株）→ 只按 10 株入账，不把自用 5 株算入
    const mixedUseAndDelivery = applyPatches(
      shopBefore,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -15 },
        {
          op: 'insert',
          path: '/任务列表/采药委托/进展',
          value: '任务已交 10 株，还差 10 株',
        },
      ],
      normalize,
      false,
    );
    expect(
      assertQuestDeliveries(
        shopBefore,
        mixedUseAndDelivery.stat,
        mixedUseAndDelivery.inventory,
        undefined,
        undefined,
        { input: '自用5株熬药，再将首批10株委托草药交至药铺' },
      ),
    ).toEqual({
      采药委托: {
        requirements: [{ item: '草药', quantity: 20 }],
        delivered: [{ item: '草药', delivered: 10 }],
      },
    });

    // 3. 进展夸大为「已交 15 株」但实际只扣 5 株 → 严格以物理扣减 5 株为准
    const exaggerated = applyPatches(
      shopBefore,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -5 },
        {
          op: 'insert',
          path: '/任务列表/采药委托/进展',
          value: '任务已交 15 株，还差 5 株',
        },
      ],
      normalize,
      false,
    );
    expect(assertQuestDeliveries(shopBefore, exaggerated.stat, exaggerated.inventory)).toEqual({
      采药委托: {
        requirements: [{ item: '草药', quantity: 20 }],
        delivered: [{ item: '草药', delivered: 5 }],
      },
    });

    // 4. 显式赠礼消耗 20 株时，既不记入分批账本，也不能用于同回合结单
    const merchantBefore = state({ held: 20, questObjective: '向药商交付「草药」×20' });
    const gift = { item: '草药', recipient: '药商', quantity: 20 };
    const giftSameTurnComplete = applyPatches(
      merchantBefore,
      [
        { op: 'move', from: '/主角/背包/草药', to: '/关系列表/药商/背包/草药' },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(
        merchantBefore,
        giftSameTurnComplete.stat,
        giftSameTurnComplete.inventory,
        undefined,
        undefined,
        { gift },
      ),
    ).toThrow('交付未结清');

    // 5. 自由输入明确声明「不交委托」时，同回合即使扣了 20 株也不得直接结单
    const negatedSameTurnComplete = applyPatches(
      shopBefore,
      [
        { op: 'delta', path: '/主角/背包/草药/数量', value: -20 },
        { op: 'delta', path: '/主角/金钱', value: 350 },
        { op: 'replace', path: '/任务列表/采药委托/状态', value: '已完成' },
      ],
      normalize,
      false,
    );
    expect(() =>
      assertQuestDeliveries(
        shopBefore,
        negatedSameTurnComplete.stat,
        negatedSameTurnComplete.inventory,
        undefined,
        undefined,
        { input: '用20株草药煎药自用，不交委托' },
      ),
    ).toThrow('交付未结清');
  });
});
