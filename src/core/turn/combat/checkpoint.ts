import { z } from 'zod';
import type { CombatState } from '../../combat/sandbox/types';
import type { FloorData } from '../floor-store';
import { nsfwEnabled } from '../../content/nsfw-filter';
import { safeKey } from '../actions/shared';
import type { CombatSetup } from './model';

export type BattleLine = {
  id: string;
  round: number;
  role: 'user' | 'assistant' | 'system';
  text: string;
};

/** 一场只占一个本地楼。玩家确认后冻结此楼，战后剧情沿用它的战前变量。 */
export type BattleCheckpoint = {
  version: 1;
  explicit: boolean;
  /** 计算战前状态差异时沿用开场的可见范围。旧快照回退到 explicit。 */
  initialExplicit?: boolean;
  phase: 'active' | 'report' | 'pending';
  setup?: CombatSetup;
  state: CombatState;
  acted: string[];
  flow: BattleLine[];
};

// 沙盒内的技能等展示资料已按开战时的开关过滤。关闭后不能复用曾经放行的明文。
export const battleContentWarning =
  '本场战斗使用了此前的内容设置。请恢复原设置继续，或放弃战斗回到战前。';

export function ensureBattleContent(battle?: BattleCheckpoint) {
  if (battle?.explicit && !nsfwEnabled()) throw new Error(battleContentWarning);
}

export function floorBattle(data?: Pick<FloorData, 'runtime'>): BattleCheckpoint | undefined {
  if (data?.runtime?.localAction === 'battle' && data.runtime.kind === 'local')
    return data.runtime.battle as BattleCheckpoint;
}

// 在导入和每次接纳主持结果时检查。日常读取已校验的快照无需重复复制整场战斗。
// 校验后的原始快照会直接用于寻址，不能只在校验副本上修剪单位名。
const name = z.string().refine((value) => !!value.trim());
const unitName = name.refine(
  (key) => key === key.trim() && safeKey(key) && !(key in Object.prototype),
);
const resource = z.number().nonnegative();
const round = z.int().positive();
const item = z.object({
  name,
  description: z.string().optional(),
  protocolText: z.string().optional(),
  tags: z.array(z.string()).optional(),
});
const unit = z
  .object({
    name: unitName,
    side: z.enum(['ally', 'enemy']),
    origin: z.enum(['save', 'temp']),
    player: z.literal(true).optional(),
    hp: resource,
    mp: resource,
    sp: resource,
    maxHp: resource,
    maxMp: resource,
    maxSp: resource,
    level: z.number(),
    tier: z.number(),
    race: z.string(),
    alive: z.boolean(),
    canAct: z.boolean(),
    pos: z.number(),
    facing: z.enum(['left', 'right']),
    morale: z.enum(['steady', 'shaken', 'wavering', 'routing']),
    attributes: z.object({
      str: z.number(),
      dex: z.number(),
      con: z.number(),
      int: z.number(),
      spi: z.number(),
    }),
    slots: z.object({ attack: resource, action: resource }),
    statusEffects: z.array(
      z.object({
        name,
        description: z.string().optional(),
        category: z.enum(['增益', '减益', '特殊']).optional(),
        effects: z.record(z.string(), z.number()).optional(),
        stacks: z.number().optional(),
        remainingTime: z.number().nullable().optional(),
        timeUnit: z.string().optional(),
        durationText: z.string().optional(),
        source: z.string().optional(),
        tempSource: z.enum(['蓄力', '定位', '临时']).optional(),
      }),
    ),
    skills: z
      .array(item.extend({ type: z.string().optional(), cost: z.string().optional() }))
      .optional(),
    equipment: z
      .array(item.extend({ slot: z.string().optional(), rarity: z.string().optional() }))
      .optional(),
    cluster: z.object({ alive: resource, total: resource }).optional(),
  })
  .refine((u) => u.hp <= u.maxHp && u.mp <= u.maxMp && u.sp <= u.maxSp);
const checkpoint = z.strictObject({
  version: z.literal(1),
  explicit: z.boolean(),
  initialExplicit: z.boolean().optional(),
  phase: z.enum(['active', 'report', 'pending']),
  setup: z
    .strictObject({
      allies: z.array(unitName),
      enemies: z.array(unitName),
      temporaryEnemy: unitName.max(60).optional(),
      environment: z.string().max(500).optional(),
    })
    .optional(),
  state: z.strictObject({
    units: z.record(unitName, unit),
    meta: z.object({
      round,
      phase: z.enum(['active', 'settling', 'ended']),
      combatType: name,
      environment: z.string(),
      coordinateRange: z.number(),
      actionOrder: z.array(unitName),
      regions: z.array(z.string()),
      activeUnit: unitName.optional(),
      pendingPlayerUnit: unitName.optional(),
      notes: z.string().optional(),
      outcome: z.enum(['ally_win', 'enemy_win', 'draw', 'fled']).optional(),
      summary: z.string().optional(),
    }),
  }),
  acted: z.array(unitName),
  flow: z.array(
    z.strictObject({
      id: name,
      round,
      role: z.enum(['user', 'assistant', 'system']),
      text: z.string(),
    }),
  ),
});

export function checkBattle(runtime: Record<string, unknown>) {
  if (runtime.battle === undefined && runtime.localAction !== 'battle') return;
  const parsed = checkpoint.safeParse(runtime.battle);
  if (runtime.kind !== 'local' || runtime.localAction !== 'battle' || !parsed.success)
    throw new Error('战斗进度损坏，请核对参战者和战斗资源');
  const {
    state: { meta, units },
    phase,
  } = parsed.data;
  const protagonists = Object.values(units).filter((u) => u.player);
  const order = new Set(meta.actionOrder);
  const active = meta.activeUnit ? units[meta.activeUnit] : undefined;
  if (
    (parsed.data.initialExplicit && !parsed.data.explicit) ||
    protagonists.length !== 1 ||
    protagonists[0].origin !== 'save' ||
    protagonists[0].side !== 'ally' ||
    order.size !== meta.actionOrder.length ||
    order.size !== Object.keys(units).length ||
    Object.entries(units).some(([key, u]) => key !== u.name || !order.has(key)) ||
    (phase === 'active') !== (meta.phase !== 'ended') ||
    (phase !== 'active' && (!meta.summary?.trim() || !meta.outcome)) ||
    (meta.activeUnit && (meta.phase !== 'active' || !active)) ||
    meta.pendingPlayerUnit !== (active?.side === 'ally' ? active.name : undefined)
  )
    throw new Error('战斗进度与当前参战者或战报不符');
}
