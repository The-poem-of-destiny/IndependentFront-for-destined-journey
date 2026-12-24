/**
 * Phase 8: Variable Zone 可见性系统 — 核心模块
 *
 * 职责:
 * 1. 定义 11 Agent × 8 Zone 的可见性矩阵（单一真相来源）
 * 2. buildZoneContext() — 将 AgentContext 扁平字段组装为 8 个 VariableZone
 * 3. filterZoneContent() — 按可见性级别过滤/格式化 zone 内容
 * 4. buildZoneSection() — 为指定 Agent 构建注入 prompt 的 zone 段落
 *
 * 设计原则:
 * - 可见性矩阵是设计时决策，非运行时配置（不需要用户可调）
 * - FULL/NARRATIVE/SUMMARY/KEYS/NONE 五个级别，一个矩阵 + 四个格式化函数
 * - 向后兼容：ctx.zones 未定义时 buildZoneSection 返回空，调用方回退到旧 variableContext()
 */

import type {
  VisibilityLevel,
  ZoneId,
  ZoneVisibilityMatrix,
  VariableZone,
  AgentContext,
  CharacterState,
  InventoryItem,
  Skill,
  StatusEffect,
} from '../types/types';
import type { GameTime } from '../time/time-system';
import { formatCharacterAge } from '../character/character-age';
import {
  parseTagAttributes,
  scanCharDetects,
  scanCharUpdateRequests,
  scanCombatTriggers,
  scanCraftGenRequests,
  scanEntityGenRequests,
  scanItemUpdateRequests,
} from '../story/marker-protocol';

// ═══════════════════════════════════════════════════════════
// Group A: 可见性矩阵
// ═══════════════════════════════════════════════════════════

export const ZONE_IDS: ZoneId[] = [
  'memory',
  'npc',
  'world',
  'quest',
  'craft',
  'combat',
  'outline',
  'variable',
];

/** 11 Agent + 2 v3 兼容 stub 的完整可见性矩阵 */
export const VISIBILITY_MATRIX: Record<string, ZoneVisibilityMatrix> = {
  memory_recall: {
    memory: 'FULL',
    npc: 'KEYS',
    world: 'KEYS',
    quest: 'KEYS',
    craft: 'NONE',
    combat: 'NONE',
    outline: 'NONE',
    variable: 'NONE',
  },
  plot_pre_check: {
    memory: 'SUMMARY',
    // 🔴 2026-10-05：原为 FULL（模板从未渲染 {{CHARACTER_STATE}}，这一格一直是空转的）。
    //    现在模板真的注入了名册，改用 KEYS（名字/种族/类型/层级/位置/在场表）——
    //    pre 需要它来「复用已有角色 vs 计划新角色」，KEYS 表正够，且不含数值/技能/背包。
    npc: 'KEYS',
    world: 'FULL',
    quest: 'FULL',
    craft: 'NONE',
    combat: 'NONE',
    outline: 'FULL',
    variable: 'KEYS',
  },
  // daily_check（Phase 3）：周期/条件结算需要完整角色状态 + 生成规则世界书（《状态规则》
  // 《品质效果限定》等）；剧情大纲与任务与它无关。
  daily_check: {
    memory: 'SUMMARY',
    npc: 'FULL',
    world: 'FULL',
    quest: 'NONE',
    craft: 'NONE',
    combat: 'NONE',
    outline: 'NONE',
    variable: 'KEYS',
  },
  story: {
    memory: 'SUMMARY',
    npc: 'NARRATIVE',
    world: 'FULL',
    quest: 'SUMMARY',
    craft: 'SUMMARY',
    combat: 'FULL',
    outline: 'SUMMARY',
    variable: 'NONE',
  },
  request_dispatcher: {
    memory: 'NONE',
    npc: 'KEYS',
    world: 'FULL',
    quest: 'NONE',
    craft: 'KEYS',
    combat: 'KEYS',
    outline: 'NONE',
    variable: 'FULL',
  },
  vars_update: {
    memory: 'NONE',
    npc: 'FULL',
    world: 'FULL',
    quest: 'NONE',
    craft: 'KEYS',
    combat: 'FULL',
    outline: 'NONE',
    variable: 'NONE',
  },
  memory_summary: {
    memory: 'SUMMARY',
    npc: 'KEYS',
    world: 'SUMMARY',
    quest: 'KEYS',
    craft: 'NONE',
    combat: 'KEYS',
    outline: 'NONE',
    variable: 'NONE',
  },
  plot_post_check: {
    memory: 'SUMMARY',
    npc: 'SUMMARY',
    world: 'FULL',
    quest: 'FULL',
    craft: 'NONE',
    combat: 'SUMMARY',
    outline: 'FULL',
    variable: 'NONE',
  },
  plot_outline: {
    memory: 'NONE',
    npc: 'FULL',
    world: 'FULL',
    quest: 'KEYS',
    craft: 'NONE',
    combat: 'NONE',
    outline: 'FULL',
    variable: 'NONE',
  },
  craft_gen: {
    memory: 'NONE',
    npc: 'SUMMARY',
    world: 'FULL',
    quest: 'NONE',
    craft: 'FULL',
    combat: 'NONE',
    outline: 'NONE',
    variable: 'KEYS',
  },
  // 🔴 2026-10-02 硬改名：char_gen + item_gen 合并为 entity_gen（角色/技能/装备/道具/状态/登神）。
  entity_gen: {
    memory: 'NONE',
    npc: 'KEYS',
    world: 'FULL',
    quest: 'NONE',
    craft: 'NONE',
    combat: 'NONE',
    outline: 'NONE',
    variable: 'KEYS',
  },
  // v3 兼容 stub — 最小可见性
  plot_check: {
    memory: 'NONE',
    npc: 'NONE',
    world: 'NONE',
    quest: 'NONE',
    craft: 'NONE',
    combat: 'NONE',
    outline: 'NONE',
    variable: 'NONE',
  },
  plot_correct: {
    memory: 'NONE',
    npc: 'NONE',
    world: 'NONE',
    quest: 'NONE',
    craft: 'NONE',
    combat: 'NONE',
    outline: 'NONE',
    variable: 'NONE',
  },
};

const DEFAULT_VISIBILITY: ZoneVisibilityMatrix = {
  memory: 'NONE',
  npc: 'NONE',
  world: 'NONE',
  quest: 'NONE',
  craft: 'NONE',
  combat: 'NONE',
  outline: 'NONE',
  variable: 'NONE',
};

/** 获取指定 Agent 的 Zone 可见性矩阵 */
export function getAgentZoneVisibility(agentId: string): ZoneVisibilityMatrix {
  return VISIBILITY_MATRIX[agentId] ?? DEFAULT_VISIBILITY;
}

// ═══════════════════════════════════════════════════════════
// Group B: Zone 组装 — 平面字段 → 8 Zone 字典
// ═══════════════════════════════════════════════════════════

/** 将 AgentContext 中的扁平字段映射为 8 个 VariableZone */
export function buildZoneContext(ctx: AgentContext): Record<ZoneId, VariableZone> {
  const zones: Record<string, VariableZone> = {};

  // --- memory zone ---
  zones.memory = {
    config: { limit: 50, injectAs: 'list' },
    visibility: [],
    content: {
      entries: (ctx.memories ?? []).map((m) => ({
        id: m.id,
        content: m.content,
        hiddenLine: m.hiddenLine,
        keywords: m.keywords,
        importance: m.importance,
        timeRange: m.timeRange,
        relatedCharacterIds: m.relatedCharacterIds,
      })),
    },
  };

  // --- npc zone ---
  // 🔴 2026-09-11：npc zone 现在带**全量**角色（含 present=false），由各格式化级别自己取舍：
  //    · KEYS / FULL = 名册面（dispatcher/entity_gen/vars_update/plot 判「新 vs 已有」、按名寻址）
  //      —— 必须看得见离场者，否则回来的老角色会被当成新人重生成。KEYS 表带 Present 列。
  //    · NARRATIVE / SUMMARY = 场景面（story/plot_post 演当前戏）
  //      —— 仍按 present 过滤（2026-08-08 在场判定断链修复的语义，迁到这里）。
  //    player 恒在场，不受过滤。
  zones.npc = {
    config: { injectAs: 'list' },
    visibility: [],
    content: {
      characters: ctx.characters ?? [],
    },
  };

  // --- world zone ---
  const worldKeys = new Set([
    '时间',
    '位置',
    '天气',
    '季节',
    '月相',
    '纪元',
    'time',
    'location',
    'weather',
    'season',
    'moonPhase',
    'era',
    'timeOfDay',
    'currentRegion',
    'currentFaction',
    'dangerLevel',
  ]);
  const worldContent: Record<string, any> = {};
  for (const k of Object.keys(ctx.variables ?? {})) {
    if (worldKeys.has(k)) worldContent[k] = ctx.variables[k];
  }
  zones.world = {
    config: { injectAs: 'json' },
    visibility: [],
    content: worldContent,
  };

  // --- quest zone ---
  // Phase 10g: 从 SaveProfile.quests 读取，而非旧的 plotEvents
  zones.quest = {
    config: { injectAs: 'list' },
    visibility: [],
    content: {
      quests: ctx.quests ?? {},
    },
  };

  // --- craft zone ---
  // 占位 — `ctx.craftProjects` 目前无生产方（craft-resolver 从未落地），恒为空数组
  zones.craft = {
    config: { limit: 10, injectAs: 'summary' },
    visibility: [],
    content: { projects: ctx.craftProjects ?? [] },
  };

  // --- combat zone ---
  // 战斗使用独立会话，此资料区仅保留空占位。
  zones.combat = {
    config: { injectAs: 'summary' },
    visibility: [],
    content: { active: null },
  };

  // --- outline zone ---
  // `ctx.plotOutline` 由 game-pipeline.loadPlotData 从 DB 挂上（mode≠off 时）
  zones.outline = {
    config: { injectAs: 'summary' },
    visibility: [],
    content: { outline: ctx.plotOutline ?? null, chapters: ctx.plotOutline?.chapters ?? [] },
  };

  // --- variable zone ---
  const sysVars: Record<string, any> = {};
  const userVars: Record<string, any> = {};
  for (const k of Object.keys(ctx.variables ?? {})) {
    if (k.startsWith('sys.') || k.startsWith('user.')) {
      if (k.startsWith('user.')) userVars[k] = ctx.variables[k];
      else sysVars[k] = ctx.variables[k];
    } else if (!worldKeys.has(k)) {
      // 不是世界键的自由变量 → 进合适的桶
      userVars[k] = ctx.variables[k];
    }
  }
  zones.variable = {
    config: { injectAs: 'json' },
    visibility: [],
    content: { sys: sysVars, user: userVars },
  };

  return zones as Record<ZoneId, VariableZone>;
}

// ═══════════════════════════════════════════════════════════
// Group C: Zone 过滤 — 可见性级别分发
// ═══════════════════════════════════════════════════════════

/**
 * 按可见性级别过滤/格式化一个 zone 的内容。
 * @returns 格式化后的字符串，visibility === 'NONE' 时返回 null
 */
export function filterZoneContent(
  zoneId: ZoneId,
  content: Record<string, any>,
  visibility: VisibilityLevel,
  agentId: string,
  ctx?: AgentContext,
): string | null {
  if (zoneId === 'npc' && agentId === 'vars_update' && visibility === 'FULL') {
    const characters: CharacterState[] = content.characters ?? [];
    const tmpl = ctx?.agentConfig?.template;
    const options: VarsUpdateFormatOptions = tmpl
      ? {
          includeInventory: !/\{\{\s*INVENTORY(?::[^}]*)?\s*\}\}/.test(tmpl),
          includeStatusEffects: !/\{\{\s*ACTIVE_EFFECTS(?::[^}]*)?\s*\}\}/.test(tmpl),
          includeSkills: !/\{\{\s*SKILL_STATE(?::[^}]*)?\s*\}\}/.test(tmpl),
        }
      : {
          includeInventory: false,
          includeStatusEffects: true,
          includeSkills: true,
        };
    return formatVarsUpdateCharacterState(characters, ctx, options);
  }
  switch (visibility) {
    case 'NONE':
      return null;
    case 'FULL':
      return formatZoneFull(zoneId, content);
    case 'NARRATIVE':
      return formatZoneNarrative(zoneId, content, ctx);
    case 'SUMMARY':
      return formatZoneSummary(zoneId, content);
    case 'KEYS':
      return formatZoneKeys(zoneId, content);
    default:
      return null;
  }
}

// ═══════════════════════════════════════════════════════════
// Group D: 四个格式化级别
// ═══════════════════════════════════════════════════════════

// ========== FULL ==========

function formatZoneFull(zoneId: ZoneId, content: Record<string, any>): string {
  const zoneHeaders: Record<string, string> = {
    memory: '📜 记忆库 (完整)',
    npc: '👥 角色 (完整)',
    world: '🌍 世界状态 (完整)',
    quest: '📖 剧情事件 (完整)',
    craft: '⚒️ 制作项目 (完整)',
    combat: '⚔️ 战斗状态 (完整)',
    outline: '📚 剧情大纲 (完整)',
    variable: '📦 自由变量 (完整)',
  };
  const header = zoneHeaders[zoneId] ?? zoneId;
  return `${header}\n${JSON.stringify(content, null, 2)}`;
}

// ========== NARRATIVE (story Agent 专用) ==========

/** NARRATIVE 级别 — story Agent 专用，给足叙事信息但剥离数值设计细节 */
function formatZoneNarrative(
  zoneId: ZoneId,
  content: Record<string, any>,
  _ctx?: AgentContext,
): string {
  if (zoneId !== 'npc') {
    // 非 npc zone 走 FULL 路径
    return formatZoneFull(zoneId, content);
  }

  // 场景面：只演在场者（present=false 的离队/远处/退场者不进正文上下文，2026-08-08 语义）
  const characters: CharacterState[] = (content.characters ?? []).filter(
    (c: CharacterState) => c.type === 'player' || c.present !== false,
  );
  if (characters.length === 0) return '';

  const parts: string[] = ['## 👥 在场角色\n'];

  for (const char of characters) {
    parts.push(formatCharacterNarrative(char, _ctx?.gameTime));
    parts.push(''); // blank line between characters
  }

  parts.push(
    '> ⚠️ 以上角色的装备精确数值、技能资源消耗与回合限制、物品效果数值均已剥离。',
    '> 请用自然语言描述效果——描写剑刃的寒光而非其攻击加值，描述伤势的疼痛而非HP数值。',
  );

  return parts.join('\n');
}

/** 格式化单个角色为 NARRATIVE 视图 */
function formatCharacterNarrative(char: CharacterState, now?: GameTime): string {
  const cf = char.customFields ?? {};
  const typeLabel = char.type === 'monster' ? '敌人' : char.name;

  const lines: string[] = [];

  // 基础信息行
  const tierLabel = `T${char.tier} ${char.tierName || ''}`;
  const occupationStr = char.occupation?.length ? ` · 职业: ${char.occupation.join(', ')}` : '';
  const identityStr = char.identity?.length
    ? `  身份: ${char.identity.join(', ')}${occupationStr}`
    : '';
  // M6 T1: 读方切正式字段（规范 §2.1）；customFields 兜底 Task 2 停写后删
  const background = char.background ?? cf.background;
  const personality = char.personality ?? cf.personality;
  const appearance = char.appearance ?? cf.appearance;
  const backgroundStr = background ? `  背景: ${background}` : '';
  const personalityStr = personality ? `  性格: ${personality}` : '';
  const appearanceStr = appearance ? `  外貌: ${appearance}` : '';

  lines.push(`[${typeLabel}] ${char.name} · ${char.race} · ${tierLabel} · Lv.${char.level}`);

  const ageStr = formatCharacterAge(char, now);
  if (ageStr) lines.push(`  年龄: ${ageStr}`);
  if (appearanceStr) lines.push(appearanceStr);
  if (identityStr) lines.push(identityStr);
  if (backgroundStr) lines.push(backgroundStr);
  if (personalityStr) lines.push(personalityStr);
  if (char.goals) lines.push(`  当前目标: ${char.goals}`);
  if (char.aliases?.length) lines.push(`  别名: ${char.aliases.join('、')}`);

  // 五维
  const attr = char.attributes;
  lines.push(
    `  五维: 力量${attr.str} 敏捷${attr.dex} 体质${attr.con} 智力${attr.int} 精神${attr.spi}`,
  );

  // 资源
  lines.push(
    `  HP: ${char.hp}/${char.maxHp}  MP: ${char.mp}/${char.maxMp}  SP: ${char.sp}/${char.maxSp}`,
  );

  // 位置 & 状态
  const statusStr = char.statusEffects?.length
    ? ` · 状态效果: ${char.statusEffects
        .map((s) => {
          const effDesc = s.effectDescriptions
            ? ` [${Object.entries(s.effectDescriptions)
                .map(([k, v]) => `${k}: ${v}`)
                .join(', ')}]`
            : '';
          return `${s.name} — ${s.description || ''}${effDesc}${s.remainingTime != null ? ` (剩余${s.remainingTime}${s.timeUnit || '分钟'})` : ''}`;
        })
        .join('; ')}`
    : ' · 状态效果: 无';
  lines.push(
    `  位置: ${char.location || '未知'} · 状态: ${char.currentAction || '待机中'}${statusStr}`,
  );

  // 金钱
  if (char.money != null) lines.push(`  金钱: ${char.money}G`);

  // 装备 — 剥离 stats 数值，保留 effects 描述
  // M2: 装备 = inventory 中 equippedSlot 非空的物品（规范 §3）
  const equippedItems = (char.inventory ?? []).filter((i) => i.equippedSlot);
  if (equippedItems.length) {
    lines.push('');
    lines.push('  装备:');
    for (const eq of equippedItems) {
      const desc = eq.description ? ` — ${eq.description}` : '';
      const effs = eq.effects
        ? ` [${Object.entries(eq.effects)
            .map(([k, v]) => `${k}: ${v}`)
            .join(', ')}]`
        : '';
      lines.push(`    [${eq.equippedSlot}] ${eq.name}${desc}${effs}`);
      // 不显示 eq.stats (数值设计)
    }
  }

  // 技能 — 剥离 cost/cooldown，保留 effects 描述
  if (char.skills?.length) {
    lines.push('');
    lines.push('  技能:');
    for (const sk of char.skills) {
      const typeLabel = sk.type === 'active' ? '主动' : '被动';
      const effs = sk.effects
        ? ` [${Object.entries(sk.effects)
            .map(([k, v]) => `${k}: ${v}`)
            .join(', ')}]`
        : '';
      lines.push(`    [${typeLabel}] ${sk.name} — ${sk.description || ''}${effs}`);
      // 不显示 sk.cost (SP消耗:15)
      // 不显示 sk.cooldown (冷却:3回合)
    }
  }

  // 背包 — 剥离 stats，保留 effects 描述
  if (char.inventory?.length) {
    const items = char.inventory.map((item) => {
      const rarityStr = item.rarity ? `, ${item.rarity}` : '';
      const typeStr = item.type ? ` (${item.type}${rarityStr})` : '';
      const desc = item.description ? ` — ${item.description}` : '';
      const effs = item.effects
        ? ` [${Object.entries(item.effects)
            .map(([k, v]) => `${k}: ${v}`)
            .join(', ')}]`
        : '';
      return `    ${item.name} ×${item.quantity}${typeStr}${desc}${effs}`;
    });
    lines.push('');
    lines.push('  背包:');
    lines.push(...items);
    // 不显示 item.data.stats (数值效果)
  }

  // 登神长阶 — 仅 enabled + 要素/权能/法则名称列表
  if (char.ascension?.enabled) {
    lines.push('');
    lines.push('  登神长阶:');
    const elementNames = (char.ascension.elements ?? []).map((e) => e.name);
    const authorityNames = (char.ascension.authority ?? []).map((a) => a.name);
    const lawNames = (char.ascension.law ?? []).map((l) => l.name);
    if (elementNames.length) lines.push(`    要素: ${elementNames.join(', ')}`);
    if (authorityNames.length) lines.push(`    权能: ${authorityNames.join(', ')}`);
    if (lawNames.length) lines.push(`    法则: ${lawNames.join(', ')}`);
  }

  // 关系 — 仅在场角色
  const relationships = cf.relationships as Record<string, any> | undefined;
  if (relationships && Object.keys(relationships).length > 0) {
    lines.push('');
    lines.push('  关系:');
    for (const [targetId, rel] of Object.entries(relationships)) {
      if (typeof rel === 'object' && rel !== null) {
        const affinity = rel.affinity != null ? ` (好感度:${rel.affinity})` : '';
        const bond = rel.bond ? `, ${rel.bond}` : '';
        lines.push(`    ${rel.name ?? targetId} — ${rel.status ?? '中立'}${affinity}${bond}`);
      } else {
        lines.push(`    ${targetId} — ${rel}`);
      }
    }
  }

  return lines.join('\n');
}

// ========== SUMMARY ==========

function formatZoneSummary(zoneId: ZoneId, content: Record<string, any>): string {
  switch (zoneId) {
    case 'memory':
      return formatMemorySummary(content);
    case 'npc':
      return formatNpcSummary(content);
    case 'world':
      // world zone is small, FULL ≈ SUMMARY
      return formatZoneFull(zoneId, content);
    case 'quest':
      return formatQuestSummary(content);
    case 'craft':
      return formatCraftSummary(content);
    case 'combat':
      return formatCombatSummary(content);
    case 'outline':
      return formatOutlineSummary(content);
    case 'variable':
      return formatVariableSummary(content);
    default:
      return '';
  }
}

function formatMemorySummary(content: Record<string, any>): string {
  const entries = content.entries ?? [];
  if (entries.length === 0) return '';
  const lines = ['📜 相关记忆'];
  for (const m of entries.slice(0, 10)) {
    const timeStr = m.timeRange ? `${m.timeRange.start}~${m.timeRange.end}` : '';
    const contentPreview = typeof m.content === 'string' ? m.content.slice(0, 200) : '';
    lines.push(`[${m.id}] ${timeStr} | 重要度:${m.importance}`);
    lines.push(`关键词: ${(m.keywords ?? []).join(', ')}`);
    if (contentPreview) lines.push(`正文: ${contentPreview}...`);
    lines.push('');
  }
  // 不显示 hiddenLine
  return lines.join('\n');
}

function formatNpcSummary(content: Record<string, any>): string {
  // 场景面：只演在场者（同 NARRATIVE）
  const characters = (content.characters ?? []).filter(
    (c: CharacterState) => c.type === 'player' || c.present !== false,
  );
  if (characters.length === 0) return '';
  const lines = ['## 👥 在场角色 (摘要)'];
  for (const char of characters) {
    const statusEffects =
      char.statusEffects
        ?.map(
          (s: any) =>
            // 文本时长（durationText）优先：条件型状态不能被说成「永久」
            `${s.name}(${s.durationText ? s.durationText : s.remainingTime != null ? `剩余${s.remainingTime}${s.timeUnit || '分钟'}` : '永久'})`,
        )
        .join(', ') || '无';
    lines.push(
      `[${char.name}] ${char.race} · T${char.tier} ${char.tierName || ''} · Lv.${char.level}`,
      `  HP: ${char.hp}/${char.maxHp}  MP: ${char.mp}/${char.maxMp}  SP: ${char.sp}/${char.maxSp}`,
      `  位置: ${char.location || '未知'} · 状态: ${char.currentAction || '待机中'}`,
      `  状态效果: ${statusEffects}`,
    );
  }
  // 排除: attributes, equipment详情, skills详情, inventory详情, ascension, money
  return lines.join('\n');
}

function formatQuestSummary(content: Record<string, any>): string {
  const quests: Record<string, any> = content.quests ?? {};
  const entries = Object.entries(quests);
  if (entries.length === 0) return '';
  const activeEntries = entries.filter(
    ([, q]: [string, any]) => q.status !== '已完成' && q.status !== '失败',
  );
  if (activeEntries.length === 0) return '';
  const lines = ['📖 活跃任务'];
  for (const [name, q] of activeEntries as [string, any][]) {
    lines.push(`  [${name}] ${q.status || '进行中'} | 优先级:${q.priority || '中'}`);
    if (q.objective) lines.push(`    目标: ${q.objective}`);
    if (q.progress) lines.push(`    进度: ${q.progress}`);
  }
  return lines.join('\n');
}

function formatCraftSummary(content: Record<string, any>): string {
  const projects = (content.projects ?? []).filter(
    (p: any) => p.status === 'completed' || p.status === 'in_progress',
  );
  if (projects.length === 0) return '';
  const lines = ['⚒️ 制作项目'];
  for (const p of projects) {
    lines.push(`[${p.id ?? ''}] ${p.product ?? ''} — ${p.quality ?? ''} (${p.status})`);
    if (p.resultNarrative) lines.push(`  ${p.resultNarrative}`);
  }
  return lines.join('\n');
}

function formatCombatSummary(content: Record<string, any>): string {
  const active = content.active;
  if (!active) return '';
  const lines = ['⚔️ 战斗状态'];
  lines.push(
    `战斗ID: ${active.combatId ?? ''} | 类型: ${active.combatType ?? ''} | 状态: ${active.status ?? ''}`,
  );
  if (active.participants?.length) {
    lines.push('参战方:');
    for (const p of active.participants) {
      lines.push(`  [${p.side}] ${p.name} — HP: ${p.hp}/${p.maxHp}`);
    }
  }
  if (active.summary) lines.push(`摘要: ${active.summary}`);
  return lines.join('\n');
}

function formatOutlineSummary(content: Record<string, any>): string {
  const outline = content.outline;
  const chapters = content.chapters ?? [];
  if (!outline && chapters.length === 0) return '';

  // Only show current chapter's title + ~100 char goal
  const currentChapter =
    chapters.find((c: any) => c.status === 'active' || c.status === 'in_progress') ?? chapters[0];
  if (currentChapter) {
    const lines = ['📚 剧情大纲 (当前章节)'];
    lines.push(`当前进度: ${currentChapter.title ?? ''}`);
    if (currentChapter.summary) lines.push(`目标: ${currentChapter.summary.slice(0, 100)}`);
    return lines.join('\n');
  }
  return '';
}

function formatVariableSummary(content: Record<string, any>): string {
  const sys = content.sys ?? {};
  const factionKeys = Object.keys(sys).filter(
    (k) => k.startsWith('sys.faction_standing') || k.startsWith('sys.region_state'),
  );
  if (factionKeys.length === 0) return '';
  const lines = ['📦 世界观变量'];
  for (const k of factionKeys) {
    lines.push(`  ${k}: ${JSON.stringify(sys[k])}`);
  }
  return lines.join('\n');
}

// ========== KEYS ==========

function formatZoneKeys(zoneId: ZoneId, content: Record<string, any>): string {
  switch (zoneId) {
    case 'memory':
      return formatMemoryKeys(content);
    case 'npc':
      return formatNpcKeys(content);
    case 'world':
      return formatWorldKeys(content);
    case 'quest':
      return formatQuestKeys(content);
    case 'craft':
      return formatCraftKeys(content);
    case 'combat':
      return formatCombatKeys(content);
    case 'outline':
      return formatOutlineKeys(content);
    case 'variable':
      return formatVariableKeys(content);
    default:
      return '';
  }
}

function formatMemoryKeys(content: Record<string, any>): string {
  const entries = content.entries ?? [];
  if (entries.length === 0) return '';
  const lines = ['📜 记忆索引'];
  for (const m of entries) {
    lines.push(`[${m.id}] 重要度:${m.importance} | 关键词: ${(m.keywords ?? []).join(', ')}`);
  }
  return lines.join('\n');
}

function formatNpcKeys(content: Record<string, any>): string {
  const characters = content.characters ?? [];
  if (characters.length === 0) return '';
  return [
    '=== 已有角色 (npc zone — KEYS only) ===',
    '',
    '以下角色已存在于当前存档（含离场者）。新生成角色名必须与此列表无冲突。',
    '',
    '| ID | Name | Race | Type | Tier | Location | Present |',
    '|----|------|------|------|------|----------|---------|',
    ...characters.map(
      (c: CharacterState) =>
        `| ${c.id} | ${c.name} | ${c.race} | ${c.type} | T${c.tier} | ${c.location || '未知'} | ${c.present === true ? '在场' : c.present === false ? '离场' : '—'} |`,
    ),
    '',
    '注意: 上述角色的五维/技能/装备/背包已被安全屏蔽。此列表仅用于重名检查和关系判断。',
  ].join('\n');
}

function formatWorldKeys(content: Record<string, any>): string {
  const time = content.time ?? content['时间'] ?? '';
  const location = content.location ?? content['位置'] ?? '';
  return `🌍 当前世界: 时间=${time}  位置=${location}`;
}

function formatQuestKeys(content: Record<string, any>): string {
  const quests: Record<string, any> = content.quests ?? {};
  const entries = Object.entries(quests);
  if (entries.length === 0) return '';
  const lines = ['📖 任务索引'];
  for (const [name, q] of entries as [string, any][]) {
    lines.push(`  [${name}] ${q.status || '—'} | ${q.priority || '—'}`);
  }
  return lines.join('\n');
}

function formatCraftKeys(content: Record<string, any>): string {
  const projects = content.projects ?? [];
  if (projects.length === 0) return '';
  const lines = ['⚒️ 制作项目索引'];
  for (const p of projects) {
    lines.push(`[${p.id ?? ''}] ${p.product ?? ''} | ${p.status ?? ''}`);
  }
  return lines.join('\n');
}

function formatCombatKeys(content: Record<string, any>): string {
  const active = content.active;
  if (!active) return '';
  const participantNames = (active.participants ?? []).map((p: any) => p.name).join(', ');
  return `⚔️ 活跃战斗: ${active.combatId ?? ''} | 状态:${active.status ?? ''} | 参战方: ${participantNames}`;
}

function formatOutlineKeys(content: Record<string, any>): string {
  const outline = content.outline;
  const chapters = content.chapters ?? [];
  if (chapters.length === 0) return '';
  const lines = ['📚 大纲索引'];
  if (outline?.version != null) lines.push(`版本: v${outline.version}`);
  for (const c of chapters) {
    lines.push(`  [${c.title ?? ''}] ${c.summary?.slice(0, 60) ?? ''}`);
  }
  return lines.join('\n');
}

function formatVariableKeys(content: Record<string, any>): string {
  const sys = content.sys ?? {};
  const user = content.user ?? {};
  const allKeys = [...Object.keys(sys), ...Object.keys(user)];
  if (allKeys.length === 0) return '';
  return `📦 自由变量索引: ${allKeys.join(', ')}`;
}

// ═══════════════════════════════════════════════════════════
// Group E: CTX-05 vars_update 单源分层角色可见性与投影
// ═══════════════════════════════════════════════════════════

/**
 * `vars_update` 分层可见性投影规则版本 —— 纳入 Delta 会话基线签名，
 * 规则演进或从 CTX-05 之前的全员基线恢复时自动触发冷重建。
 */
export const VARS_UPDATE_PROJECTION_RULE_VERSION = 'vars-update-tiered-v1';

/** `vars_update` 三档角色可见级别 */
export type VarsUpdateCharacterTier = 'detail' | 'present' | 'roster';

/** 单个角色在 `vars_update` 分层计划中的归属结果 */
interface VarsUpdateCharacterScopeEntry {
  character: CharacterState;
  tier: VarsUpdateCharacterTier;
  reasons: string[];
}

/** `vars_update` 角色可见性单源筛选结果（CHARACTER_STATE / INVENTORY / ACTIVE_EFFECTS / SKILL_STATE / projectPromptState 共用） */
export interface VarsUpdateVisibilityPlan {
  ruleVersion: string;
  entries: VarsUpdateCharacterScopeEntry[];
  tierByName: Map<string, VarsUpdateCharacterTier>;
  detailNames: Set<string>;
  presentNames: Set<string>;
  rosterNames: Set<string>;
}

/** `formatVarsUpdateCharacterState` 的单源去重选项（避免与独立区块重复展开同一字段） */
export interface VarsUpdateFormatOptions {
  /** 是否在角色详情中展开背包/装备（模板无独立 `{{INVENTORY}}` 时为 true，否则 false） */
  includeInventory?: boolean;
  /** 是否在角色区块中展开状态效果（模板无独立 `{{ACTIVE_EFFECTS}}` 时为 true，否则 false） */
  includeStatusEffects?: boolean;
  /** 是否在角色详情中展开技能（模板无独立 `{{SKILL_STATE}}` 时为 true，否则 false） */
  includeSkills?: boolean;
}

const ITEM_UPDATE_OWNER_ATTRS = ['owner', 'from'] as const;

const ITEM_UPDATE_COUNTERPARTY_ATTRS = [
  'to',
  'recipient',
  'buyer',
  'seller',
  'counterparty',
] as const;

function stringifyOutput(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 判断自由文本是否提及某角色名字或别名（单字名要求边界匹配，防止误命中） */
function textMentionsToken(text: string, token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed || !text) return false;
  if (trimmed.length >= 2) {
    return text.includes(trimmed);
  }
  const escaped = escapeRegExp(trimmed);
  const boundaryRe = new RegExp(
    `(?:^|[\\s,，、:：;；。！？!?"“'‘<>()（）【】\\[\\]/])${escaped}(?:$|[\\s,，、:：;；。！？!?"”'’<>()（）【】\\[\\]/])`,
  );
  return boundaryRe.test(text);
}

/** 精确引用匹配（标记属性 / 归属者 / ID / 主角别名） */
function matchCharactersByRef(
  characters: readonly CharacterState[],
  rawRef: string | undefined,
): CharacterState[] {
  const ref = rawRef?.trim();
  if (!ref) return [];
  if (ref === '主角' || ref === '玩家') {
    return characters.filter((c) => c.type === 'player');
  }
  const matched: CharacterState[] = [];
  for (const c of characters) {
    if (c.name === ref || c.id === ref || c.aliases?.some((a) => a.trim() === ref)) {
      matched.push(c);
    }
  }
  return matched;
}

/** 在文本中扫描被提及的角色（按姓名与长度 ≥2 的别名） */
function findMentionedCharacters(
  characters: readonly CharacterState[],
  text: string,
): CharacterState[] {
  if (!text || text.trim() === '') return [];
  const matched: CharacterState[] = [];
  for (const c of characters) {
    const byName = c.name ? textMentionsToken(text, c.name) : false;
    const byAlias =
      !byName &&
      (c.aliases ?? []).some((alias) => alias.trim().length >= 2 && text.includes(alias.trim()));
    if (byName || byAlias) {
      matched.push(c);
    }
  }
  return matched;
}

function extractOpenTagAttrs(rawContent: string): Record<string, string> {
  const openEnd = rawContent.indexOf('>');
  if (openEnd < 0) return {};
  const openTag = rawContent.slice(0, openEnd);
  const firstSpace = openTag.search(/\s/);
  if (firstSpace < 0) return {};
  return parseTagAttributes(openTag.slice(firstSpace));
}

/**
 * `vars_update` 角色分层筛选唯一真源：
 * - `detail`: 主角、调度器显式更新/物品/交易/生成/制作/战斗目标、被提及的物品归属者与交易双方、
 *   正文或用户输入按名提及者、活跃/本轮提及任务相关角色（含离场按名引用者）。
 * - `present`: 普通在场角色（`present === true` 且未进 `detail`）。
 * - `roster`: 其余离场角色，仅保留轻量名册字段以支持重名检查与离场按名寻址。
 */
export function resolveVarsUpdateVisibility(
  ctx: AgentContext | undefined,
  charactersOverride?: readonly CharacterState[],
): VarsUpdateVisibilityPlan {
  const characters = charactersOverride ?? ctx?.characters ?? [];
  const reasonMap = new Map<CharacterState, Set<string>>();

  const markDetail = (char: CharacterState, reason: string): void => {
    let set = reasonMap.get(char);
    if (!set) {
      set = new Set<string>();
      reasonMap.set(char, set);
    }
    set.add(reason);
  };

  // 1. 主角恒入 detail
  for (const c of characters) {
    if (c.type === 'player') {
      markDetail(c, 'protagonist');
    }
  }

  const dispatcherText = stringifyOutput(ctx?.agentOutputs?.get('request_dispatcher'));
  const storyText = stringifyOutput(ctx?.agentOutputs?.get('story'));
  const userInput = typeof ctx?.userInput === 'string' ? ctx.userInput : '';

  // 2. 调度器结构化标记 + 物品归属者 + 交易对手 + 文本引用
  if (dispatcherText) {
    for (const m of scanCharUpdateRequests(dispatcherText)) {
      for (const c of matchCharactersByRef(characters, m.attributes.target)) {
        markDetail(c, 'dispatcher_char_update');
      }
      for (const c of findMentionedCharacters(characters, m.bodyText)) {
        markDetail(c, 'dispatcher_char_update_ref');
      }
    }

    for (const m of scanItemUpdateRequests(dispatcherText)) {
      const rawAttrs = extractOpenTagAttrs(m.rawContent);
      const resolvedOwners = new Set<CharacterState>();
      let hasExplicitOwnerAttr = false;
      let allOwnerRefsUnique = true;

      for (const attrKey of ITEM_UPDATE_OWNER_ATTRS) {
        const rawRef =
          attrKey === 'owner' ? (m.attributes.owner ?? rawAttrs.owner) : rawAttrs[attrKey];
        const ref = rawRef?.trim();
        if (!ref) continue;
        hasExplicitOwnerAttr = true;
        const matched = matchCharactersByRef(characters, ref);
        if (matched.length !== 1) {
          allOwnerRefsUnique = false;
        }
        for (const c of matched) {
          resolvedOwners.add(c);
          markDetail(c, 'item_owner');
        }
      }

      for (const attrKey of ITEM_UPDATE_COUNTERPARTY_ATTRS) {
        const ref = rawAttrs[attrKey];
        if (!ref) continue;
        for (const c of matchCharactersByRef(characters, ref)) {
          markDetail(c, 'trade_counterparty');
        }
      }

      // 仅在物主缺失或无法唯一解析时按物品名全员反查持有者，避免指定物主后误展开同名物品离场角色
      const hasUniqueOwner =
        hasExplicitOwnerAttr && allOwnerRefsUnique && resolvedOwners.size === 1;
      const itemName = m.attributes.target.trim();
      if (itemName && !hasUniqueOwner) {
        for (const c of characters) {
          if ((c.inventory ?? []).some((item) => item.name === itemName)) {
            markDetail(c, 'item_owner');
          }
        }
      }
      for (const c of findMentionedCharacters(characters, m.bodyText)) {
        markDetail(c, 'trade_counterparty');
      }
    }

    for (const m of scanEntityGenRequests(dispatcherText)) {
      for (const c of matchCharactersByRef(characters, m.attributes.owner)) {
        markDetail(c, 'dispatcher_entity_gen');
      }
      for (const c of matchCharactersByRef(characters, m.attributes.characterName)) {
        markDetail(c, 'dispatcher_entity_gen');
      }
      for (const c of findMentionedCharacters(characters, m.bodyText)) {
        markDetail(c, 'dispatcher_entity_gen_ref');
      }
    }

    for (const m of scanCraftGenRequests(dispatcherText)) {
      for (const c of matchCharactersByRef(characters, m.attributes.characterId)) {
        markDetail(c, 'dispatcher_craft');
      }
      for (const c of findMentionedCharacters(characters, m.bodyText)) {
        markDetail(c, 'dispatcher_craft_ref');
      }
    }

    for (const m of scanCombatTriggers(dispatcherText)) {
      for (const side of [m.allies, m.enemies]) {
        if (!side) continue;
        for (const token of side.split(/[,，、]/)) {
          for (const c of matchCharactersByRef(characters, token)) {
            markDetail(c, 'dispatcher_combat');
          }
        }
      }
    }

    for (const m of scanCharDetects(dispatcherText)) {
      for (const c of matchCharactersByRef(characters, m.characterName)) {
        markDetail(c, 'dispatcher_char_detect');
      }
    }

    for (const c of findMentionedCharacters(characters, dispatcherText)) {
      markDetail(c, 'dispatcher_mentioned');
    }
  }

  // 3. 正文与用户输入提及
  if (storyText) {
    for (const c of findMentionedCharacters(characters, storyText)) {
      markDetail(c, 'story_mentioned');
    }
  }
  if (userInput) {
    for (const c of findMentionedCharacters(characters, userInput)) {
      markDetail(c, 'user_input_mentioned');
    }
  }

  // 4. 任务相关角色（活跃任务，或本轮输出/用户输入点名的任务）
  const turnCombinedText = [dispatcherText, storyText, userInput].filter(Boolean).join('\n');
  for (const [questName, quest] of Object.entries(ctx?.quests ?? {})) {
    if (!quest) continue;
    const isActive = quest.status !== '已完成' && quest.status !== '失败';
    const isReferenced =
      !isActive && questName.trim().length >= 2 && turnCombinedText.includes(questName.trim());
    if (!isActive && !isReferenced) continue;
    const questText = [questName, quest.objective, quest.progress, quest.detail, quest.reward]
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .join('\n');
    for (const c of findMentionedCharacters(characters, questText)) {
      markDetail(c, 'quest_related');
    }
  }

  const entries: VarsUpdateCharacterScopeEntry[] = [];
  const tierByName = new Map<string, VarsUpdateCharacterTier>();
  const detailNames = new Set<string>();
  const presentNames = new Set<string>();
  const rosterNames = new Set<string>();

  for (const c of characters) {
    const reasons = reasonMap.get(c);
    let tier: VarsUpdateCharacterTier;
    let reasonList: string[];
    if (reasons && reasons.size > 0) {
      tier = 'detail';
      reasonList = [...reasons];
      if (c.name) detailNames.add(c.name);
    } else if (c.present === true) {
      tier = 'present';
      reasonList = ['present'];
      if (c.name) presentNames.add(c.name);
    } else {
      tier = 'roster';
      reasonList = ['off_scene_roster'];
      if (c.name) rosterNames.add(c.name);
    }
    if (c.name && !tierByName.has(c.name)) {
      tierByName.set(c.name, tier);
    }
    entries.push({ character: c, tier, reasons: reasonList });
  }

  return {
    ruleVersion: VARS_UPDATE_PROJECTION_RULE_VERSION,
    entries,
    tierByName,
    detailNames,
    presentNames,
    rosterNames,
  };
}

/** 名册档字段（全员保留，用于重名检查与离场按名寻址） */
export function projectVarsUpdateRosterFields(char: CharacterState): Record<string, unknown> {
  const out: Record<string, unknown> = {
    type: char.type,
    race: char.race,
    identity: char.identity ?? [],
    location: char.location || '',
    present: char.present === true,
  };
  if (char.aliases && char.aliases.length > 0) {
    out.aliases = char.aliases;
  }
  return out;
}

/** 普通在场档字段（名册 + 关键资源外的基础行动与经济状态） */
export function projectVarsUpdatePresentFields(char: CharacterState): Record<string, unknown> {
  return {
    ...projectVarsUpdateRosterFields(char),
    tier: char.tier,
    tierName: char.tierName || '',
    level: char.level,
    money: char.money,
    currentAction: char.currentAction || '',
  };
}

/** 详情档可修改基础字段（与 `UPDATE_CHAR_WHITELIST` 对齐，剥离内部 id/saveId/customFields/未启用登神） */
export function projectVarsUpdateDetailFields(char: CharacterState): Record<string, unknown> {
  const out: Record<string, unknown> = {
    type: char.type,
    race: char.race,
    identity: char.identity ?? [],
    occupation: char.occupation ?? [],
    tier: char.tier,
    tierName: char.tierName || '',
    level: char.level,
    totalExp: char.totalExp,
    expToNext: char.expToNext,
    attributes: char.attributes,
    freeAttrPoints: char.freeAttrPoints,
    money: char.money,
    location: char.location || '',
    present: char.present === true,
    adventurerRank: char.adventurerRank || '',
    currentAction: char.currentAction || '',
  };

  if (char.maxHpBonus !== undefined) out.maxHpBonus = char.maxHpBonus;
  if (char.maxMpBonus !== undefined) out.maxMpBonus = char.maxMpBonus;
  if (char.maxSpBonus !== undefined) out.maxSpBonus = char.maxSpBonus;
  if (char.ascension?.enabled) out.ascension = char.ascension;
  if (char.bloodlineIds && char.bloodlineIds.length > 0) out.bloodlineIds = char.bloodlineIds;
  if (char.quantity !== undefined) out.quantity = char.quantity;
  if (char.aliases && char.aliases.length > 0) out.aliases = char.aliases;
  if (char.goals) out.goals = char.goals;
  if (char.gender) out.gender = char.gender;
  if (char.outfit) out.outfit = char.outfit;
  if (char.thoughts) out.thoughts = char.thoughts;
  if (char.appearance) out.appearance = char.appearance;
  if (char.background) out.background = char.background;
  if (char.personality) out.personality = char.personality;

  return out;
}

/** 普通在场档的状态效果紧凑摘要（单源：供 CHARACTER_STATE / ACTIVE_EFFECTS / projectPromptState 共用） */
export function projectVarsUpdatePresentStatusSummary(
  effect: StatusEffect,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: effect.name,
    category: effect.category,
    remainingTime: effect.remainingTime,
    timeUnit: effect.timeUnit,
  };
  if (effect.durationText) out.durationText = effect.durationText;
  return out;
}

function formatStatusDuration(effect: StatusEffect): string {
  if (effect.durationText) return effect.durationText;
  if (effect.remainingTime != null)
    return `剩余${effect.remainingTime}${effect.timeUnit || '分钟'}`;
  return '永久';
}

function formatVarsUpdateInventoryItemLine(item: InventoryItem): string {
  const parts: string[] = [`${item.name} ×${item.quantity}`];
  if (item.equippedSlot) parts.push(`[已装备:${item.equippedSlot}]`);
  const meta: string[] = [];
  if (item.type) meta.push(item.type);
  if (item.rarity) meta.push(item.rarity);
  if (meta.length > 0) parts.push(`(${meta.join(', ')})`);
  if (item.durability != null) {
    parts.push(
      item.maxDurability != null
        ? `耐久:${item.durability}/${item.maxDurability}`
        : `耐久:${item.durability}`,
    );
  }
  if (item.description) parts.push(`— ${item.description}`);
  if (item.stats && Object.keys(item.stats).length > 0) {
    parts.push(
      `[数值:${Object.entries(item.stats)
        .map(([k, v]) => `${k}:${v}`)
        .join(', ')}]`,
    );
  }
  if (item.effects && Object.keys(item.effects).length > 0) {
    parts.push(
      `[效果:${Object.entries(item.effects)
        .map(([k, v]) => `${k}:${v}`)
        .join(', ')}]`,
    );
  }
  if (item.tags && item.tags.length > 0) {
    parts.push(`[标签:${item.tags.join(',')}]`);
  }
  return `  ${parts.join(' ')}`;
}

function formatVarsUpdateSkillLine(skill: Skill): string {
  const typeLabel = skill.type === 'active' ? '主动' : skill.type === 'passive' ? '被动' : '';
  const head = typeLabel ? `[${typeLabel}] ${skill.name}` : skill.name;
  const meta: string[] = [];
  if (skill.level != null) meta.push(`Lv.${skill.level}`);
  if (skill.costText) meta.push(`消耗:${skill.costText}`);
  else if (skill.cost) meta.push(`消耗:${skill.cost.amount}${skill.cost.type}`);
  if (skill.cooldown != null) meta.push(`冷却:${skill.cooldown}`);
  const metaStr = meta.length > 0 ? ` (${meta.join(', ')})` : '';
  const desc = skill.description ? ` — ${skill.description}` : '';
  const effs =
    skill.effects && Object.keys(skill.effects).length > 0
      ? ` [${Object.entries(skill.effects)
          .map(([k, v]) => `${k}:${v}`)
          .join(', ')}]`
      : '';
  return `  ${head}${metaStr}${desc}${effs}`;
}

function formatVarsUpdateStatusDetailLine(effect: StatusEffect): string {
  const stacks = effect.stacks > 1 ? ` ×${effect.stacks}` : '';
  const source = effect.source ? ` 来源:${effect.source}` : '';
  const desc = effect.description ? ` — ${effect.description}` : '';
  const effDesc =
    effect.effectDescriptions && Object.keys(effect.effectDescriptions).length > 0
      ? ` [${Object.entries(effect.effectDescriptions)
          .map(([k, v]) => `${k}:${v}`)
          .join(', ')}]`
      : '';
  return `  ${effect.name}[${effect.category}]${stacks} (${formatStatusDuration(effect)})${source}${desc}${effDesc}`;
}

/**
 * 渲染 `vars_update` 的 `{{CHARACTER_STATE}}` 三档视图：
 * 1) 全员名册（含离场者，用于重名检查与按名寻址）
 * 2) 普通在场角色摘要（关键资源 / 行动 / 状态摘要）
 * 3) 本轮详情角色（完整可修改字段；若存在独立背包/状态/技能区块则不重复展开）
 */
export function formatVarsUpdateCharacterState(
  characters: readonly CharacterState[],
  ctx?: AgentContext,
  options: VarsUpdateFormatOptions = {},
): string {
  if (characters.length === 0) return '';
  const includeInventory = options.includeInventory === true;
  const includeStatusEffects = options.includeStatusEffects !== false;
  const includeSkills = options.includeSkills !== false;

  const plan = resolveVarsUpdateVisibility(ctx, characters);
  const lines: string[] = [];

  // 1. 全员名册
  const hasAliases = plan.entries.some((e) => (e.character.aliases?.length ?? 0) > 0);
  lines.push('## 👥 全员名册（重名检查与离场按名寻址）');
  if (hasAliases) {
    lines.push('| 姓名 | 类型 | 身份 | 位置 | 在场 | 别名 |');
    lines.push('|------|------|------|------|------|------|');
  } else {
    lines.push('| 姓名 | 类型 | 身份 | 位置 | 在场 |');
    lines.push('|------|------|------|------|------|');
  }
  for (const { character: c } of plan.entries) {
    const identity = c.identity?.length ? c.identity.join('、') : '—';
    const present = c.present === true ? '在场' : '离场';
    const loc = c.location || '未知';
    if (hasAliases) {
      const aliases = c.aliases?.length ? c.aliases.join('、') : '—';
      lines.push(`| ${c.name} | ${c.type} | ${identity} | ${loc} | ${present} | ${aliases} |`);
    } else {
      lines.push(`| ${c.name} | ${c.type} | ${identity} | ${loc} | ${present} |`);
    }
  }

  // 2. 普通在场角色摘要
  const presentEntries = plan.entries.filter((e) => e.tier === 'present');
  if (presentEntries.length > 0) {
    lines.push('');
    lines.push('## 📍 普通在场角色摘要');
    for (const { character: c } of presentEntries) {
      lines.push(
        `[${c.name}] ${c.race} · T${c.tier} ${c.tierName || ''} · Lv.${c.level} | HP:${c.hp}/${c.maxHp} MP:${c.mp}/${c.maxMp} SP:${c.sp}/${c.maxSp} | 金钱:${c.money}G`,
      );
      const statusPart = includeStatusEffects
        ? ` | 状态效果: ${
            c.statusEffects?.length
              ? c.statusEffects
                  .map((s) => `${s.name}[${s.category}](${formatStatusDuration(s)})`)
                  .join('; ')
              : '无'
          }`
        : '';
      lines.push(
        `  位置: ${c.location || '未知'} | 行动: ${c.currentAction || '待机中'}${statusPart}`,
      );
    }
  }

  // 3. 本轮详情角色
  const detailEntries = plan.entries.filter((e) => e.tier === 'detail');
  if (detailEntries.length > 0) {
    lines.push('');
    lines.push('## 🎯 本轮详情角色（完整可修改状态）');
    if (!includeInventory) {
      lines.push(
        '> 注：详情角色的完整背包与装备统一见 <已有物品> 区块（单一真源，此处不重复展开）。',
      );
    }
    for (const { character: c } of detailEntries) {
      const presenceLabel = c.present === true ? '在场' : '离场';
      lines.push(
        `### [${c.name}] (${c.type} · ${c.race} · T${c.tier} ${c.tierName || ''} · Lv.${c.level} · ${presenceLabel})`,
      );
      const payload: Record<string, unknown> = {
        ...projectVarsUpdateDetailFields(c),
        hp: c.hp,
        maxHp: c.maxHp,
        mp: c.mp,
        maxMp: c.maxMp,
        sp: c.sp,
        maxSp: c.maxSp,
      };
      const affection = ctx?.affections?.[c.name] ?? ctx?.affections?.[c.id];
      if (typeof affection === 'number') {
        payload.affection = affection;
      }
      lines.push(JSON.stringify(payload));

      if (includeSkills && (c.skills?.length ?? 0) > 0) {
        lines.push('  技能:');
        for (const sk of c.skills) lines.push(formatVarsUpdateSkillLine(sk));
      }
      if (includeStatusEffects && (c.statusEffects?.length ?? 0) > 0) {
        lines.push('  状态效果:');
        for (const se of c.statusEffects) lines.push(formatVarsUpdateStatusDetailLine(se));
      }
      if (includeInventory) {
        if ((c.inventory?.length ?? 0) > 0) {
          lines.push('  背包与装备:');
          for (const item of c.inventory) lines.push(formatVarsUpdateInventoryItemLine(item));
        } else {
          lines.push('  背包与装备: (空)');
        }
      }
    }
  }

  return lines.join('\n');
}

/** 渲染 `vars_update` 独立 `{{INVENTORY}}` 区块（仅展开 detail 角色，单源权威背包与装备） */
export function formatVarsUpdateInventory(ctx: AgentContext): string {
  const characters = ctx.characters ?? [];
  if (characters.length === 0) return '';
  const plan = resolveVarsUpdateVisibility(ctx, characters);
  const detailChars = plan.entries.filter((e) => e.tier === 'detail').map((e) => e.character);
  if (detailChars.length === 0) return '';

  const lines: string[] = [];
  for (const char of detailChars) {
    const inv = char.inventory ?? [];
    if (inv.length === 0) {
      lines.push(`[${char.name}] 背包: (空)`);
      continue;
    }
    lines.push(`[${char.name}] 背包:`);
    for (const item of inv) {
      lines.push(formatVarsUpdateInventoryItemLine(item));
    }
  }
  return lines.join('\n');
}

/** 渲染 `vars_update` 独立 `{{ACTIVE_EFFECTS}}` 区块（detail 展开详情，present 给摘要，roster 略过） */
export function formatVarsUpdateActiveEffects(ctx: AgentContext): string {
  const characters = ctx.characters ?? [];
  if (characters.length === 0) return '';
  const plan = resolveVarsUpdateVisibility(ctx, characters);
  const lines: string[] = [];
  for (const { character: char, tier } of plan.entries) {
    if (tier === 'roster') continue;
    const effects = char.statusEffects ?? [];
    if (effects.length === 0) continue;
    if (tier === 'detail') {
      lines.push(`[${char.name}] 状态效果:`);
      for (const effect of effects) {
        lines.push(formatVarsUpdateStatusDetailLine(effect));
      }
    } else {
      const summary = effects
        .map((e) => `${e.name}[${e.category}] (${formatStatusDuration(e)})`)
        .join('; ');
      lines.push(`[${char.name}] 状态效果(摘要): ${summary}`);
    }
  }
  return lines.join('\n');
}

/** 渲染 `vars_update` 独立 `{{SKILL_STATE}}` 区块（仅展开 detail 角色技能） */
export function formatVarsUpdateSkillState(ctx: AgentContext): string {
  const characters = ctx.characters ?? [];
  if (characters.length === 0) return '';
  const plan = resolveVarsUpdateVisibility(ctx, characters);
  const lines: string[] = [];
  for (const { character: char, tier } of plan.entries) {
    if (tier !== 'detail') continue;
    const skills = char.skills ?? [];
    if (skills.length === 0) continue;
    lines.push(`[${char.name}] 技能:`);
    for (const sk of skills) {
      lines.push(formatVarsUpdateSkillLine(sk));
    }
  }
  return lines.join('\n');
}

// 🪦 Q-04：Group E（buildZoneSection/wrapZoneSection）与 Group F（filterNpcForTarget/
//    filterNonTargets）已删除。buildZoneSection 唯一的调用点是 agent-templates 的
//    buildFallbackMessages，随该函数一起退场；Group F 两个私有过滤器只服务它。
//    现役的 zone 注入面是 placeholder-registry 的 {{CHARACTER_STATE}}（走 buildZoneContext
//    + filterZoneContent，两者仍在本文件里）。
