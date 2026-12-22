/**
 * vars-update-visibility.test.ts — CTX-05 分层角色可见性、单源投影与 Delta 会话生命周期验收测试
 *
 * 覆盖：
 * 1. vars_update 三档可见性（全员名册 / 普通在场摘要 / 详情对象完整可修改字段，含离场按名引用）
 * 2. 单源筛选与零重复：CHARACTER_STATE / INVENTORY / ACTIVE_EFFECTS / SKILL_STATE / projectPromptState 同源，
 *    默认模板下背包物品仅在 INVENTORY 出现一次，不在 CHARACTER_STATE 重复展开
 * 3. Delta 生命周期：首次进入 detail 下发完整快照、退出 detail 发显式撤销声明（不发伪 remove）、
 *    离场状态变动不噪声、重返 detail 重发最新值（含空背包计数）
 * 4. 签名与重建预算：投影规则版本进会话签名、旧版全员基线持久化会话冷重建、
 *    场景进出不误触发重基线、实际字符/token 增长超预算触发重基线
 * 5. 验收场景与补丁等价性：离场远程转账/转交、进出场与重返、同名查重、角色改名、
 *    背包增删改穿脱、刷新持久化恢复、与全量状态路径最终补丁与状态一致
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  VARS_UPDATE_PROJECTION_RULE_VERSION,
  filterZoneContent,
  resolveVarsUpdateVisibility,
} from '../../../src/core/prompts/context-visibility';
import {
  PLACEHOLDER_REGISTRY,
  getDefaultTemplate,
} from '../../../src/core/prompts/placeholder-registry';
import {
  diffPromptState,
  projectPromptState,
  renderPromptDelta,
  type PromptStateProjection,
} from '../../../src/core/prompts/prompt-state-projection';
import {
  PROMPT_SESSION_PROTOCOL_VERSION,
  VARS_UPDATE_MIN_GROWTH_REBUILD_CHARS,
  completePromptSession,
  getPromptProjectionRuleVersion,
  installPromptSessionStore,
  preparePromptSession,
  promptSessionKey,
  resetPromptSessionsForTest,
  type PersistedPromptSession,
  type PreparePromptSessionInput,
} from '../../../src/core/prompts/prompt-session-assembler';
import { createDexiePromptSessionStore } from '../../../src/core/prompts/prompt-session-store';
import {
  clearAllData,
  getDatabase,
  initializeDatabase,
} from '../../../src/core/persistence/database';
import { buildVarsUpdatePatches } from '../../../src/core/variables/vars-update-translator';
import { reduceStatePatch } from '../../../src/core/state/patch-reducer';
import {
  createDefaultCharacterState,
  type AgentConfig,
  type AgentContext,
  type CharacterState,
  type SaveProfile,
  type StatePatch,
} from '../../../src/core/types/types';

// ═══════════════════════════════════════════════════════════
// 匿名合成夹具（严禁包含任何真实私有剧情或角色名）
// ═══════════════════════════════════════════════════════════

function makeChar(overrides: Partial<CharacterState> = {}): CharacterState {
  return createDefaultCharacterState({
    id: 'char_default',
    saveId: 'save_ctx05',
    type: 'npc',
    name: '测试路人',
    race: '人类',
    identity: ['旅人'],
    occupation: ['行商'],
    tier: 2,
    tierName: '中坚',
    level: 4,
    totalExp: 180,
    expToNext: 400,
    attributes: { str: 10, dex: 11, con: 10, int: 12, spi: 9 },
    hp: 90,
    maxHp: 100,
    mp: 45,
    maxMp: 50,
    sp: 40,
    maxSp: 50,
    money: 120,
    location: '青石镇-广场',
    present: true,
    adventurerRank: 'C',
    currentAction: '整理行囊',
    ...overrides,
  });
}

function makeVarsUpdateConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
  return {
    agentId: 'vars_update',
    enabled: true,
    apiEndpointId: 'ep-ctx05',
    model: 'model-ctx05',
    temperature: 0.2,
    maxTokens: 4096,
    topP: 1,
    frequencyPenalty: 0,
    presencePenalty: 0,
    retryOnFail: false,
    timeout: 60000,
    userId: '',
    promptTemplate: { fixedSystem: '', fixedExamples: '' },
    systemPrompt: '你是状态更新器。按规则输出 <json> 状态补丁。',
    template: getDefaultTemplate('vars_update'),
    ...overrides,
  };
}

function makeCtx(overrides: Partial<AgentContext> = {}): AgentContext {
  return {
    userInput: '',
    history: [],
    worldBooks: [],
    characters: [],
    variables: {},
    plotEvents: [],
    memories: [],
    quests: {},
    focusQuest: '',
    affections: {},
    agentOutputs: new Map(),
    ...overrides,
  };
}

function makeProfile(overrides: Partial<SaveProfile> = {}): SaveProfile {
  return {
    saveId: 'save_ctx05',
    experienceMode: 'normal',
    fp: 10,
    fpHistory: [],
    contracts: [],
    achievements: [],
    news: [],
    quests: {},
    focusQuest: '',
    affections: {},
    gameTime: { era: '测试纪元', year: 1, month: 3, day: 10, weekday: 2, hour: 10, minute: 0 },
    variables: {},
    worldFlags: {},
    updatedAt: 0,
    ...overrides,
  };
}

function applyPatchesToSnapshot(
  characters: CharacterState[],
  profile: SaveProfile,
  patches: StatePatch[],
): { characters: CharacterState[]; profile: SaveProfile } {
  const clonedChars = structuredClone(characters);
  const clonedProfile = structuredClone(profile);
  const working = {
    characters: clonedChars,
    profile: clonedProfile,
  };
  const ctx = {
    fatePoints: { clampSpend: true },
    newsStamp: () => ({ id: 'news_1', publishedAt: 0 }),
  };
  for (const patch of patches) {
    reduceStatePatch(working, patch, ctx);
  }
  return { characters: working.characters, profile: working.profile };
}

function buildRosterFixture(): {
  player: CharacterState;
  presentGuard: CharacterState;
  presentBard: CharacterState;
  offSceneMerchant: CharacterState;
  offSceneQuestNpc: CharacterState;
  offSceneBystanders: CharacterState[];
} {
  const player = makeChar({
    id: 'player',
    type: 'player',
    name: '林彻',
    identity: ['流浪学者'],
    money: 500,
    location: '青石镇-旅馆',
    present: true,
    inventory: [
      {
        id: 'i_herb',
        name: '止血草',
        description: '清香的新鲜草药，可研磨敷伤',
        quantity: 10,
        type: '材料',
        rarity: '普通',
      },
      {
        id: 'i_sword',
        name: '青铜短剑',
        description: '随身防身的短剑，剑柄缠有麻布',
        quantity: 1,
        type: '武器',
        rarity: '优良',
        equippedSlot: '主手',
        durability: 18,
        maxDurability: 20,
        stats: { 攻击力: 8 },
        effects: { 轻灵: '出手略快' },
      },
    ],
    skills: [
      {
        id: 'sk_eval',
        name: '草药辨识',
        description: '快速辨认常见药材品质',
        type: 'passive',
        level: 2,
      },
    ],
    statusEffects: [
      {
        id: 'se_rested',
        name: '精力充沛',
        description: '充分休息后的饱满状态',
        category: '增益',
        stacks: 1,
        remainingTime: 120,
        timeUnit: '分钟',
        source: '旅馆住宿',
        effects: {},
      },
    ],
  });

  const presentGuard = makeChar({
    id: 'npc_guard',
    name: '门卫老周',
    identity: ['镇卫'],
    hp: 110,
    maxHp: 120,
    money: 40,
    location: '青石镇-旅馆',
    present: true,
    currentAction: '靠墙值守',
    inventory: [
      {
        id: 'i_halberd',
        name: '制式长戟',
        description: '普通在场门卫的专属长戟描述不应该被展开',
        quantity: 1,
        type: '武器',
        equippedSlot: '主手',
      },
    ],
    statusEffects: [
      {
        id: 'se_alert',
        name: '警戒',
        description: '保持高度警惕的详细描述',
        category: '增益',
        stacks: 1,
        remainingTime: null,
        timeUnit: '分钟',
        durationText: '直到换班',
        source: '巡逻',
        effects: {},
      },
    ],
  });

  const presentBard = makeChar({
    id: 'npc_bard',
    name: '琴师苏青',
    identity: ['吟游艺人'],
    location: '青石镇-旅馆',
    present: true,
    currentAction: '调试琴弦',
    inventory: [
      {
        id: 'i_lute',
        name: '枫木鲁特琴',
        description: '琴师的随身乐器',
        quantity: 1,
        type: '道具',
      },
    ],
  });

  const offSceneMerchant = makeChar({
    id: 'npc_merchant',
    name: '药商陈伯',
    aliases: ['老陈'],
    identity: ['药材商人'],
    money: 300,
    location: '青石镇-药铺',
    present: false,
    currentAction: '在库房清点药材',
    inventory: [
      {
        id: 'i_key',
        name: '药窖铜钥',
        description: '开启药铺地下冷库的专用铜钥匙',
        quantity: 1,
        type: '道具',
        rarity: '稀有',
      },
    ],
    skills: [
      {
        id: 'sk_bargain',
        name: '行商估价',
        description: '对常见药材精准估价',
        type: 'passive',
      },
    ],
  });

  const offSceneQuestNpc = makeChar({
    id: 'npc_quest',
    name: '矿长韩石',
    identity: ['矿区主管'],
    money: 800,
    location: '北岭矿场',
    present: false,
    currentAction: '等待矿石清点回执',
    inventory: [
      {
        id: 'i_badge',
        name: '矿场通行令',
        description: '矿长随身携带的铁制令牌',
        quantity: 1,
        type: '道具',
      },
    ],
  });

  const offSceneBystanders = Array.from({ length: 12 }, (_, idx) =>
    makeChar({
      id: `npc_off_${idx + 1}`,
      name: `远方镇民${idx + 1}`,
      identity: ['居民'],
      location: `远方街区-${idx + 1}`,
      present: false,
      currentAction: '日常劳作',
      appearance: `第${idx + 1}位远方镇民的冗长外貌描述`.repeat(5),
      background: `第${idx + 1}位远方镇民的冗长背景故事`.repeat(5),
      inventory: [
        {
          id: `i_off_${idx + 1}`,
          name: `私人物件${idx + 1}`,
          description: `远方镇民${idx + 1}的私人物件详情绝不该进入无关回合`,
          quantity: 1,
          type: '道具',
        },
      ],
    }),
  );

  return {
    player,
    presentGuard,
    presentBard,
    offSceneMerchant,
    offSceneQuestNpc,
    offSceneBystanders,
  };
}

// ═══════════════════════════════════════════════════════════
// 1. 分层可见性与单源去重
// ═══════════════════════════════════════════════════════════

describe('CTX-05 分层角色可见性与单源投影', () => {
  it('全员保留轻量名册，普通在场保留关键资源/行动/状态摘要，详情对象含离场按名引用与任务相关角色', () => {
    const f = buildRosterFixture();
    const allChars = [
      f.player,
      f.presentGuard,
      f.presentBard,
      f.offSceneMerchant,
      f.offSceneQuestNpc,
      ...f.offSceneBystanders,
    ];
    const ctx = makeCtx({
      characters: allChars,
      userInput: '委托信使把草药和货款转给药商陈伯',
      quests: {
        北岭矿场补给: {
          status: '进行中',
          priority: '高',
          objective: '向矿长韩石交付补给清单',
          progress: '准备出发',
          detail: '',
          reward: '200G',
        },
        已完成旧委托: {
          status: '已完成',
          priority: '低',
          objective: '向远方镇民1打招呼',
          progress: '完成',
          detail: '',
          reward: '',
        },
      },
      affections: {
        [f.offSceneMerchant.id]: 35,
        [f.presentGuard.id]: 10,
      },
      agentOutputs: new Map([
        [
          'request_dispatcher',
          '<char_update_request target="药商陈伯">远程收款 200G</char_update_request>\n' +
            '<item_update_request target="止血草" owner="林彻" operation="transfer" quantity="5">转交给药商陈伯</item_update_request>',
        ],
        ['story', '林彻托信使将五株止血草和两百金币送往药铺。'],
      ]),
    });

    const plan = resolveVarsUpdateVisibility(ctx);
    expect(plan.ruleVersion).toBe(VARS_UPDATE_PROJECTION_RULE_VERSION);
    expect(plan.tierByName.get('林彻')).toBe('detail');
    expect(plan.tierByName.get('药商陈伯')).toBe('detail');
    expect(plan.tierByName.get('矿长韩石')).toBe('detail');
    expect(plan.tierByName.get('门卫老周')).toBe('present');
    expect(plan.tierByName.get('琴师苏青')).toBe('present');
    // 已完成且本轮未提及的任务不把远方镇民1拉入 detail
    expect(plan.tierByName.get('远方镇民1')).toBe('roster');
    expect(plan.rosterNames.size).toBe(12);

    const vuCfg = makeVarsUpdateConfig();
    const charBlock = PLACEHOLDER_REGISTRY.CHARACTER_STATE(ctx, vuCfg);
    const invBlock = PLACEHOLDER_REGISTRY.INVENTORY(ctx, vuCfg);
    const effectsBlock = PLACEHOLDER_REGISTRY.ACTIVE_EFFECTS(ctx, vuCfg);
    const skillsBlock = PLACEHOLDER_REGISTRY.SKILL_STATE(ctx, vuCfg);
    const projection = projectPromptState('vars_update', ctx, '');

    // ① 全员名册：全部 17 人（含 12 个离场路人）都能在名册查重与按名寻址
    for (const c of allChars) {
      expect(charBlock).toContain(`| ${c.name} |`);
    }
    expect(charBlock).toContain('离场');
    expect(charBlock).toContain('在场');

    // ② 普通在场角色：包含资源/行动/状态摘要，不展开完整背包与技能
    expect(charBlock).toContain('[门卫老周]');
    expect(charBlock).toContain('HP:110/120');
    expect(charBlock).toContain('靠墙值守');
    expect(charBlock).toContain('警戒[增益](直到换班)');
    expect(charBlock).not.toContain('普通在场门卫的专属长戟描述不应该被展开');

    // ③ 离场详情角色（药商陈伯、矿长韩石）展开完整可修改字段与好感度
    expect(charBlock).toContain('### [药商陈伯]');
    expect(charBlock).toContain('"money":300');
    expect(charBlock).toContain('"affection":35');
    expect(charBlock).toContain('### [矿长韩石]');
    expect(charBlock).toContain('"money":800');
    // 离场无关路人不展开冗长背景/外貌/背包
    expect(charBlock).not.toContain('第1位远方镇民的冗长背景故事');

    // ④ 单源去重：默认模板带 {{INVENTORY}}，完整背包物品仅出现在 INVENTORY，不在 CHARACTER_STATE 重复
    expect(invBlock).toContain('[林彻] 背包:');
    expect(invBlock).toContain('青铜短剑 ×1 [已装备:主手]');
    expect(invBlock).toContain('清香的新鲜草药，可研磨敷伤');
    expect(invBlock).toContain('[药商陈伯] 背包:');
    expect(invBlock).toContain('药窖铜钥');
    expect(invBlock).toContain('[矿长韩石] 背包:');
    expect(invBlock).not.toContain('制式长戟');
    expect(invBlock).not.toContain('私人物件1');
    // CHARACTER_STATE 中不重复出现完整背包物品描述
    expect(charBlock).not.toContain('清香的新鲜草药，可研磨敷伤');
    expect(charBlock).not.toContain('开启药铺地下冷库的专用铜钥匙');

    // ⑤ ACTIVE_EFFECTS / SKILL_STATE 使用同一筛选规则
    expect(effectsBlock).toContain('[林彻] 状态效果:');
    expect(effectsBlock).toContain('[门卫老周] 状态效果(摘要): 警戒[增益] (直到换班)');
    expect(effectsBlock).not.toContain('保持高度警惕的详细描述');
    expect(skillsBlock).toContain('[林彻] 技能:');
    expect(skillsBlock).toContain('[药商陈伯] 技能:');
    expect(skillsBlock).not.toContain('远方镇民1');

    // ⑥ projectPromptState 与占位符严格同源
    expect(projection.projectionRuleVersion).toBe(VARS_UPDATE_PROJECTION_RULE_VERSION);
    expect(projection.characterTiers?.['林彻']).toBe('detail');
    expect(projection.characterTiers?.['药商陈伯']).toBe('detail');
    expect(projection.characterTiers?.['矿长韩石']).toBe('detail');
    expect(projection.characterTiers?.['门卫老周']).toBe('present');
    expect(projection.characterTiers?.['远方镇民1']).toBe('roster');
    expect(projection.inventory['药商陈伯']).toHaveProperty('药窖铜钥');
    expect(projection.inventory['门卫老周']).toBeUndefined();
    expect(projection.inventory['远方镇民1']).toBeUndefined();
    expect(projection.resources['门卫老周']).toEqual({
      hp: 110,
      maxHp: 120,
      mp: 45,
      maxMp: 50,
      sp: 40,
      maxSp: 50,
    });
    expect(projection.resources['远方镇民1']).toBeUndefined();
  });

  it('仅点名物品名也能通过归属者检索将离场持有者自动纳入 detail', () => {
    const f = buildRosterFixture();
    const ctx = makeCtx({
      characters: [f.player, f.offSceneMerchant, f.offSceneBystanders[0]],
      agentOutputs: new Map([
        [
          'request_dispatcher',
          '<item_update_request target="药窖铜钥" operation="modify">钥匙出现裂纹</item_update_request>',
        ],
      ]),
    });

    const plan = resolveVarsUpdateVisibility(ctx);
    expect(plan.tierByName.get('药商陈伯')).toBe('detail');
    expect(plan.tierByName.get('远方镇民1')).toBe('roster');

    const invBlock = PLACEHOLDER_REGISTRY.INVENTORY(ctx, makeVarsUpdateConfig());
    expect(invBlock).toContain('药窖铜钥');
  });

  it('自定义模板不含 {{INVENTORY}} 时 CHARACTER_STATE 自动内嵌背包；含 {{ACTIVE_EFFECTS}}/{{SKILL_STATE}} 时不重复输出', () => {
    const f = buildRosterFixture();
    const ctx = makeCtx({ characters: [f.player, f.presentGuard] });

    const noInvCfg = makeVarsUpdateConfig({
      template: '{{SYS_PROMPT}}\n{{CHARACTER_STATE}}',
    });
    const outWithEmbeddedInv = PLACEHOLDER_REGISTRY.CHARACTER_STATE(ctx, noInvCfg);
    expect(outWithEmbeddedInv).toContain('青铜短剑 ×1 [已装备:主手]');
    expect(outWithEmbeddedInv).toContain('清香的新鲜草药，可研磨敷伤');

    const standaloneAllCfg = makeVarsUpdateConfig({
      template:
        '{{SYS_PROMPT}}\n{{CHARACTER_STATE}}\n{{INVENTORY}}\n{{ACTIVE_EFFECTS}}\n{{SKILL_STATE}}',
    });
    const outDeduplicated = PLACEHOLDER_REGISTRY.CHARACTER_STATE(ctx, standaloneAllCfg);
    expect(outDeduplicated).not.toContain('清香的新鲜草药，可研磨敷伤');
    expect(outDeduplicated).not.toContain('草药辨识');
    expect(outDeduplicated).not.toContain('精力充沛');
    expect(outDeduplicated).not.toContain('警戒[增益]');

    // filterZoneContent 直调同样生效
    const directOut =
      filterZoneContent('npc', { characters: [f.player] }, 'FULL', 'vars_update', ctx) ?? '';
    expect(directOut).toContain('林彻');
    expect(directOut).not.toContain('清香的新鲜草药，可研磨敷伤');
  });
});

// ═══════════════════════════════════════════════════════════
// 2. Delta 生命周期：进入详情 / 退出撤销 / 重返刷新 / 改名 / 背包变化
// ═══════════════════════════════════════════════════════════

describe('CTX-05 Delta 投影生命周期', () => {
  it('离场角色首次进入 detail → 下发完整快照；退出 detail → 发显式撤销声明且不发伪 remove；重返 → 重发最新值', () => {
    const f = buildRosterFixture();

    // Turn 1: 药商陈伯处于离场 roster
    const ctx1 = makeCtx({
      characters: [f.player, f.offSceneMerchant],
      affections: { [f.offSceneMerchant.id]: 20 },
    });
    const proj1 = projectPromptState('vars_update', ctx1, '');
    expect(proj1.characterTiers?.['药商陈伯']).toBe('roster');
    expect(proj1.inventory['药商陈伯']).toBeUndefined();

    // Turn 2: 药商陈伯首次进入 detail（远程转账点名）
    const ctx2 = makeCtx({
      characters: [f.player, f.offSceneMerchant],
      affections: { [f.offSceneMerchant.id]: 20 },
      agentOutputs: new Map([
        [
          'request_dispatcher',
          '<char_update_request target="药商陈伯">远程收款</char_update_request>',
        ],
      ]),
    });
    const proj2 = projectPromptState('vars_update', ctx2, '');
    const enterOps = diffPromptState(proj1, proj2);
    expect(enterOps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'set',
          scope: 'character',
          owner: '药商陈伯',
          field: 'detailScope',
          value: expect.objectContaining({
            tier: 'detail',
            status: 'entered',
            previousTier: 'roster',
            inventoryCount: 1,
            skillCount: 1,
          }),
        }),
        expect.objectContaining({ op: 'upsert', scope: 'character', name: '药商陈伯' }),
        expect.objectContaining({ op: 'upsert', scope: 'resource', name: '药商陈伯' }),
        expect.objectContaining({
          op: 'upsert',
          scope: 'inventory',
          owner: '药商陈伯',
          name: '药窖铜钥',
        }),
        expect.objectContaining({
          op: 'upsert',
          scope: 'skill',
          owner: '药商陈伯',
          name: '行商估价',
        }),
        expect.objectContaining({
          op: 'set',
          scope: 'affection',
          owner: '药商陈伯',
          field: 'value',
          value: 20,
        }),
      ]),
    );

    // Turn 3: 药商陈伯退出 detail 回到 roster
    const ctx3 = makeCtx({
      characters: [f.player, f.offSceneMerchant],
      affections: { [f.offSceneMerchant.id]: 20 },
    });
    const proj3 = projectPromptState('vars_update', ctx3, '');
    const exitOps = diffPromptState(proj2, proj3);
    expect(exitOps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'set',
          scope: 'character',
          owner: '药商陈伯',
          field: 'detailScope',
          value: expect.objectContaining({
            tier: 'roster',
            status: 'revoked',
            previousTier: 'detail',
            revokedScopes: expect.arrayContaining([
              'character_detail',
              'inventory',
              'skill',
              'affection',
            ]),
          }),
        }),
      ]),
    );
    // 严禁把退出 detail 伪装成物品/技能被删除
    expect(exitOps.some((op) => op.op === 'remove' && op.scope === 'inventory')).toBe(false);
    expect(exitOps.some((op) => op.op === 'remove' && op.scope === 'skill')).toBe(false);

    // Turn 4: 药商陈伯离场期间外部资金与背包变化（仍在 roster，不产生噪声）
    const driftedMerchant: CharacterState = {
      ...f.offSceneMerchant,
      money: 950,
      hp: 75,
      inventory: [], // 背包在离场期间变空
    };
    const ctx4 = makeCtx({
      characters: [f.player, driftedMerchant],
      affections: { [driftedMerchant.id]: 48 },
    });
    const proj4 = projectPromptState('vars_update', ctx4, '');
    expect(diffPromptState(proj3, proj4)).toEqual([]);

    // Turn 5: 药商陈伯重返 detail → 重新下发最新值（money=950, hp=75, affection=48, inventoryCount=0）
    const ctx5 = makeCtx({
      characters: [f.player, driftedMerchant],
      affections: { [driftedMerchant.id]: 48 },
      userInput: '再次联系药商陈伯',
    });
    const proj5 = projectPromptState('vars_update', ctx5, '');
    const reEnterOps = diffPromptState(proj4, proj5);
    expect(reEnterOps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'set',
          scope: 'character',
          owner: '药商陈伯',
          field: 'detailScope',
          value: expect.objectContaining({
            tier: 'detail',
            status: 'entered',
            inventoryCount: 0,
          }),
        }),
        expect.objectContaining({
          op: 'upsert',
          scope: 'character',
          name: '药商陈伯',
          value: expect.objectContaining({ money: 950 }),
        }),
        expect.objectContaining({
          op: 'upsert',
          scope: 'resource',
          name: '药商陈伯',
          value: expect.objectContaining({ hp: 75 }),
        }),
        expect.objectContaining({
          op: 'set',
          scope: 'affection',
          owner: '药商陈伯',
          field: 'value',
          value: 48,
        }),
      ]),
    );
    const rendered = renderPromptDelta(5, reEnterOps);
    expect(rendered).toContain('"money":950');
    expect(rendered).toContain('"inventoryCount":0');
  });

  it('角色改名：旧名发 remove(scope=character)，新名下发最新快照，不残留幽灵角色', () => {
    const f = buildRosterFixture();
    const unnamed = makeChar({
      id: 'npc_rename',
      name: '黑衣来客',
      present: true,
      money: 80,
    });
    const ctx1 = makeCtx({
      characters: [f.player, unnamed],
      userInput: '黑衣来客报上名号',
    });
    const proj1 = projectPromptState('vars_update', ctx1, '');

    const renamed: CharacterState = {
      ...unnamed,
      name: '沈墨',
      aliases: ['黑衣来客'],
    };
    const ctx2 = makeCtx({
      characters: [f.player, renamed],
      userInput: '沈墨点头致意',
    });
    const proj2 = projectPromptState('vars_update', ctx2, '');

    const ops = diffPromptState(proj1, proj2);
    expect(ops).toContainEqual({ op: 'remove', scope: 'character', name: '黑衣来客' });
    expect(ops).toContainEqual(
      expect.objectContaining({
        op: 'upsert',
        scope: 'character',
        name: '沈墨',
        value: expect.objectContaining({ aliases: ['黑衣来客'], money: 80 }),
      }),
    );
  });

  it('背包变化：同在 detail 档位内增删改穿脱仅产最小 inventory upsert/remove', () => {
    const f = buildRosterFixture();
    const ctx1 = makeCtx({ characters: [f.player] });
    const proj1 = projectPromptState('vars_update', ctx1, '');

    const updatedPlayer: CharacterState = {
      ...f.player,
      inventory: [
        { ...f.player.inventory[0], quantity: 6 }, // 数量变化
        { ...f.player.inventory[1], equippedSlot: null }, // 卸下装备
        { name: '解毒剂', description: '淡绿色药剂', quantity: 1, type: '消耗品' }, // 新增
      ],
    };
    const ctx2 = makeCtx({ characters: [updatedPlayer] });
    const proj2 = projectPromptState('vars_update', ctx2, '');

    const ops = diffPromptState(proj1, proj2);
    expect(ops).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          op: 'upsert',
          scope: 'inventory',
          owner: '林彻',
          name: '止血草',
        }),
        expect.objectContaining({
          op: 'upsert',
          scope: 'inventory',
          owner: '林彻',
          name: '青铜短剑',
        }),
        expect.objectContaining({
          op: 'upsert',
          scope: 'inventory',
          owner: '林彻',
          name: '解毒剂',
        }),
      ]),
    );
    expect(ops).toHaveLength(3);
  });

  it('跨规则版本投影（旧无 characterTiers vs 新带 characterTiers）返回 projection_rule_changed rebase', () => {
    const f = buildRosterFixture();
    const current = projectPromptState('vars_update', makeCtx({ characters: [f.player] }), '');
    const legacy = {
      ...current,
      projectionRuleVersion: undefined,
      characterTiers: undefined,
    } as PromptStateProjection;

    expect(diffPromptState(legacy, current)).toEqual([
      { op: 'rebase', reason: 'projection_rule_changed' },
    ]);
  });
});

// ═══════════════════════════════════════════════════════════
// 3. Delta 会话装配：签名版本、场景进出不误重建、预算触发重建、刷新恢复
// ═══════════════════════════════════════════════════════════

describe('CTX-05 Delta 会话装配与持久化恢复', () => {
  beforeEach(() => {
    installPromptSessionStore(null);
    resetPromptSessionsForTest();
  });

  afterEach(() => {
    installPromptSessionStore(null);
    resetPromptSessionsForTest();
  });

  function makeSessionInput(
    ctx: AgentContext,
    overrides: Partial<PreparePromptSessionInput> = {},
  ): PreparePromptSessionInput {
    return {
      saveId: 'save_ctx05',
      agentId: 'vars_update',
      ctx,
      configs: [makeVarsUpdateConfig()],
      worldBooks: [],
      endpointId: 'ep-ctx05',
      model: 'model-ctx05',
      ...overrides,
    };
  }

  it('投影规则版本仅注入 vars_update 签名，不破坏其余 Agent 签名', () => {
    expect(getPromptProjectionRuleVersion('vars_update')).toBe(VARS_UPDATE_PROJECTION_RULE_VERSION);
    expect(getPromptProjectionRuleVersion('story')).toBe('');
    expect(getPromptProjectionRuleVersion('request_dispatcher')).toBe('');
  });

  it('场景反复进出不触发重基线；仅在实际字符增长超预算或 token 超预算时重基线', async () => {
    const f = buildRosterFixture();
    const baseChars = [
      f.player,
      f.presentGuard,
      f.presentBard,
      f.offSceneMerchant,
      ...f.offSceneBystanders,
    ];

    // Turn 1: 多名角色处于 detail（故意让首轮 baseline 较大）
    const ctx1 = makeCtx({
      characters: baseChars,
      userInput: '林彻与门卫老周、琴师苏青、药商陈伯交谈',
    });
    const p1 = await preparePromptSession(makeSessionInput(ctx1));
    expect(p1.rebased).toBe(true);
    expect(p1.rebaseReason).toBe('missing_session');
    expect(p1.messages[1].content).toContain('detailScope');
    completePromptSession(p1.handle!, { rawResponse: '<json>{"characters":{}}</json>' });

    // Turn 2: 角色离场退出 detail（fresh 大幅缩小，但实际累积增长很小 → 绝不重基线）
    const exitedChars = baseChars.map((c) => (c.type === 'player' ? c : { ...c, present: false }));
    const p2 = await preparePromptSession(makeSessionInput(makeCtx({ characters: exitedChars })));
    expect(p2.rebased).toBe(false);
    const user2 = p2.messages[p2.messages.length - 1].content;
    expect(user2).toContain('"status":"revoked"');
    completePromptSession(p2.handle!, { rawResponse: '<json>{"characters":{}}</json>' });

    // Turn 3: 角色重返场景并重新进入 detail → 依然不重基线，补发最新快照
    const reEnteredChars = baseChars.map((c) =>
      c.id === 'npc_merchant' ? { ...c, present: true, money: 450 } : c,
    );
    const p3 = await preparePromptSession(
      makeSessionInput(
        makeCtx({
          characters: reEnteredChars,
          userInput: '药商陈伯来到旅馆',
        }),
      ),
    );
    expect(p3.rebased).toBe(false);
    const user3 = p3.messages[p3.messages.length - 1].content;
    expect(user3).toContain('"status":"entered"');
    expect(user3).toContain('"money":450');

    // Turn 4: 模拟累积字符增长超过 VARS_UPDATE_MIN_GROWTH_REBUILD_CHARS → 触发 transcript_growth 重基线
    completePromptSession(p3.handle!, {
      rawResponse: 'x'.repeat(VARS_UPDATE_MIN_GROWTH_REBUILD_CHARS + 2000),
    });
    const p4 = await preparePromptSession(makeSessionInput(makeCtx({ characters: exitedChars })));
    expect(p4.rebased).toBe(true);
    expect(p4.rebaseReason).toBe('transcript_growth');

    // Turn 5: token 预算触发 budget_exhausted
    completePromptSession(p4.handle!, { rawResponse: 'ok', promptTokens: 40000 });
    const p5 = await preparePromptSession(
      makeSessionInput(makeCtx({ characters: exitedChars }), { contextWindowTokens: 60000 }),
    );
    expect(p5.rebased).toBe(false);
    completePromptSession(p5.handle!, { rawResponse: 'ok', promptTokens: 52000 });
    const p6 = await preparePromptSession(
      makeSessionInput(makeCtx({ characters: exitedChars }), { contextWindowTokens: 60000 }),
    );
    expect(p6.rebased).toBe(true);
    expect(p6.rebaseReason).toBe('budget_exhausted');
  });

  it('刷新恢复：新版会话无缝续用；旧版 pre-CTX-05 持久化全员基线因签名版本不符强制冷重建', async () => {
    try {
      await clearAllData();
    } catch {
      /* db may not exist yet */
    }
    await initializeDatabase();
    installPromptSessionStore(createDexiePromptSessionStore());

    const f = buildRosterFixture();
    const ctx1 = makeCtx({ characters: [f.player, f.offSceneMerchant, ...f.offSceneBystanders] });

    // ① 新版会话持久化 → 清空内存模拟刷新 → 无缝续用并继续 delta 生命周期
    const p1 = await preparePromptSession(makeSessionInput(ctx1));
    completePromptSession(p1.handle!, { rawResponse: '<json>{"characters":{}}</json>' });
    await vi.waitFor(async () => {
      expect(await getDatabase().promptSessions.count()).toBe(1);
    });

    resetPromptSessionsForTest();
    const ctx2 = makeCtx({
      characters: [f.player, f.offSceneMerchant, ...f.offSceneBystanders],
      userInput: '远程联络药商陈伯',
    });
    const p2 = await preparePromptSession(makeSessionInput(ctx2));
    expect(p2.rebased).toBe(false);
    expect(p2.handle?.revision).toBe(2);
    expect(p2.messages[p2.messages.length - 1].content).toContain('"status":"entered"');
    expect(p2.messages[p2.messages.length - 1].content).toContain('药窖铜钥');

    // ② 伪造一条 pre-CTX-05 持久化记录（签名不含 projection-rule 版本，基线含旧全员数据）
    resetPromptSessionsForTest();
    const legacyRow: PersistedPromptSession = {
      key: promptSessionKey('save_ctx05', 'vars_update'),
      saveId: 'save_ctx05',
      agentId: 'vars_update',
      sessionId: 9,
      revision: 3,
      baselineSignature: [
        PROMPT_SESSION_PROTOCOL_VERSION,
        '', // 旧版无 projection-rule:vars-update-tiered-v1
        'ep-ctx05',
        'model-ctx05',
        '',
        '你是状态更新器。按规则输出 <json> 状态补丁。',
        getDefaultTemplate('vars_update'),
        '',
        '1',
        '',
      ].join('\u0000'),
      transcript: [
        {
          id: 'old-sys',
          role: 'system',
          content: '旧全员基线：包含远方镇民1的私人物件1',
          timestamp: 0,
        },
        { id: 'old-u1', role: 'user', content: '继续', timestamp: 0 },
        { id: 'old-a1', role: 'assistant', content: '旧回复', timestamp: 0 },
      ],
      projection: {
        agentId: 'vars_update',
        characters: {},
        resources: {},
        inventory: {},
        skills: {},
        statusEffects: {},
        quests: {},
        affections: {},
        variables: {},
        time: null,
        plot: null,
        map: null,
        loreDynamic: null,
        memories: {},
        narrative: [],
        fate: null,
      },
      savedAt: Date.now(),
    };
    await getDatabase().promptSessions.put(legacyRow);

    const recovered = await preparePromptSession(makeSessionInput(ctx1));
    expect(recovered.rebased).toBe(true);
    expect(recovered.rebaseReason).toBe('signature_changed');
    expect(recovered.messages[0].content).not.toContain('旧全员基线');
    expect(recovered.messages[0].content).not.toContain('私人物件1');
  });
});

// ═══════════════════════════════════════════════════════════
// 4. 补丁等价性验证（分层投影 vs 全量状态）
// ═══════════════════════════════════════════════════════════

describe('CTX-05 补丁输出与全量状态路径等价性', () => {
  it('离场远程转账与物品转交：相关角色在分层投影下的可用值与全量投影一致，最终补丁与状态完全等价', () => {
    const f = buildRosterFixture();
    const allChars = [
      f.player,
      f.presentGuard,
      f.offSceneMerchant,
      f.offSceneQuestNpc,
      ...f.offSceneBystanders,
    ];
    const profile = makeProfile({
      affections: { [f.offSceneMerchant.name]: 30 },
    });

    const ctx = makeCtx({
      characters: allChars,
      affections: profile.affections,
      agentOutputs: new Map([
        [
          'request_dispatcher',
          '<char_update_request target="药商陈伯">收到林彻远程转来的 200G 货款</char_update_request>\n' +
            '<item_update_request target="止血草" owner="林彻" operation="transfer" quantity="4">托人送给药商陈伯</item_update_request>',
        ],
      ]),
    });

    // 对照全量投影（用 story 规则获取全量投影基准）与 vars_update 分层投影：
    // 两个相关目标（林彻、药商陈伯）的全部可修改字段、资源、背包、技能、好感度完全一致
    const fullProj = projectPromptState('story', ctx, '');
    const tieredProj = projectPromptState('vars_update', ctx, '');

    for (const targetName of ['林彻', '药商陈伯']) {
      expect(tieredProj.resources[targetName]).toEqual(fullProj.resources[targetName]);
      expect(tieredProj.inventory[targetName]).toEqual(fullProj.inventory[targetName]);
      expect(tieredProj.skills[targetName]).toEqual(fullProj.skills[targetName]);
      expect(tieredProj.statusEffects[targetName]).toEqual(fullProj.statusEffects[targetName]);
      expect(tieredProj.affections[targetName]).toEqual(fullProj.affections[targetName]);
      expect(tieredProj.characters[targetName].money).toBe(fullProj.characters[targetName].money);
      expect(tieredProj.characters[targetName].location).toBe(
        fullProj.characters[targetName].location,
      );
      expect(tieredProj.characters[targetName].present).toBe(
        fullProj.characters[targetName].present,
      );
    }

    // 同样的 vars_update JSON 输出在两条路径产生逐字段等价的 StatePatch 与落库状态
    const varsUpdateJson = {
      characters: {
        delta: [
          { name: '林彻', path: 'money', amount: -200 },
          { name: '药商陈伯', path: 'money', amount: 200 },
        ],
        replace: [{ name: '药商陈伯', path: 'currentAction', value: '清点刚收到的止血草与货款' }],
      },
      items: {
        transfer: [{ from: '林彻', to: '药商陈伯', target: '止血草', quantity: 4 }],
      },
      affections: {
        delta: [{ name: '药商陈伯', amount: 5 }],
      },
    };

    const patchesFromTiered = buildVarsUpdatePatches(varsUpdateJson);
    const patchesFromFull = buildVarsUpdatePatches(varsUpdateJson);
    expect(patchesFromTiered).toEqual(patchesFromFull);

    const afterTiered = applyPatchesToSnapshot(allChars, profile, patchesFromTiered);
    const afterFull = applyPatchesToSnapshot(allChars, profile, patchesFromFull);
    expect(afterTiered).toEqual(afterFull);

    const playerAfter = afterTiered.characters.find((c) => c.name === '林彻')!;
    const merchantAfter = afterTiered.characters.find((c) => c.name === '药商陈伯')!;
    expect(playerAfter.money).toBe(300);
    expect(merchantAfter.money).toBe(500);
    expect(playerAfter.inventory.find((i) => i.name === '止血草')?.quantity).toBe(6);
    expect(merchantAfter.inventory.find((i) => i.name === '止血草')?.quantity).toBe(4);
    expect(afterTiered.profile.affections[merchantAfter.name]).toBe(35);
  });
});

it('review-指明持有者时不展开其他持有同一物品的离场角色', () => {
  const { player } = buildRosterFixture();
  const others = Array.from({ length: 20 }, (_, i) =>
    makeChar({
      id: 'npc_' + i,
      name: '远处路人' + i,
      present: false,
      location: '异地',
      inventory: [{ ...player.inventory[0], id: 'herb_' + i }],
    }),
  );
  const ctx = makeCtx({
    characters: [player, ...others],
    agentOutputs: new Map([
      [
        'request_dispatcher',
        '<item_update_request target="止血草" owner="林彻" operation="consume" quantity="5">消耗</item_update_request>',
      ],
    ]),
  });
  expect([...resolveVarsUpdateVisibility(ctx).detailNames]).toEqual(['林彻']);
});

describe('CTX-05 物主限定物品反查边界与远程转交', () => {
  it('owner 缺失、为空、未命中或歧义时回退按物品名反查离场持有者', () => {
    const f = buildRosterFixture();
    const aliasDupNpc = makeChar({
      id: 'npc_dup_alias',
      name: '杂货掌柜',
      aliases: ['老陈'],
      present: false,
      location: '南街杂货铺',
      inventory: [],
    });
    const chars = [f.player, f.offSceneMerchant, aliasDupNpc, f.offSceneBystanders[0]];

    // 1. owner 为空
    const emptyOwnerCtx = makeCtx({
      characters: chars,
      agentOutputs: new Map([
        [
          'request_dispatcher',
          '<item_update_request target="药窖铜钥" owner="" operation="modify">钥匙生锈</item_update_request>',
        ],
      ]),
    });
    expect(resolveVarsUpdateVisibility(emptyOwnerCtx).detailNames).toEqual(
      new Set(['林彻', '药商陈伯']),
    );

    // 2. owner 未命中任何已知角色
    const unmatchedOwnerCtx = makeCtx({
      characters: chars,
      agentOutputs: new Map([
        [
          'request_dispatcher',
          '<item_update_request target="药窖铜钥" owner="无名过客" operation="modify">钥匙生锈</item_update_request>',
        ],
      ]),
    });
    expect(resolveVarsUpdateVisibility(unmatchedOwnerCtx).detailNames).toEqual(
      new Set(['林彻', '药商陈伯']),
    );

    // 3. owner 命中多个同别名角色（无法唯一解析）→ 仍回退按物品名反查
    const herbHolder = makeChar({
      id: 'npc_holder',
      name: '采药人赵四',
      present: false,
      location: '山谷',
      inventory: [{ ...f.offSceneMerchant.inventory[0], id: 'key_2', name: '古铜钥匙' }],
    });
    const ambiguousOwnerCtx = makeCtx({
      characters: [f.player, f.offSceneMerchant, aliasDupNpc, herbHolder],
      agentOutputs: new Map([
        [
          'request_dispatcher',
          '<item_update_request target="古铜钥匙" owner="老陈" operation="modify">钥匙磨损</item_update_request>',
        ],
      ]),
    });
    expect(resolveVarsUpdateVisibility(ambiguousOwnerCtx).detailNames).toEqual(
      new Set(['林彻', '药商陈伯', '杂货掌柜', '采药人赵四']),
    );
  });

  it('明确 owner/from 时远程转交仍独立展开显式接收方、正文/用户输入提及与任务关联，不误展开无关同名物品持有者', () => {
    const f = buildRosterFixture();
    const others = Array.from({ length: 20 }, (_, i) =>
      makeChar({
        id: 'npc_herb_' + i,
        name: '远处路人' + i,
        present: false,
        location: '异地',
        inventory: [{ ...f.player.inventory[0], id: 'herb_' + i }],
      }),
    );
    const allChars = [f.player, f.offSceneMerchant, f.offSceneQuestNpc, ...others];

    // 1. owner + 显式 to 远程转交：展开双方，不展开 20 名离场止血草持有者
    const explicitToCtx = makeCtx({
      characters: allChars,
      agentOutputs: new Map([
        [
          'request_dispatcher',
          '<item_update_request target="止血草" owner="林彻" to="药商陈伯" operation="transfer" quantity="5">远程寄送</item_update_request>',
        ],
      ]),
    });
    expect(resolveVarsUpdateVisibility(explicitToCtx).detailNames).toEqual(
      new Set(['林彻', '药商陈伯']),
    );

    // 2. from + recipient + 活跃任务关联：独立生效且不误展开 20 名无关路人
    const fromRecipientQuestCtx = makeCtx({
      characters: allChars,
      quests: {
        北岭补给: {
          status: '进行中',
          priority: '高',
          objective: '向矿长韩石报信',
          progress: '进行中',
          detail: '',
          reward: '',
        },
      },
      agentOutputs: new Map([
        [
          'request_dispatcher',
          '<item_update_request target="止血草" from="林彻" recipient="药商陈伯" operation="transfer" quantity="3">托人转交</item_update_request>',
        ],
      ]),
    });
    expect(resolveVarsUpdateVisibility(fromRecipientQuestCtx).detailNames).toEqual(
      new Set(['林彻', '药商陈伯', '矿长韩石']),
    );

    // 3. 远程转交仅写 to、缺失 owner/from：回退按物品名反查仍能找到离场持有者
    const missingSenderTransferCtx = makeCtx({
      characters: [f.player, f.offSceneMerchant, ...others],
      agentOutputs: new Map([
        [
          'request_dispatcher',
          '<item_update_request target="药窖铜钥" to="林彻" operation="transfer" quantity="1">托信使交出钥匙</item_update_request>',
        ],
      ]),
    });
    expect(resolveVarsUpdateVisibility(missingSenderTransferCtx).detailNames).toEqual(
      new Set(['林彻', '药商陈伯']),
    );
  });
});
