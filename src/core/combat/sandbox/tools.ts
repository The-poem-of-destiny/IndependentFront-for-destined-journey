/**
 * 战斗沙盒工具面（Phase 2 战斗重写）
 *
 * 单一 DM Agent 用这些工具维护权威 `CombatState`，并用 Code 侧纯函数做随机与计算。
 *
 * 🔴 失败一律 throw（承 agent-tools Q-14 口径）：agent-client 的既有 catch 会把异常
 *    包成 `{"error": message}` 的 tool 消息回喂模型；工具层不再自造第二种失败形状。
 * 🔴 骰值一律由 Code 掷（roll_* 工具），AI 禁止自带骰值 —— 与 v3「内核禁 Math.random，
 *    随机源在内核外」同一条口径。
 */

import { z } from 'zod';
import type {
  CharacterState,
  CombatParticipant,
  DamageType,
  ToolDefinition,
  ToolResult,
} from '../../types/types';
import { d100, d20, parseDiceFormula, roll, rollDie } from '../../utils/dice';
import { safeKey } from '../../turn/actions/shared';
import { runDamagePipeline } from '../combat-damage';
import { rollInitiative } from '../combat-turn';
import {
  addCombatUnit,
  addStatusEffect,
  applyOps,
  removeCombatUnit,
  removeStatusEffect,
  setCombatMeta,
} from './state';
import type {
  CombatSide,
  CombatState,
  CombatStatusEffect,
  CombatUnit,
  CombatUnitOp,
} from './types';

const DAMAGE_TYPES: DamageType[] = ['物理', '能量', '精神', '真实'];

// ═══════════════════════════════════════════════════════════
// 安全算术求值（只认数字 / 四则 / 括号）
// ═══════════════════════════════════════════════════════════

type ArithToken = number | '+' | '-' | '*' | '/' | '(' | ')';

function tokenizeArithmetic(expression: string): ArithToken[] {
  const tokens: ArithToken[] = [];
  let i = 0;
  while (i < expression.length) {
    const ch = expression[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '(' || ch === ')') {
      tokens.push(ch);
      i += 1;
      continue;
    }
    const match = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(expression.slice(i));
    if (!match) {
      throw new Error(`calc 只接受数字与 + - * / ( )，无法解析: "${ch}"`);
    }
    tokens.push(Number(match[0]));
    i += match[0].length;
  }
  return tokens;
}

/**
 * 安全纯算术表达式求值：只认十进制数字、`+ - * /`、括号与一元正负号。
 * 不 eval、不认变量/函数/标识符，除零与非有限结果直接 throw。
 */
export function evaluateArithmetic(expression: string): number {
  const tokens = tokenizeArithmetic(expression);
  if (tokens.length === 0) throw new Error('calc 表达式为空');
  let pos = 0;
  const peek = (): ArithToken | undefined => tokens[pos];
  const next = (): ArithToken | undefined => tokens[pos++];

  function parseFactor(): number {
    const tok = peek();
    if (tok === '-') {
      next();
      return -parseFactor();
    }
    if (tok === '+') {
      next();
      return parseFactor();
    }
    if (tok === '(') {
      next();
      const value = parseExpression();
      if (next() !== ')') throw new Error('calc 括号不匹配');
      return value;
    }
    if (typeof tok === 'number') {
      next();
      return tok;
    }
    throw new Error(`calc 无法解析的片段: ${String(tok)}`);
  }

  function parseTerm(): number {
    let value = parseFactor();
    while (peek() === '*' || peek() === '/') {
      const op = next();
      const rhs = parseFactor();
      if (op === '*') value *= rhs;
      else {
        if (rhs === 0) throw new Error('calc 除以零');
        value /= rhs;
      }
    }
    return value;
  }

  function parseExpression(): number {
    let value = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const rhs = parseTerm();
      value = op === '+' ? value + rhs : value - rhs;
    }
    return value;
  }

  const result = parseExpression();
  if (pos !== tokens.length) throw new Error(`calc 表达式含多余内容: ${expression}`);
  if (!Number.isFinite(result)) throw new Error('calc 结果非有限数');
  return result;
}

// ═══════════════════════════════════════════════════════════
// 工具定义（OpenAI function schema）
// ═══════════════════════════════════════════════════════════

export const COMBAT_SANDBOX_TOOL_DEFINITIONS: ToolDefinition[] = [
  // ── 状态维护 ──
  {
    type: 'function',
    function: {
      name: 'combat_add_unit',
      description:
        '向战斗加入一个单位（召唤物/援军/临时对手）。从存档角色参战时由 Code 开局建好，中途新增走这里。名字即键，重名覆盖。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '单位名' },
          side: { type: 'string', enum: ['ally', 'enemy'], description: '阵营' },
          tier: { type: 'integer', description: '生命层级 1-7' },
          level: { type: 'integer', description: '等级' },
          race: { type: 'string', description: '种族' },
          hp: { type: 'integer', description: '当前 HP（缺省=上限）' },
          maxHp: { type: 'integer', description: 'HP 上限（缺省按 tier 推演）' },
          mp: { type: 'integer' },
          maxMp: { type: 'integer' },
          sp: { type: 'integer' },
          maxSp: { type: 'integer' },
          attributes: {
            type: 'object',
            properties: {
              str: { type: 'integer' },
              dex: { type: 'integer' },
              con: { type: 'integer' },
              int: { type: 'integer' },
              spi: { type: 'integer' },
            },
          },
          pos: { type: 'number', description: '战场坐标/排位' },
          morale: { type: 'string', description: '战意：steady/shaken/wavering/routing' },
        },
        required: ['name', 'side'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'combat_update_unit',
      description:
        '修改单位字段（批量操作）。field 可用顶层字段（hp/maxHp/mp/maxMp/sp/maxSp/pos/facing/slots.attack/slots.action/alive/canAct/morale/attributes.str 等）或 extras.<键>（战斗局部标量）。op=set/inc/dec/remove。违规（负数/超上限）会被记日志但照写。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '单位名' },
          ops: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                op: { type: 'string', enum: ['set', 'inc', 'dec', 'remove'] },
                field: { type: 'string' },
                value: {},
              },
              required: ['op', 'field'],
            },
          },
        },
        required: ['name', 'ops'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'combat_remove_unit',
      description: '移除单位（退场/彻底移除）。同时从行动轴摘除。',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: '单位名' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'combat_add_status',
      description:
        '给单位挂/刷新一个状态效果（同名覆盖）。tempSource 标 蓄力/定位/临时 表示战斗临时效果（终局丢弃）。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '单位名' },
          status: {
            type: 'object',
            properties: {
              name: { type: 'string', description: '状态名' },
              description: { type: 'string' },
              category: { type: 'string', enum: ['增益', '减益', '特殊'] },
              stacks: { type: 'integer' },
              remainingTime: { type: ['integer', 'null'] },
              durationText: { type: 'string', description: '条件时长原文，有数值时长时省略' },
              timeUnit: { type: 'string', enum: ['回合', '分钟', '小时'] },
              source: { type: 'string' },
              tempSource: { type: 'string', enum: ['蓄力', '定位', '临时'] },
              effects: { type: 'object' },
            },
            required: ['name'],
          },
        },
        required: ['name', 'status'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'combat_remove_status',
      description: '移除单位身上的某个状态效果。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '单位名' },
          statusName: { type: 'string', description: '状态名' },
        },
        required: ['name', 'statusName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'combat_set_meta',
      description:
        '合并写战斗元信息（round/combatType/environment/coordinateRange/actionOrder/phase/regions/outcome/notes 等）。终局时把 phase 置为 "ended" 并写 outcome；有 FP 获得规则时写 fpReward。',
      parameters: {
        type: 'object',
        properties: { patch: { type: 'object', description: '要合并的元信息字段' } },
        required: ['patch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'combat_write_summary',
      description:
        '🔴 终局时调用一次：用**一段自然语言**复述这整场战斗（谁和谁交手、过程与结果、我方现在的状况），供主叙事 AI 接着往下写。像讲故事一样，**不要罗列数值或面板**。',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: '整场战斗的自然语言简述（一段话）' },
        },
        required: ['summary'],
      },
    },
  },
  // ── 只读查询 ──
  {
    type: 'function',
    function: {
      name: 'get_character',
      description:
        '只读查询某个参战/存档角色的层级、等级、种族、五维、资源、技能、装备与状态效果。name 用单位名。',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: '角色/单位名' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_inventory',
      description: '只读查询某个存档角色的背包物品清单。name 用角色名。',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: '角色名' } },
        required: ['name'],
      },
    },
  },

  // ── 骰子（Code 掷）──
  {
    type: 'function',
    function: {
      name: 'roll_d20',
      description: '掷 d20（Code 真实随机）。禁止自己编骰值。支持加值/优势/劣势。',
      parameters: {
        type: 'object',
        properties: {
          modifier: { type: 'integer' },
          advantage: { type: 'boolean' },
          disadvantage: { type: 'boolean' },
          reason: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'roll_d100',
      description: '掷 d100（Code 真实随机）。',
      parameters: {
        type: 'object',
        properties: { modifier: { type: 'integer' }, reason: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'roll_dice',
      description: '掷任意骰式，如 2d6 / 3d8+2 / 4d6（Code 真实随机）。',
      parameters: {
        type: 'object',
        properties: {
          formula: { type: 'string' },
          modifier: { type: 'integer' },
          reason: { type: 'string' },
        },
        required: ['formula'],
      },
    },
  },

  // ── 计算 ──
  {
    type: 'function',
    function: {
      name: 'calc',
      description: '安全纯算术求值：只认数字与 + - * / ( )。用于协议公式的确定性计算。',
      parameters: {
        type: 'object',
        properties: { expression: { type: 'string' } },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calc_damage',
      description:
        '跑完整 8 步伤害管线（Code 纯函数），返回逐步分解与最终伤害。参数对应世界书伤害公式，缺省按 0/1 兜底。',
      parameters: {
        type: 'object',
        properties: {
          relevantAttribute: { type: 'integer', description: '关联属性值' },
          attackerTier: { type: 'integer' },
          skillPower: { type: 'integer' },
          weaponAtk: { type: 'integer' },
          multiHitCount: { type: 'integer' },
          defenderDefense: { type: 'integer' },
          penetrationRate: { type: 'number', description: '穿透率 0~1' },
          damageType: { type: 'string', enum: ['物理', '能量', '精神', '真实'] },
          defenderAttributes: {
            type: 'object',
            properties: {
              str: { type: 'integer' },
              dex: { type: 'integer' },
              con: { type: 'integer' },
              int: { type: 'integer' },
              spi: { type: 'integer' },
            },
          },
          ratingCoefficient: { type: 'number' },
          intentionCoefficient: { type: 'number' },
          drRate: { type: 'number' },
          isClusterTarget: { type: 'boolean' },
          fixedDamageBonus: { type: 'integer' },
        },
        required: ['relevantAttribute', 'attackerTier'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calc_initiative',
      description: '按协议先攻公式（敏捷 + d20 + 修正）计算行动顺序值。不传 d20 时由 Code 掷。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          dex: { type: 'integer', description: '敏捷' },
          tier: { type: 'integer' },
          level: { type: 'integer' },
          speedModifiers: { type: 'array', items: { type: 'number' } },
          fixedInitiativeBonus: { type: 'number' },
          canAct: { type: 'boolean' },
          d20: { type: 'integer', description: '指定骰值（不传=Code 掷）' },
        },
        required: ['dex'],
      },
    },
  },
];

// ═══════════════════════════════════════════════════════════
// 参数解析
// ═══════════════════════════════════════════════════════════

function statusFromArgs(raw: unknown): CombatStatusEffect {
  if (!raw || typeof raw !== 'object') throw new Error('combat_add_status: status 必须是对象');
  const r = raw as Record<string, unknown>;
  if (!r.name) throw new Error('combat_add_status: status.name 必填');
  const out: CombatStatusEffect = { name: String(r.name) };
  if (r.description !== undefined) out.description = String(r.description);
  if (r.category !== undefined) out.category = r.category as CombatStatusEffect['category'];
  if (r.stacks !== undefined) out.stacks = Number(r.stacks);
  if (r.remainingTime !== undefined) {
    // 解析不出有限数值（如 `"3回合"`）归 null=无时长，免得 NaN 让终局结算整批被拒
    const time = r.remainingTime === null ? null : Number(r.remainingTime);
    out.remainingTime = time !== null && Number.isFinite(time) ? time : null;
  }
  if (typeof r.durationText === 'string' && r.durationText.trim() && out.remainingTime == null) {
    out.remainingTime = null;
    out.durationText = r.durationText.trim();
  }
  if (r.timeUnit !== undefined) out.timeUnit = r.timeUnit as CombatStatusEffect['timeUnit'];
  if (r.source !== undefined) out.source = String(r.source);
  if (r.tempSource !== undefined) out.tempSource = r.tempSource as CombatStatusEffect['tempSource'];
  if (r.effects !== undefined) out.effects = r.effects as Record<string, number>;
  return out;
}

function unitFromAddArgs(args: Record<string, any>): {
  name: string;
  side: CombatSide;
  tier?: number;
  level?: number;
  race?: string;
  hp?: number;
  maxHp?: number;
  mp?: number;
  maxMp?: number;
  sp?: number;
  maxSp?: number;
  attributes?: Partial<CombatUnit['attributes']>;
  pos?: number;
  morale?: CombatUnit['morale'];
} {
  if (!args.name) throw new Error('combat_add_unit: 缺少 name');
  if (args.side !== 'ally' && args.side !== 'enemy') {
    throw new Error(`combat_add_unit: side 必须是 ally/enemy，收到 "${String(args.side)}"`);
  }
  return {
    name: String(args.name),
    side: args.side,
    tier: args.tier !== undefined ? Number(args.tier) : undefined,
    level: args.level !== undefined ? Number(args.level) : undefined,
    race: args.race !== undefined ? String(args.race) : undefined,
    hp: args.hp !== undefined ? Number(args.hp) : undefined,
    maxHp: args.maxHp !== undefined ? Number(args.maxHp) : undefined,
    mp: args.mp !== undefined ? Number(args.mp) : undefined,
    maxMp: args.maxMp !== undefined ? Number(args.maxMp) : undefined,
    sp: args.sp !== undefined ? Number(args.sp) : undefined,
    maxSp: args.maxSp !== undefined ? Number(args.maxSp) : undefined,
    attributes: args.attributes,
    pos: args.pos !== undefined ? Number(args.pos) : undefined,
    morale: args.morale,
  };
}

function requireUnit(state: CombatState, name: unknown): string {
  if (!name) throw new Error('缺少单位名 name');
  const key = String(name);
  if (!Object.prototype.hasOwnProperty.call(state.units, key))
    throw new Error(`单位不存在: ${key}`);
  return key;
}

function finiteArg(value: unknown, fallback: number, label: string): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean' || (typeof value === 'string' && value.trim() === '')) {
    throw new Error(`${label} 必须是有限数值`);
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new Error(`${label} 必须是有限数值，收到 "${String(value)}"`);
  }
  return num;
}

function calcDamageArgs(args: Record<string, any>): ToolResult {
  const damageType = (args.damageType ?? '物理') as DamageType;
  if (!DAMAGE_TYPES.includes(damageType)) {
    throw new Error(`calc_damage: 未知伤害类型 "${String(args.damageType)}"`);
  }
  const breakdown = runDamagePipeline({
    relevantAttribute: finiteArg(args.relevantAttribute, 0, 'calc_damage.relevantAttribute'),
    attackerTier: finiteArg(args.attackerTier, 1, 'calc_damage.attackerTier'),
    skillPower: finiteArg(args.skillPower, 0, 'calc_damage.skillPower'),
    weaponAtk: finiteArg(args.weaponAtk, 0, 'calc_damage.weaponAtk'),
    multiHitCount: finiteArg(args.multiHitCount, 1, 'calc_damage.multiHitCount'),
    defenderDefense: finiteArg(args.defenderDefense, 0, 'calc_damage.defenderDefense'),
    penetrationRate: finiteArg(args.penetrationRate, 0, 'calc_damage.penetrationRate'),
    damageType,
    defenderAttributes: {
      str: finiteArg(args.defenderAttributes?.str, 0, 'calc_damage.defenderAttributes.str'),
      dex: finiteArg(args.defenderAttributes?.dex, 0, 'calc_damage.defenderAttributes.dex'),
      con: finiteArg(args.defenderAttributes?.con, 0, 'calc_damage.defenderAttributes.con'),
      int: finiteArg(args.defenderAttributes?.int, 0, 'calc_damage.defenderAttributes.int'),
      spi: finiteArg(args.defenderAttributes?.spi, 0, 'calc_damage.defenderAttributes.spi'),
    },
    ratingCoefficient: finiteArg(args.ratingCoefficient, 1, 'calc_damage.ratingCoefficient'),
    intentionCoefficient: finiteArg(
      args.intentionCoefficient,
      1,
      'calc_damage.intentionCoefficient',
    ),
    drRate: finiteArg(args.drRate, 0, 'calc_damage.drRate'),
    isClusterTarget: Boolean(args.isClusterTarget),
    currentHp: finiteArg(args.currentHp, 0, 'calc_damage.currentHp'),
    fixedDamageBonus: finiteArg(args.fixedDamageBonus, 0, 'calc_damage.fixedDamageBonus'),
  });
  return { ...breakdown } as ToolResult;
}

function calcInitiativeArgs(args: Record<string, any>): ToolResult {
  const speedModifiers = Array.isArray(args.speedModifiers)
    ? args.speedModifiers.map((v, i) => finiteArg(v, 0, `calc_initiative.speedModifiers[${i}]`))
    : [];
  const participant: CombatParticipant = {
    characterId: args.name ? String(args.name) : '',
    name: args.name ? String(args.name) : '',
    tier: finiteArg(args.tier, 1, 'calc_initiative.tier'),
    level: finiteArg(args.level, 1, 'calc_initiative.level'),
    attributes: {
      str: 0,
      dex: finiteArg(args.dex, 0, 'calc_initiative.dex'),
      con: 0,
      int: 0,
      spi: 0,
    },
    hp: 0,
    maxHp: 0,
    mp: 0,
    maxMp: 0,
    sp: 0,
    maxSp: 0,
    defense: 0,
    dr: 0,
    penetration: 0,
    hitBonus: 0,
    dodgeBonus: 0,
    speedModifiers,
    fixedInitiativeBonus: finiteArg(
      args.fixedInitiativeBonus,
      0,
      'calc_initiative.fixedInitiativeBonus',
    ),
    attacksRemaining: 0,
    actionsRemaining: 0,
    statusEffects: [],
    weaponAtk: 0,
    side: 'ally',
    canAct: args.canAct !== false,
  };
  const d20Roll =
    args.d20 !== undefined ? finiteArg(args.d20, 1, 'calc_initiative.d20') : rollDie(20);
  return { ...rollInitiative(participant, d20Roll) } as ToolResult;
}

// ═══════════════════════════════════════════════════════════
// 执行器（绑定到一个 CombatState 实例，就地更新）
// ═══════════════════════════════════════════════════════════

/**
 * 执行单个战斗沙盒工具。**就地更新 `state`**（units/meta 引用会被替换）。
 * `characters` 供 `get_character` / `get_inventory` 只读查询（缺省时退回在办单位面）。
 */
export async function executeCombatTool(
  functionName: string,
  args: Record<string, any>,
  state: CombatState,
  characters?: ReadonlyArray<CharacterState>,
  independent = false,
): Promise<ToolResult> {
  if (independent) args = independentArgs(functionName, args, state);
  switch (functionName) {
    case 'combat_add_unit': {
      const input = unitFromAddArgs(args);
      const next = addCombatUnit(
        state,
        independent
          ? {
              ...input,
              pos: input.pos ?? Object.keys(state.units).length + 1,
              facing: input.side === 'ally' ? 'right' : 'left',
            }
          : input,
      );
      if (independent) {
        const unit = next.units[input.name];
        limitResources(unit);
        if (unit.hp <= 0 || unit.maxHp <= 0)
          throw new Error('临时单位推导的生命值无效，请提供正数 hp 和 maxHp');
      }
      Object.assign(state, next);
      return { ok: true, unit: state.units[input.name] as unknown as Record<string, unknown> };
    }
    case 'combat_update_unit': {
      const key = requireUnit(state, args.name);
      const ops: CombatUnitOp[] = Array.isArray(args.ops) ? args.ops : [];
      const next = applyOps(state, key, ops, independent);
      if (independent) limitResources(next.units[key]);
      Object.assign(state, next);
      return { ok: true, unit: state.units[key] as unknown as Record<string, unknown> };
    }
    case 'combat_remove_unit': {
      const key = requireUnit(state, args.name);
      Object.assign(state, removeCombatUnit(state, key));
      return { ok: true, removed: key };
    }
    case 'combat_add_status': {
      const key = requireUnit(state, args.name);
      const status = statusFromArgs(args.status);
      Object.assign(state, addStatusEffect(state, key, status));
      return { ok: true, unit: key, status: status.name };
    }
    case 'combat_remove_status': {
      const key = requireUnit(state, args.name);
      if (!args.statusName) throw new Error('combat_remove_status: 缺少 statusName');
      Object.assign(state, removeStatusEffect(state, key, String(args.statusName)));
      return { ok: true, unit: key, removed: String(args.statusName) };
    }
    case 'combat_set_meta': {
      if (!args.patch || typeof args.patch !== 'object') {
        throw new Error('combat_set_meta: patch 必须是对象');
      }
      Object.assign(state, setCombatMeta(state, args.patch));
      return { ok: true, meta: state.meta as unknown as Record<string, unknown> };
    }
    case 'combat_write_summary': {
      const summary = typeof args.summary === 'string' ? args.summary.trim() : '';
      if (!summary) throw new Error('combat_write_summary: 缺少 summary');
      Object.assign(state, setCombatMeta(state, { summary }));
      return { ok: true };
    }
    case 'roll_d20': {
      const result = d20(args.modifier ?? 0, args.advantage, args.disadvantage);
      return args.reason ? { ...result, reason: args.reason } : { ...result };
    }
    case 'roll_d100': {
      const result = d100(args.modifier ?? 0);
      return args.reason ? { ...result, reason: args.reason } : { ...result };
    }
    case 'roll_dice': {
      if (!args.formula) throw new Error('roll_dice: 缺少 formula');
      const result = roll(String(args.formula), args.modifier ?? 0);
      return args.reason ? { ...result, reason: args.reason } : { ...result };
    }

    case 'calc': {
      if (!args.expression) throw new Error('calc: 缺少 expression');
      return { value: evaluateArithmetic(String(args.expression)) };
    }
    case 'calc_damage':
      return calcDamageArgs(args);
    case 'calc_initiative':
      return calcInitiativeArgs(args);

    case 'get_character': {
      if (!args.name) throw new Error('get_character: 缺少 name');
      const key = String(args.name);
      const unit = Object.prototype.hasOwnProperty.call(state.units, key)
        ? state.units[key]
        : undefined;
      if (unit) {
        return {
          name: unit.name,
          tier: unit.tier,
          level: unit.level,
          race: unit.race,
          attributes: unit.attributes,
          hp: unit.hp,
          maxHp: unit.maxHp,
          mp: unit.mp,
          maxMp: unit.maxMp,
          sp: unit.sp,
          maxSp: unit.maxSp,
          statusEffects: unit.statusEffects,
          skills: unit.skills ?? [],
          equipment: unit.equipment ?? [],
        };
      }
      const saved = characters?.find((c) => c.name === key);
      if (!saved) throw new Error(`get_character: 角色不存在 ${key}`);
      return {
        name: saved.name,
        tier: saved.tier,
        level: saved.level,
        race: saved.race,
        attributes: saved.attributes,
        hp: saved.hp,
        maxHp: saved.maxHp,
        mp: saved.mp,
        maxMp: saved.maxMp,
        sp: saved.sp,
        maxSp: saved.maxSp,
        statusEffects: saved.statusEffects ?? [],
        skills: saved.skills ?? [],
        equipment: (saved.inventory ?? []).filter((i) => i.equippedSlot),
      };
    }
    case 'get_inventory': {
      if (!args.name) throw new Error('get_inventory: 缺少 name');
      const key = String(args.name);
      const saved = characters?.find((c) => c.name === key);
      if (!saved) throw new Error(`get_inventory: 角色不存在 ${key}`);
      return { name: key, inventory: saved.inventory ?? [] };
    }

    default:
      throw new Error(`战斗沙盒工具未注册: ${functionName}`);
  }
}

// 楼层模式不接受临时工具调用接管角色归属、回合调度或奖励结算。
const independentDescriptions: Record<string, string> = {
  combat_add_unit:
    '创建临时对手、召唤物或援军。使用未占用的名称，须给出层级 tier、等级 level 和完整五维 attributes 以推演资源，或给出正数 hp 与 maxHp。',
  combat_update_unit:
    '修改本场单位字段，支持 hp、mp、sp、pos、facing、slots.attack、slots.action、alive、canAct、morale、attributes.str 等或 extras.<键>。整批操作成功才会生效，资源按上下限约束。',
  combat_remove_unit: '移除临时单位。原卡角色退场请设置 canAct，倒下请如实更新生命值和存活标记。',
  combat_set_meta:
    '更新环境、战斗类型、区域、坐标范围或 notes，建议下一行动者 activeUnit。终局写 phase=ended 和 outcome（ally_win、enemy_win、draw 或 fled）。',
  combat_write_summary:
    '终局写自然语言战报。说明结束原因、已确认的击败归属，以及谁消耗了什么物品和数量。奖励交给主叙事裁定。',
};
const independentTools = COMBAT_SANDBOX_TOOL_DEFINITIONS.map((tool) => {
  const description = independentDescriptions[tool.function.name];
  return description ? { ...tool, function: { ...tool.function, description } } : tool;
});
const fieldName = z
  .string()
  .trim()
  .refine((key) => safeKey(key) && !(key in Object.prototype));
const metaFields = z
  .object({
    phase: z.enum(['active', 'settling', 'ended']),
    outcome: z.enum(['ally_win', 'enemy_win', 'draw', 'fled']),
    combatType: z.enum(['切磋', '竞技', '压制', '死斗', '标准', '守卫']),
    environment: z.string().max(500),
    coordinateRange: z.int().positive(),
    activeUnit: z
      .string()
      .nullish()
      .transform((value) => value?.trim() || undefined),
    regions: z.array(z.string()),
    notes: z.string().max(2000),
  })
  .partial();
const temporaryAttributes = z.object({
  str: z.int(),
  dex: z.int(),
  con: z.int(),
  int: z.int(),
  spi: z.int(),
});
const temporaryFields = z
  .object({
    name: fieldName,
    side: z.enum(['ally', 'enemy']),
    attributes: temporaryAttributes.partial(),
    tier: z.int().min(1).max(7),
    level: z.int().positive(),
    race: z.string(),
    pos: z.int(),
    hp: z.int().positive(),
    maxHp: z.int().positive(),
    mp: z.int().nonnegative(),
    maxMp: z.int().nonnegative(),
    sp: z.int().nonnegative(),
    maxSp: z.int().nonnegative(),
    morale: z.enum(['steady', 'shaken', 'wavering', 'routing']),
  })
  .partial()
  .required({ name: true, side: true });
// 旧沙盒会补齐层级、等级和五维，必须在建模前检查主持人实际给出的字段。
const temporaryUnit = z.union([
  temporaryFields.required({ hp: true, maxHp: true }),
  temporaryFields.required({ tier: true, level: true }).extend({ attributes: temporaryAttributes }),
]);
const diceFields = z
  .object({
    modifier: z.int(),
    reason: z.string(),
    advantage: z.boolean(),
    disadvantage: z.boolean(),
  })
  .partial();
const statusFields = z
  .object({
    name: fieldName,
    description: z.string(),
    category: z.enum(['增益', '减益', '特殊']),
    stacks: z.int().positive(),
    remainingTime: z.int().nonnegative().nullable(),
    timeUnit: z.enum(['回合', '分钟', '小时']),
    durationText: z.string(),
    source: z.string(),
    tempSource: z.enum(['蓄力', '定位', '临时']),
    effects: z.record(fieldName, z.number()),
  })
  .partial()
  .required({ name: true });
const operations = z
  .array(
    z.object({
      field: z.string().min(1),
      op: z.enum(['set', 'inc', 'dec', 'remove']),
      value: z.union([z.number(), z.boolean(), z.string()]).optional(),
    }),
  )
  .min(1);

function independentArgs(
  tool: string,
  args: Record<string, unknown>,
  state: CombatState,
): Record<string, unknown> {
  if (tool.startsWith('roll_')) {
    if (!diceFields.safeParse(args).success) throw new Error('掷骰参数无效');
  }
  if (tool === 'roll_dice') {
    const parsed = typeof args.formula === 'string' && parseDiceFormula(args.formula);
    if (
      !parsed ||
      parsed.count > 1000 ||
      !Number.isSafeInteger(parsed.sides * parsed.count + Math.abs(parsed.modifier))
    )
      throw new Error('骰式无效或过大，单次最多掷 1000 颗骰子');
  }
  if (tool === 'combat_set_meta') {
    const result = metaFields.safeParse(args.patch);
    if (!result.success || !Object.keys(result.data).length)
      throw new Error('战斗元信息无效，请核对可写字段和枚举');
    return { patch: result.data };
  }
  if (tool === 'combat_write_summary') {
    if (typeof args.summary !== 'string' || args.summary.length > 4000)
      throw new Error('战报请控制在 4000 字以内');
    return args;
  }
  if (!tool.startsWith('combat_') && tool !== 'get_character' && tool !== 'get_inventory')
    return args;
  const key = fieldName.safeParse(args.name);
  if (!key.success) throw new Error('单位名称无效');
  const name = key.data;
  const unit = Object.prototype.hasOwnProperty.call(state.units, name)
    ? state.units[name]
    : undefined;
  if (tool === 'combat_add_unit') {
    if (unit) throw new Error('单位已存在，请改用 combat_update_unit');
    const result = temporaryUnit.safeParse(args);
    if (!result.success)
      throw new Error(
        '临时单位属性无效，请提供层级 tier、等级 level 和完整五维 attributes，或正数 hp 与 maxHp',
      );
    return result.data;
  }
  if (!unit) throw new Error('所选单位未参战');
  if (tool === 'combat_remove_unit' && unit.origin === 'save')
    throw new Error('不能移除原卡角色，请如实更新存活和行动资格');
  if (tool === 'combat_remove_status') {
    const status = fieldName.safeParse(args.statusName);
    if (!status.success || !unit.statusEffects.some((effect) => effect.name === status.data))
      throw new Error('所选状态不存在');
    return { name, statusName: status.data };
  }
  if (tool === 'combat_update_unit') {
    const result = operations.safeParse(args.ops);
    if (!result.success) throw new Error('单位操作格式无效');
    for (const op of result.data) {
      if (unit.origin === 'save' && op.field.startsWith('cluster.'))
        throw new Error('原卡角色不能转为集群');
      if (op.field.startsWith('extras.') && !fieldName.safeParse(op.field.slice(7)).success)
        throw new Error('战斗局部字段无效');
    }
    return { name, ops: result.data };
  }
  if (tool === 'combat_add_status') {
    const result = statusFields.safeParse(args.status);
    if (!result.success) throw new Error('战斗状态字段无效');
    const status = result.data;
    if (
      status.tempSource &&
      unit.statusEffects.some((fx) => !fx.tempSource && fx.name === status.name)
    )
      throw new Error('临时状态不能覆盖持续状态，请另取名称');
    return { name, status };
  }
  return { ...args, name };
}

// 保留旧引擎的中间值语义。独立战斗每次工具返回后都需要可保存的绝对值。
function limitResources(unit: CombatUnit) {
  for (const [field, max] of [
    ['hp', 'maxHp'],
    ['mp', 'maxMp'],
    ['sp', 'maxSp'],
  ] as const) {
    if (!Number.isSafeInteger(unit[field]) || !Number.isSafeInteger(unit[max]) || unit[max] < 0)
      throw new Error('资源及上限必须是有效整数');
    unit[field] = Math.max(0, Math.min(unit[max], unit[field]));
  }
}

/** 绑定到一个 CombatState 实例的工具运行时 */
export interface CombatToolBinding {
  readonly definitions: ToolDefinition[];
  getState(): CombatState;
  execute(name: string, args: Record<string, any>): Promise<ToolResult>;
}

/** 建工具绑定：所有工具调用就地维护 `initial` 状态；`characters` 供只读查询 */
export function createCombatToolBinding(
  initial: CombatState,
  characters?: ReadonlyArray<CharacterState>,
  independent = false,
): CombatToolBinding {
  const state = initial;
  return {
    definitions: independent ? independentTools : COMBAT_SANDBOX_TOOL_DEFINITIONS,
    getState: () => state,
    execute: (name, args) => executeCombatTool(name, args, state, characters, independent),
  };
}
