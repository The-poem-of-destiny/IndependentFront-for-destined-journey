/**
 * Entity Gen Agent — 通用实体生成编排模块（2026-10-02）
 *
 * 把原 `char_gen`（角色）+ `item_gen`（技能/装备/道具）两个 Agent 合并为单个
 * **`entity_gen`**，以 `entityType` 分派：
 *
 * | entityType                     | 产出                                                |
 * | ------------------------------ | --------------------------------------------------- |
 * | `character`                    | 完整 CharacterState（自带的技能/装备/道具/登神内嵌） |
 * | `skill`/`equipment`/`item`     | 独立条目 → `add_skill` / `add_item`                  |
 * | `status`                       | 状态效果 → `add_status_effect`                        |
 * | `ascension`                    | 登神长阶 → `update_character.value.ascension`         |
 *
 * ## 硬改名（主人裁定 2026-10-02）
 * - **不做兼容壳、不做旧存档迁移**：旧 `char_gen` / `item_gen` agentId 全部退役。
 * - 实体产出**纯协议文本**：新增 `protocolText` + `tags`（两层），不再产
 *   `modifiers/buffs/automata/divinity`（这些字段已于 C5b 从实体模型删除）。
 * - 落库形状保留两种：角色单条 `add_character`；物品/技能复数 `add_item`/`add_skill`。
 *
 * ## 依赖注入（测试友好）
 * - `EntityGenDeps.clientFactory`: AgentClient 工厂
 * - `EntityGenDeps.stateManager`: StateManager（可选，用于持久化）
 */

import type {
  AgentContext,
  AgentProviderRound,
  ApiEndpoint,
  EntityGenOutput,
  EntityGenRequestMarker,
  EntityStatusOutput,
  CharacterState,
  CharGenOutput,
  ItemGenOutput,
  StatePatch,
  InventoryItem,
  ToolDefinition,
  ToolExecutionContext,
} from '../types/types';
import { createDefaultCharacterState } from '../types/types';
import { buildAgentMessagesAsync, buildReadOnlyEjsContext } from '../prompts/agent-templates';
import { getTierConfig, calcResources } from '../character/tier-constants';
import { xpToNextNumber } from '../character/exp-table';
import { getToolsForAgent, executeToolCall } from './agent-tools';
import { normalizeRarity, normalizeSlot } from '../content/field-enums';
import {
  buildEntityLoreRequestFromCraft,
  buildEntityLoreRequestFromMarkers,
  buildEntityLoreRequestFromRewrite,
  createEntityLoreQueryTool,
  endpointSupportsToolCalls,
  ENTITY_LORE_QUERY_TOOL_NAME,
  executeEntityLoreQueryTool,
  inferEntityLoreFilterRequestFromLocalParams,
  resolveAllowedTools,
  type CraftEntityLoreMeta,
  type EntityGenExecutionDiagnostics,
  type EntityLoreFilterRequest,
  type EntityLoreFilterResult,
} from '../content/entity-lore-filter';
import { parseEntityGenOutput } from './entity-gen-parse';
import { logEngine } from '../runtime/engine-logger';

// ========== Types ==========

/** 角色生成请求（原 CharGenRequest） */
export interface EntityGenRequest {
  narrativeCharacter?: import('../types/types-character').CharacterNarrativeUpdate;
  characterDefinition?: import('../types/types-character').CharacterDefinition;
  introducedBy?: string;
  saveId: string;
  /** 新流程：request_dispatcher 输出的 entity_gen_request marker */
  marker?: EntityGenRequestMarker;
  /** 批量生成（技能/装备/道具一次打包） */
  markers?: EntityGenRequestMarker[];
  /** 正文（供 entity_gen 参考） */
  storyOutput?: string;
  context: AgentContext;
  endpoint: ApiEndpoint;
  /** 侧链 buildAgentMessages 需要完整配置才能拿到 systemPrompt + 世界书 */
  configs?: import('../types/types').AgentConfig[];
  worldBooks?: import('../types/types').WorldBook[];
  presets?: import('../types/types').AgentPreset[];
  /**
   * 🧵 主线细化层（ADR-35 §3.4）：按实体化时点分流生产的节点投影（行为约束）。
   * 只进角色请求描述；motive 本体不进角色档案。
   */
  plotThreadInjection?: string;
}

export interface EntityGenDeps {
  /** AgentClient 工厂 — 每次调用创建新实例 (缓存隔离) */
  clientFactory: (agentId: string, endpoint: ApiEndpoint, saveId: string) => EntityGenClient;
  /** StateManager 写入入口 (可选，测试可不提供) */
  stateManager?: {
    commitDomainCommand: (patches: StatePatch[]) => Promise<void>;
  };
}

/** 一次生成调用的返回值 */
export interface EntityGenClientResult {
  output: string | null;
  rawResponse: string;
  tokensUsed: number;
  cacheHit: boolean;
  duration: number;
  error?: string;
  /** 单次请求 prompt token（可选，由 AgentClient 提供） */
  promptTokens?: number;
  /** Agentic 多轮调用的逐轮 provider 用量（可选，由 AgentClient 提供） */
  providerRounds?: AgentProviderRound[];
}

/**
 * EntityGen 客户端接口 — 抽象的 API 调用层。
 *
 * `chatWithTools` 是生产路径（Phase 8.5 Agentic function calling）。
 * `chat` 保留为测试替身 / craft 链共用 client 的兜底（两者都缺席时返回空输出）。
 */
export interface EntityGenClient {
  chatWithTools?: (
    request: {
      messages: Array<{ role: string; content: string }>;
      tools: ToolDefinition[];
      tool_choice: string;
    },
    toolExecutor: (name: string, args: Record<string, any>) => Promise<any>,
    options: { maxRounds: number },
  ) => Promise<EntityGenClientResult>;

  chat?: (messages: Array<{ role: string; content: string }>) => Promise<EntityGenClientResult>;
}

export interface EntityGenChainResult {
  /** 组装后的完整角色状态（角色生成路径才非空） */
  character?: CharacterState;
  patches: StatePatch[];
  /** 叙事摘要（角色生成路径） */
  narrativeSummary: string;
  /** 实体产出（物品/技能/状态/登神路径） */
  itemOutput: EntityGenOutput;
  /** CTX-04 世界书筛选与调用开销诊断 */
  diagnostics?: EntityGenExecutionDiagnostics;
}

/** 重铸目标：要重写的那一个条目（三选一，按名字寻址） */
export type RewriteTarget =
  | { kind: 'skill'; entry: ItemGenOutput['skills'][number] }
  | { kind: 'equipment'; entry: ItemGenOutput['equipment'][number] }
  | { kind: 'inventory'; entry: ItemGenOutput['inventory'][number] };

export interface RewriteLoadoutRequest {
  saveId: string;
  /** 持有者角色名（按名寻址，铁律1） */
  characterId: string;
  /** 要重铸的条目当前完整数据（喂给 entity_gen 当 <重铸目标>） */
  target: RewriteTarget;
  /** 玩家对现状问题的描述（可能含 debug 线索，可空） */
  userDescription?: string;
  /** 当前正文（供 entity_gen 参考，可空） */
  storyOutput?: string;
  context: AgentContext;
  endpoint: ApiEndpoint;
  configs?: import('../types/types').AgentConfig[];
  worldBooks?: import('../types/types').WorldBook[];
  presets?: import('../types/types').AgentPreset[];
}

export interface RewriteLoadoutResult {
  ok: boolean;
  patches: StatePatch[];
  itemOutput: EntityGenOutput;
  reason?: string;
  /** CTX-04 世界书筛选与调用开销诊断 */
  diagnostics?: EntityGenExecutionDiagnostics;
}

const EMPTY_OUTPUT: EntityGenOutput = { skills: [], equipment: [], inventory: [], statuses: [] };

// ========== Public API ==========

/**
 * 统一入口 —— 以 `entityType` 分派。
 *
 * - 全部 marker 为 `character`（正常只有 1 个）→ 角色路径（单 `<entity_result>` 产全）
 * - 其余 → 物品/技能/状态/登神路径（可批量）
 */
export async function runEntityGenChain(
  request: EntityGenRequest,
  deps: EntityGenDeps,
): Promise<EntityGenChainResult> {
  const startTime = Date.now();
  // 🔴 只记白名单字段：request.endpoint 带 apiKey / headerOverrides，记录时这些密钥还没登记，
  //    整份 request 交进来就是明文落盘；worldBooks / presets / configs / context 也不整份记
  logEngine(
    'info',
    'sidechain.entity_gen',
    'entity_gen 侧链开始',
    () => describeEntityGenRequest(request),
    {
      saveId: request.saveId,
      agentId: 'entity_gen',
    },
  );
  logEngine(
    'trace',
    'sidechain.entity_gen',
    'entity_gen 侧链上下文概要',
    () => ({
      configs: request.configs?.length ?? 0,
      worldBooks: request.worldBooks?.length ?? 0,
      presets: request.presets?.length ?? 0,
      storyOutputChars: request.storyOutput?.length ?? 0,
    }),
    { saveId: request.saveId, agentId: 'entity_gen' },
  );
  try {
    const result = await runEntityGenChainInner(request, deps);
    logEngine(
      'info',
      'sidechain.entity_gen',
      `entity_gen 侧链结束：补丁 ${result.patches.length} 条`,
      () => ({ durationMs: Date.now() - startTime, result }),
      { agentId: 'entity_gen' },
    );
    return result;
  } catch (error) {
    logEngine(
      'error',
      'sidechain.entity_gen',
      'entity_gen 侧链抛错',
      () => ({ durationMs: Date.now() - startTime, error }),
      { agentId: 'entity_gen' },
    );
    throw error;
  }
}

/** 侧链开始条目的白名单字段（不含任何端点凭据） */
function describeEntityGenRequest(request: EntityGenRequest): Record<string, unknown> {
  return {
    saveId: request.saveId,
    agentId: 'entity_gen',
    marker: request.marker,
    markers: request.markers,
    introducedBy: request.introducedBy,
    hasNarrativeCharacter: request.narrativeCharacter !== undefined,
    hasCharacterDefinition: request.characterDefinition !== undefined,
    hasPlotThreadInjection: Boolean(request.plotThreadInjection),
    endpoint: { id: request.endpoint?.id, name: request.endpoint?.name },
    model: request.endpoint?.defaultModel,
  };
}

async function runEntityGenChainInner(
  request: EntityGenRequest,
  deps: EntityGenDeps,
): Promise<EntityGenChainResult> {
  const markers = resolveMarkers(request);
  if (markers.length === 0) {
    return { patches: [], narrativeSummary: '', itemOutput: EMPTY_OUTPUT };
  }

  const allCharacter = markers.every((m) => m.attributes.entityType === 'character');
  if (allCharacter) {
    return runCharacterGen(request, markers[0], deps);
  }
  return runEntityItemGen(request, markers, deps);
}

/** 解析请求中的 marker 列表（单个 / 批量） */
function resolveMarkers(request: EntityGenRequest): EntityGenRequestMarker[] {
  if (request.markers?.length) return request.markers;
  if (request.marker) return [request.marker];
  return [];
}

// ---------- 角色路径 ----------

/**
 * 角色生成：单次 `entity_gen` 调用产出 `<entity_result>`（character + 内嵌技能/装备/道具/登神）。
 * 落库：单条 `add_character`（所有数据内嵌在 value 体内）。
 */
async function runCharacterGen(
  request: EntityGenRequest,
  marker: EntityGenRequestMarker,
  deps: EntityGenDeps,
): Promise<EntityGenChainResult> {
  const extraCues = [
    request.plotThreadInjection ?? '',
    request.narrativeCharacter ? JSON.stringify(request.narrativeCharacter.profile_changes) : '',
    request.characterDefinition ? JSON.stringify(request.characterDefinition.profile) : '',
    ...(request.characterDefinition?.past?.map((p) => `${p.title} ${p.summary}`) ?? []),
  ].filter(Boolean);
  const whitelistKeys = request.characterDefinition?.loreEntry
    ? [request.characterDefinition.loreEntry]
    : undefined;
  const loreRequest = buildEntityLoreRequestFromMarkers([marker], request.context, {
    extraCues,
    whitelistKeys,
  });

  let diagnostics: EntityGenExecutionDiagnostics | undefined;
  const output = await callEntityGenRaw(request, deps, buildCharacterLocalParams(request, marker), {
    loreRequest,
    onDiagnostics: (d) => {
      diagnostics = d;
    },
  });

  if (!output.character) {
    throw new Error('entity_gen 角色输出无法解析（缺 <character> 块且 JSON 兜底失败）');
  }

  const playerLocation = resolvePlayerLocation(request);
  const character = assembleCharacterState(output, {
    ...(playerLocation ? { location: playerLocation } : {}),
    present: true,
  });
  bindGeneratedCharacter(character, request);

  const patches: StatePatch[] = [
    {
      op: 'add_character',
      target: `characters.${character.name}`,
      value: character,
      metadata: { source: 'entity_gen', kind: 'character' },
    },
  ];

  if (deps.stateManager) await deps.stateManager.commitDomainCommand(patches);

  const charData = output.character;
  const narrativeSummary = `新角色「${charData.name}」已生成: ${charData.race} ${charData.occupation.join('/')}, T${charData.tier} Lv.${charData.level}, ${charData.background.slice(0, 100)}`;

  return { character, patches, narrativeSummary, itemOutput: output, diagnostics };
}

/** Bind save-local narrative identity without issuing a generation request. */
export function bindGeneratedCharacter(
  character: CharacterState,
  request: Pick<EntityGenRequest, 'narrativeCharacter' | 'characterDefinition' | 'introducedBy'>,
): void {
  const established = request.narrativeCharacter;
  if (established) {
    character.name = established.name;
    Object.assign(character, structuredClone(established.profile_changes));
  }
  if (request.introducedBy) character.introducedBy = request.introducedBy;
  if (request.characterDefinition) {
    character.name = request.characterDefinition.name;
    character.definition = structuredClone(request.characterDefinition);
    Object.assign(
      character,
      structuredClone(request.characterDefinition.profile),
      established?.profile_changes ?? {},
    );
  } else if (established) {
    character.definition = {
      id: `generated:${character.id}`,
      name: character.name,
      profile: structuredClone(established.profile_changes),
      assets: [],
      past: [],
    };
  }
}

/** 角色请求描述：指定信息行 + 主线投影 + bodyText */
function buildCharacterLocalParams(
  request: EntityGenRequest,
  marker: EntityGenRequestMarker,
): Record<string, string> {
  const attrs = marker.attributes ?? {};
  const attrLines = [
    `实体类型: character（角色，含其技能/装备/道具/登神）`,
    attrs.characterName
      ? `指定名称: ${attrs.characterName}（若这是正文给出的真名则沿用；若只是「神秘女子」「守卫」等描述性称呼，除类型 enemy 的战斗单位沿用外，一律视为未指定，须调用 random_name_seed 生成真名）`
      : '',
    attrs.race && attrs.race !== '未知' ? `种族: ${attrs.race}` : '',
    attrs.tier && attrs.tier !== '未知' ? `层级: ${attrs.tier}` : '',
    attrs.characterType ? `类型: ${attrs.characterType}` : '',
    attrs.faction && attrs.faction !== '未知' ? `势力: ${attrs.faction}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const injection = request.plotThreadInjection ?? '';
  const bodyText = marker.bodyText ?? marker.rawContent ?? '';
  const fixedCharacter =
    request.narrativeCharacter || request.characterDefinition
      ? `以下是已经确定的人物资料，请沿用真名、身份和过去，只补全机械数据，不重新编造身世：\n${JSON.stringify(
          {
            name: request.characterDefinition?.name ?? request.narrativeCharacter?.name,
            profile: {
              ...request.characterDefinition?.profile,
              ...request.narrativeCharacter?.profile_changes,
            },
            // 有链接条目时人设走世界书（entity_gen 在条目 audiences 内），不再重复塞一份原文
            lore: request.characterDefinition?.loreEntry
              ? undefined
              : request.characterDefinition?.lore,
            past: [
              ...(request.characterDefinition?.past ?? []),
              ...(request.narrativeCharacter?.chronicle.filter((e) => e.time.kind === 'past') ??
                []),
            ],
          },
        )}`
      : '';
  const requestContent = [attrLines, injection, bodyText, fixedCharacter]
    .filter(Boolean)
    .join('\n');

  return {
    ENTITY_REQUEST: requestContent,
    // 兼容角色模板里可能出现的旧占位符名（同一份内容）
    CHAR_DETECT: requestContent,
    // 🔴 模板里带 <重铸目标>/<重铸原因>/<制作结果> 三个块。localParams 不提供时
    //    template-resolver 对认不出的占位符**原样保留**（字面量泄漏进提示词），
    //    所以角色/召唤路径也必须显式填空（item-gen 链的历史教训，2026-10-02 照搬）。
    REWRITE_TARGET: '',
    REWRITE_REASON: '',
    CRAFT_RESULT: '',
  };
}

// ---------- 物品/技能/状态/登神路径 ----------

/** 把 markers 包成 `<entity_requests>` XML（纯函数，便于单测） */
export function buildEntityRequestsXML(markers: EntityGenRequestMarker[]): string {
  const lines: string[] = ['<entity_requests>'];
  for (const marker of markers) {
    const type = marker.attributes.entityType;
    const owner = marker.attributes.owner ? ` owner="${marker.attributes.owner}"` : '';
    const requestType = type?.trim() || 'equipment';
    const slotAttr =
      requestType === 'equipment' ? ` slot="${guessSlot(marker.bodyText, requestType)}"` : '';
    lines.push(`  <request type="${requestType}"${slotAttr}${owner}>`);
    lines.push(`    ${(marker.bodyText ?? '').trim()}`);
    lines.push(`  </request>`);
  }
  lines.push('</entity_requests>');
  return lines.join('\n');
}

/**
 * 物品/技能/状态/登神批量生成：按各 marker 的真实 `owner`（缺省取玩家名）分组调用 `entity_gen`
 * 并向各自对应角色生成补丁；单 `owner` 批次保持单次请求零额外开销。
 */
async function runEntityItemGen(
  request: EntityGenRequest,
  markers: EntityGenRequestMarker[],
  deps: EntityGenDeps,
): Promise<EntityGenChainResult> {
  const playerName = request.context.characters?.find((c) => c.type === 'player')?.name;
  const ownerGroups = new Map<string, EntityGenRequestMarker[]>();
  for (const marker of markers) {
    const owner = marker.attributes.owner?.trim() || playerName;
    if (!owner) {
      console.warn(
        '[entity-gen] 无 owner 且无玩家角色，跳过该 entity_gen_request:',
        marker.bodyText.slice(0, 50),
      );
      continue;
    }
    const group = ownerGroups.get(owner);
    if (group) group.push(marker);
    else ownerGroups.set(owner, [marker]);
  }
  if (ownerGroups.size === 0) {
    return { patches: [], narrativeSummary: '', itemOutput: EMPTY_OUTPUT };
  }

  const allPatches: StatePatch[] = [];
  const mergedOutput: EntityGenOutput = {
    skills: [],
    equipment: [],
    inventory: [],
    statuses: [],
  };
  let diagnostics: EntityGenExecutionDiagnostics | undefined;

  for (const [characterId, ownerMarkers] of ownerGroups) {
    const localParams: Record<string, string> = {
      ENTITY_REQUEST: buildEntityRequestsXML(ownerMarkers),
      REWRITE_TARGET: '',
      REWRITE_REASON: '',
      CRAFT_RESULT: '',
    };

    const loreRequest = buildEntityLoreRequestFromMarkers(ownerMarkers, request.context);
    let groupDiagnostics: EntityGenExecutionDiagnostics | undefined;
    const output = await callEntityGenRaw(request, deps, localParams, {
      loreRequest,
      onDiagnostics: (d) => {
        groupDiagnostics = d;
      },
    });
    allPatches.push(...buildEntityGenPatches(output, characterId));

    mergedOutput.skills.push(...output.skills);
    mergedOutput.equipment.push(...output.equipment);
    mergedOutput.inventory.push(...output.inventory);
    if (output.statuses?.length) {
      mergedOutput.statuses = [...(mergedOutput.statuses ?? []), ...output.statuses];
    }
    if (output.ascension) mergedOutput.ascension = output.ascension;
    if (output.elements?.length) {
      mergedOutput.elements = [...(mergedOutput.elements ?? []), ...output.elements];
    }
    if (output.authorities?.length) {
      mergedOutput.authorities = [...(mergedOutput.authorities ?? []), ...output.authorities];
    }

    if (groupDiagnostics) {
      diagnostics = diagnostics
        ? {
            ...groupDiagnostics,
            toolsEnabled: diagnostics.toolsEnabled || groupDiagnostics.toolsEnabled,
            loreQueryToolEnabled:
              diagnostics.loreQueryToolEnabled || groupDiagnostics.loreQueryToolEnabled,
            providerRounds: diagnostics.providerRounds + groupDiagnostics.providerRounds,
            peakRoundTokens: Math.max(
              diagnostics.peakRoundTokens,
              groupDiagnostics.peakRoundTokens,
            ),
            peakRoundChars: Math.max(diagnostics.peakRoundChars, groupDiagnostics.peakRoundChars),
          }
        : groupDiagnostics;
    }
  }

  if (deps.stateManager && allPatches.length > 0) {
    await deps.stateManager.commitDomainCommand(allPatches);
  }

  return { patches: allPatches, narrativeSummary: '', itemOutput: mergedOutput, diagnostics };
}

/**
 * 把 EntityGenOutput 转成 StatePatch（保留 M3 零 id / 按名寻址 / 装备单 add_item 带 equippedSlot）。
 *
 * - equipment → add_item（带 equippedSlot，slot 归一化）
 * - inventory → add_item
 * - skills → add_skill
 * - statuses → add_status_effect
 * - ascension → update_character.value.ascension
 */
export function buildEntityGenPatches(output: EntityGenOutput, characterId: string): StatePatch[] {
  const patches: StatePatch[] = [];

  for (const equip of output.equipment) {
    patches.push({
      op: 'add_item',
      target: `characters.${characterId}`,
      value: {
        name: equip.name,
        description: equip.description,
        quantity: 1,
        type: '装备',
        rarity: equip.quality,
        equippedSlot: normalizeSlot(equip.slot),
        stats: equip.stats,
        durability: equip.durability,
        maxDurability: equip.durability,
        ...(equip.effects && Object.keys(equip.effects).length > 0
          ? { effects: equip.effects }
          : {}),
        ...(equip.protocolText ? { protocolText: equip.protocolText } : {}),
        ...(equip.tags?.length ? { tags: equip.tags } : {}),
      },
      metadata: { source: 'entity_gen', kind: 'equipment' },
    });
  }

  for (const inv of output.inventory) {
    patches.push({
      op: 'add_item',
      target: `characters.${characterId}`,
      value: {
        name: inv.name,
        description: inv.description,
        quantity: inv.quantity,
        type: inv.type,
        rarity: inv.rarity,
        ...(inv.effects && Object.keys(inv.effects).length > 0 ? { effects: inv.effects } : {}),
        ...(inv.protocolText ? { protocolText: inv.protocolText } : {}),
        ...(inv.tags?.length ? { tags: inv.tags } : {}),
      },
      metadata: { source: 'entity_gen', kind: 'inventory' },
    });
  }

  for (const skill of output.skills) {
    patches.push({
      op: 'add_skill',
      target: `characters.${characterId}`,
      value: {
        name: skill.name,
        description: skill.description,
        type: skill.type,
        cost: skill.cost,
        cooldown: skill.cooldown,
        ...(skill.quality ? { rarity: skill.quality } : {}),
        effects: skill.effects,
        ...(skill.skillPower !== undefined ? { skillPower: skill.skillPower } : {}),
        ...(skill.relevantAttribute ? { relevantAttribute: skill.relevantAttribute } : {}),
        ...(skill.damageType ? { damageType: skill.damageType } : {}),
        ...(skill.protocolText ? { protocolText: skill.protocolText } : {}),
        ...(skill.tags?.length ? { tags: skill.tags } : {}),
      },
      metadata: { source: 'entity_gen', kind: 'skill' },
    });
  }

  for (const st of output.statuses ?? []) {
    const owner = st.owner || characterId;
    const value: EntityStatusOutput & { owner: string } = { ...st, owner };
    patches.push({
      op: 'add_status_effect',
      target: `characters.${owner}`,
      value,
      metadata: { source: 'entity_gen', kind: 'status' },
    });
  }

  if (output.ascension) {
    patches.push({
      op: 'update_character',
      target: `characters.${characterId}`,
      value: { ascension: mapAscension(output.ascension, output) },
      metadata: { source: 'entity_gen', kind: 'ascension' },
    });
  }

  return patches;
}

/**
 * 把 CharGenOutput.ascension 映射为落库形状（elements/authorities/law）。
 * `extra` 的 elements/authorities（独立登神块）提供 effectDescriptions。
 */
function mapAscension(
  asc: CharGenOutput['ascension'],
  extra?: EntityGenOutput,
): CharacterState['ascension'] {
  return {
    enabled: asc.enabled,
    elements: (asc.elements ?? []).map((e, i) => ({
      name: e.name,
      description: e.description,
      effects: e.effects,
      effectDescriptions: e.effectDescriptions ?? extra?.elements?.[i]?.effectDescriptions,
    })),
    authority: (asc.authorities ?? []).map((a, i) => ({
      name: a.name,
      description: a.description,
      effects: a.effects,
      costDescription: a.costDescription,
      effectDescriptions: a.effectDescriptions ?? extra?.authorities?.[i]?.effectDescriptions,
    })),
    law: (asc.laws ?? []).map((l) => ({
      name: l.name,
      description: l.description,
      effects: [...(l.passiveEffects ?? []), ...(l.activeEffects ?? [])],
      costDescription: l.costDescription,
    })),
    deityPosition: asc.deityPosition || '',
    divineKingdom: asc.divineKingdom || { name: '', description: '' },
  };
}

// ---------- 通用调用体 ----------

export interface CallEntityGenRawOptions {
  /** 显式实体世界书筛选请求（缺省时由 `localParams` 自动推断） */
  loreRequest?: EntityLoreFilterRequest;
  /** 本次调用诊断回调 */
  onDiagnostics?: (diagnostics: EntityGenExecutionDiagnostics) => void;
}

/**
 * 调 `entity_gen` 的公共执行体（角色/物品/制作/重铸共用）。
 * localParams 由调用方决定，注入模板占位符。
 */
export async function callEntityGenRaw(
  request: {
    context: AgentContext;
    endpoint: ApiEndpoint;
    saveId: string;
    storyOutput?: string;
    configs?: import('../types/types').AgentConfig[];
    worldBooks?: import('../types/types').WorldBook[];
    presets?: import('../types/types').AgentPreset[];
  },
  deps: EntityGenDeps,
  localParams: Record<string, string>,
  options?: CallEntityGenRawOptions,
): Promise<EntityGenOutput> {
  const contextWithStory: AgentContext = {
    ...request.context,
    ...(request.storyOutput !== undefined
      ? { agentOutputs: new Map([['story', request.storyOutput]]) }
      : {}),
  };

  const loreRequest =
    options?.loreRequest ??
    inferEntityLoreFilterRequestFromLocalParams(contextWithStory, localParams);
  let filteredLore: EntityLoreFilterResult | undefined;
  let renderedEjsPass: AgentContext['ejsPass'];
  let postRenderStats = {
    loreStaticChars: 0,
    loreDynamicChars: 0,
    loreTotalChars: 0,
    promptTotalChars: 0,
  };

  try {
    const messages = await buildAgentMessagesAsync(
      'entity_gen',
      contextWithStory,
      request.configs,
      request.worldBooks,
      request.presets,
      localParams,
      (renderedCtx) => {
        renderedEjsPass = renderedCtx.ejsPass;
      },
      {
        entityLoreRequest: loreRequest,
        onEntityLoreFiltered: (res) => {
          filteredLore = res;
        },
        onPostRenderStats: (stats) => {
          postRenderStats = stats;
        },
      },
    );
    if (!messages || messages.length === 0) {
      // 模板找不到 / 空 messages 时返回空，不阻塞主流程（也避免打 API 触发 400）
      return EMPTY_OUTPUT;
    }

    const promptChars =
      postRenderStats.promptTotalChars ||
      messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);

    const entityConfig = request.configs?.find((c) => c.agentId === 'entity_gen');
    const client = deps.clientFactory('entity_gen', request.endpoint, request.saveId);
    const canUseTools = endpointSupportsToolCalls(request.endpoint, entityConfig, client);

    // 仅在存在权限内被局部省略的合法条目时，才将只读世界书补查工具纳入候选；
    // 注册与执行共用同一份 resolveAllowedTools 白名单结果，避免工具在过滤后被额外追加或绕过执行。
    const hasOmittedLore = Boolean(filteredLore && filteredLore.omittedEntries.length > 0);
    const candidateTools: ToolDefinition[] = hasOmittedLore
      ? [...getToolsForAgent('entity_gen'), createEntityLoreQueryTool()]
      : getToolsForAgent('entity_gen');
    const { tools, allowedToolNames } = canUseTools
      ? resolveAllowedTools(candidateTools, entityConfig?.allowedToolIds)
      : { tools: [] as ToolDefinition[], allowedToolNames: new Set<string>() };
    const loreQueryToolEnabled = allowedToolNames.has(ENTITY_LORE_QUERY_TOOL_NAME);
    const toolsActive = canUseTools && tools.length > 0;

    const toolContext: ToolExecutionContext = {
      characters: request.context.characters ?? [],
      variables: request.context.variables ?? {},
      saveId: request.saveId,
    };

    let loreQueryEjsContext: AgentContext['ejsPass'] | undefined;
    const getLoreQueryEjsContext = () => {
      if (!loreQueryEjsContext) {
        loreQueryEjsContext = buildReadOnlyEjsContext(
          'entity_gen',
          contextWithStory,
          entityConfig,
          request.configs,
          request.worldBooks,
          request.worldBooks,
          renderedEjsPass?.stDefinitions,
        );
      }
      return loreQueryEjsContext;
    };

    let customLoreQueryEjsContext: AgentContext['ejsPass'] | undefined;
    const getCustomLoreQueryEjsContext = () => {
      if (!customLoreQueryEjsContext) {
        customLoreQueryEjsContext = buildReadOnlyEjsContext(
          'entity_gen',
          contextWithStory,
          entityConfig,
          request.configs,
          request.worldBooks,
          request.worldBooks,
          undefined,
          { isolateCustomBooks: true },
        );
      }
      return customLoreQueryEjsContext;
    };

    let cumulativeToolChars = 0;
    let peakRoundChars = promptChars;

    const executeAllowedTool = async (name: string, args: Record<string, any>) => {
      if (!allowedToolNames.has(name)) {
        throw new Error(`工具 ${name} 不在 entity_gen 当前允许白名单内，禁止调用。`);
      }
      const toolResult =
        name === ENTITY_LORE_QUERY_TOOL_NAME && loreQueryToolEnabled && filteredLore
          ? await executeEntityLoreQueryTool(args, filteredLore.validEntries, {
              ejsContext: getLoreQueryEjsContext(),
              customEjsContext: getCustomLoreQueryEjsContext,
              fixedLore: contextWithStory.fixedLore,
            })
          : await executeToolCall(name, args, toolContext);
      const serializedLen = JSON.stringify(toolResult ?? null).length;
      cumulativeToolChars += serializedLen;
      peakRoundChars = Math.max(peakRoundChars, promptChars + cumulativeToolChars);
      return toolResult;
    };

    let result: EntityGenClientResult;
    if (toolsActive && client.chatWithTools) {
      // Agentic 路径（生产）：function calling 多轮循环
      result = await client.chatWithTools(
        { messages, tools, tool_choice: 'auto' },
        executeAllowedTool,
        { maxRounds: entityConfig?.maxToolCallRounds ?? 10 },
      );
    } else if (client.chat) {
      // 当前端点不支持工具调用、允许白名单为空或仅提供普通 chat → 走无工具直呼
      result = await client.chat(messages);
    } else if (client.chatWithTools) {
      // 测试替身仅有 chatWithTools，但端点禁用工具或白名单为空 → 显式传空 tools + tool_choice:'none'
      result = await client.chatWithTools(
        { messages, tools: [], tool_choice: 'none' },
        canUseTools
          ? executeAllowedTool
          : async () => {
              throw new Error('当前端点不支持工具调用');
            },
        { maxRounds: 1 },
      );
    } else {
      return EMPTY_OUTPUT;
    }

    const providerRounds = result.providerRounds?.length ?? 1;
    const roundTokenSamples = (result.providerRounds ?? [])
      .map((r) => r.promptTokens ?? r.tokensUsed ?? 0)
      .filter((n) => n > 0);
    const peakRoundTokens =
      roundTokenSamples.length > 0
        ? Math.max(...roundTokenSamples)
        : (result.promptTokens ?? result.tokensUsed ?? 0);

    const diagnostics: EntityGenExecutionDiagnostics = {
      lore: filteredLore?.diagnostics ?? {
        entityTypes: [...new Set(loreRequest.items.map((it) => it.entityType))],
        baselineEntryCount: 0,
        baselineRawChars: 0,
        selectedEntryCount: 0,
        selectedRawChars: 0,
        omittedEntryCount: 0,
        countsByCategory: {},
        baselineCountsByCategory: {},
        selectedKeys: [],
        dependencyKeys: [],
        whitelistKeys: [],
        rejectedRoots: [],
        excludedEntries: [],
        selectionReasons: {},
      },
      postRenderLoreChars: postRenderStats.loreTotalChars,
      postRenderPromptChars: promptChars,
      toolsEnabled: toolsActive,
      loreQueryToolEnabled,
      providerRounds,
      peakRoundTokens,
      peakRoundChars,
    };
    options?.onDiagnostics?.(diagnostics);
    logEngine(
      'info',
      'sidechain.entity_gen.diagnostics',
      `entity_gen 诊断：世界书 ${diagnostics.lore.selectedEntryCount}/${diagnostics.lore.baselineEntryCount} 条，渲染后 ${diagnostics.postRenderLoreChars} 字，调用 ${diagnostics.providerRounds} 轮，单轮峰值 ${diagnostics.peakRoundTokens} tok / ${diagnostics.peakRoundChars} 字`,
      () => ({ diagnostics }),
      { saveId: request.saveId, agentId: 'entity_gen' },
    );

    if (result.error) {
      console.warn('entity_gen 调用失败:', result.error);
      return EMPTY_OUTPUT;
    }
    if (!result.output && !result.rawResponse) return EMPTY_OUTPUT;

    return parseEntityGenOutput(result.output ?? result.rawResponse);
  } catch (err) {
    // entity_gen 失败不阻断主流程（与旧 char_gen/item_gen 链一致的容错策略）
    console.warn('entity_gen 调用失败，实体将无详细数值:', err);
    return EMPTY_OUTPUT;
  }
}

/**
 * 制作产物链入口（craft_gen 复用）：把 craft 的 `<item_requests>` 作为 ENTITY_REQUEST 注入，
 * 并沿用同一套 `entity-lore-filter` 世界书局部筛选规则。
 */
export async function callEntityGenForCraft(
  itemRequestsXML: string,
  craftDataXML: string,
  request: {
    context: AgentContext;
    endpoint: ApiEndpoint;
    saveId: string;
    storyOutput?: string;
    configs?: import('../types/types').AgentConfig[];
    worldBooks?: import('../types/types').WorldBook[];
    presets?: import('../types/types').AgentPreset[];
  },
  deps: EntityGenDeps,
  craftMeta?: CraftEntityLoreMeta,
  onDiagnostics?: (diagnostics: EntityGenExecutionDiagnostics) => void,
): Promise<EntityGenOutput> {
  const loreRequest = buildEntityLoreRequestFromCraft(
    itemRequestsXML,
    craftDataXML,
    request.context,
    craftMeta,
  );
  const output = await callEntityGenRaw(
    request,
    deps,
    {
      ENTITY_REQUEST: itemRequestsXML,
      CRAFT_RESULT: craftDataXML,
      REWRITE_TARGET: '',
      REWRITE_REASON: '',
    },
    { loreRequest, onDiagnostics },
  );
  return output;
}

// ---------- 组装 CharacterState ----------

/**
 * 纯函数：把 EntityGenOutput 组装为完整 CharacterState。
 * 角色自带的技能/装备/道具优先，顶层块（独立生成）补充去重。
 *
 * M3: 正式字段直写；ascension 数据内嵌；零 id。
 */
export function assembleCharacterState(
  output: EntityGenOutput,
  overrides: Partial<CharacterState> = {},
): CharacterState {
  const charData = output.character;
  if (!charData) {
    throw new Error('assembleCharacterState: output.character 缺失');
  }
  const tierConfig = getTierConfig(charData.tier);
  const tierName = tierConfig?.name ?? '普通';

  // 技能：角色自带优先，顶层补充（去重）
  const charSkills = charData.skills ?? [];
  const extraSkills = output.skills ?? [];
  const charSkillNames = new Set(charSkills.map((s) => s.name));
  const mergedSkills = [...extraSkills.filter((s) => !charSkillNames.has(s.name)), ...charSkills];

  const skills = mergedSkills.map((s) => {
    const rarity = normalizeRarity(s.quality ?? '');
    return {
      name: s.name,
      description: s.description,
      type: s.type,
      cost: s.cost ? { type: s.cost.type, amount: s.cost.amount } : undefined,
      cooldown: s.cooldown,
      level: 1,
      ...(rarity ? { rarity } : {}),
      effects: s.effects,
      ...(s.skillPower !== undefined ? { skillPower: s.skillPower } : {}),
      ...(s.relevantAttribute ? { relevantAttribute: s.relevantAttribute } : {}),
      ...(s.damageType ? { damageType: s.damageType } : {}),
      ...(s.protocolText ? { protocolText: s.protocolText } : {}),
      ...(s.tags?.length ? { tags: s.tags } : {}),
    };
  });

  // 装备：角色自带优先
  const charEquip = charData.equipment ?? [];
  const extraEquip = output.equipment ?? [];
  const charEquipNames = new Set(charEquip.map((e) => e.name));
  const mergedEquip = [...extraEquip.filter((e) => !charEquipNames.has(e.name)), ...charEquip];

  // 品质：与 buildEntityGenPatches 的 add_item 路径对齐（quality → rarity），并统一归一化
  const equippedItems: InventoryItem[] = mergedEquip.map((e) => {
    const rarity = normalizeRarity(e.quality ?? '');
    return {
      name: e.name,
      description: e.description,
      quantity: 1,
      type: '装备',
      ...(rarity ? { rarity } : {}),
      equippedSlot: normalizeSlot(e.slot),
      stats: e.stats,
      durability: e.durability,
      maxDurability: e.durability,
      effects: e.effects,
      ...(e.protocolText ? { protocolText: e.protocolText } : {}),
      ...(e.tags?.length ? { tags: e.tags } : {}),
    };
  });

  // 背包：角色自带优先
  const charInv = charData.inventory ?? [];
  const extraInv = output.inventory ?? [];
  const charInvNames = new Set(charInv.map((i) => i.name));
  const mergedInv = [...extraInv.filter((i) => !charInvNames.has(i.name)), ...charInv];

  const inventory: InventoryItem[] = [
    ...mergedInv.map((inv) => ({
      name: inv.name,
      description: inv.description,
      type: inv.type,
      quantity: inv.quantity,
      rarity: normalizeRarity(inv.rarity ?? '') || undefined,
      effects: inv.effects,
      ...(inv.protocolText ? { protocolText: inv.protocolText } : {}),
      ...(inv.tags?.length ? { tags: inv.tags } : {}),
    })),
    ...equippedItems,
  ];

  // 状态效果（顶层 statuses）→ 落库 StatusEffect 形状
  const statusEffects: CharacterState['statusEffects'] = (output.statuses ?? []).map((st) => ({
    name: st.name,
    description: st.description,
    category: st.category,
    stacks: st.stacks,
    maxStacks: st.maxStacks,
    remainingTime: st.remainingTime,
    timeUnit: st.timeUnit,
    source: 'entity_gen',
    effects: {},
    ...(st.effects ? { effectDescriptions: st.effectDescriptions ?? { ...st.effects } } : {}),
    ...(st.protocolText ? { protocolText: st.protocolText } : {}),
    ...(st.tags?.length ? { tags: st.tags } : {}),
  }));

  return createDefaultCharacterState({
    type: 'npc',
    name: charData.name,
    race: charData.race,
    identity: charData.identity,
    occupation: charData.occupation,
    tier: charData.tier,
    tierName,
    level: charData.level,
    attributes: charData.attributes,
    ...calcResources(charData.tier, charData.attributes),
    expToNext: xpToNextNumber(charData.level),
    ascension: mapAscension(charData.ascension, output),
    skills,
    inventory,
    statusEffects,
    appearance: charData.appearance,
    background: charData.background,
    personality: charData.personality,
    gender: charData.gender,
    outfit: charData.clothing,
    thoughts: charData.thoughts,
    customFields: {
      likes: charData.likes,
      faction: charData.faction,
      // 年龄线索：add_character 落库时换算成 ageAnchor（缺失/无效 → 此刻 18 岁、生日 1 月 1 日）
      ...(charData.age !== undefined ? { age: charData.age } : {}),
      ...(charData.birthday !== undefined ? { birthday: charData.birthday } : {}),
      ascensionPath: charData.ascension.path,
      ascensionDescription: charData.ascension.description,
    },
    ...overrides,
  });
}

// ========== 重铸（单条目，2026-08-24） ==========

/**
 * 把重铸输出转成「替换 patch」—— remove 旧的（按名）+ add 新的，同一次 commitDomainCommand 原子落库。
 * 只认 `replace === targetName` 的那一条。
 */
export function buildRewritePatches(
  output: EntityGenOutput,
  characterId: string,
  targetName: string,
): { patches: StatePatch[]; ok: boolean; reason?: string } {
  const patches: StatePatch[] = [];
  let matched: RewriteTarget | null = null;

  for (const sk of output.skills) {
    if (sk.replace && sk.replace === targetName) {
      matched = { kind: 'skill', entry: sk };
      break;
    }
  }
  if (!matched) {
    for (const eq of output.equipment) {
      if (eq.replace && eq.replace === targetName) {
        matched = { kind: 'equipment', entry: eq };
        break;
      }
    }
  }
  if (!matched) {
    for (const inv of output.inventory) {
      if (inv.replace && inv.replace === targetName) {
        matched = { kind: 'inventory', entry: inv };
        break;
      }
    }
  }
  if (!matched) {
    return {
      patches: [],
      ok: false,
      reason: 'entity_gen 未声明替换目标（replace 属性缺失或点名与目标不符）',
    };
  }

  // 1. remove 旧的（按名；技能 remove_skill，物品/装备 remove_item）
  patches.push(
    matched.kind === 'skill'
      ? { op: 'remove_skill', target: `characters.${characterId}`, value: { name: targetName } }
      : { op: 'remove_item', target: `characters.${characterId}`, value: { name: targetName } },
  );

  // 2. add 新的（照 buildEntityGenPatches 的形状）
  patches.push(
    ...buildEntityGenPatches(
      { ...EMPTY_OUTPUT, [matchedKindKey(matched.kind)]: [matched.entry as never] },
      characterId,
    ),
  );

  return { patches, ok: true };
}

function matchedKindKey(kind: RewriteTarget['kind']): 'skills' | 'equipment' | 'inventory' {
  return kind === 'skill' ? 'skills' : kind === 'equipment' ? 'equipment' : 'inventory';
}

/**
 * 单条目重铸：以条目当前数据 + 玩家描述为输入，调 entity_gen 重新编写该条目，
 * 然后 remove 旧的 + add 新的（同一次 commitDomainCommand，原子）。
 */
export async function rewriteLoadoutItem(
  request: RewriteLoadoutRequest,
  deps: EntityGenDeps,
): Promise<RewriteLoadoutResult> {
  const targetName = request.target.entry.name;
  const typeHint =
    request.target.kind === 'skill'
      ? 'skill'
      : request.target.kind === 'equipment'
        ? 'equipment'
        : 'item';

  const localParams: Record<string, string> = {
    ENTITY_REQUEST: `重铸模式：请重写条目「${targetName}」（类型 ${typeHint}），输出对应条目并在其上带 replace="${targetName}" 属性声明替换。`,
    REWRITE_TARGET: JSON.stringify(request.target.entry, null, 2),
    REWRITE_REASON: request.userDescription ?? '',
    CRAFT_RESULT: '',
  };

  const loreRequest = buildEntityLoreRequestFromRewrite(
    request.target,
    request.characterId,
    request.userDescription,
    request.context,
  );
  let diagnostics: EntityGenExecutionDiagnostics | undefined;
  const output = await callEntityGenRaw(
    { ...request, storyOutput: request.storyOutput ?? '' },
    deps,
    localParams,
    {
      loreRequest,
      onDiagnostics: (d) => {
        diagnostics = d;
      },
    },
  );

  const r = buildRewritePatches(output, request.characterId, targetName);
  if (!r.ok) return { ok: false, patches: [], itemOutput: output, reason: r.reason, diagnostics };

  if (deps.stateManager && r.patches.length > 0) {
    await deps.stateManager.commitDomainCommand(r.patches);
  }

  return { ok: true, patches: r.patches, itemOutput: output, diagnostics };
}

// ========== Helpers ==========

/** 从 AgentContext 解析玩家角色 location（新登场 NPC 默认继承） */
function resolvePlayerLocation(request: EntityGenRequest): string {
  const player = request.context.characters?.find((c) => c.type === 'player');
  return player?.location ?? '';
}

/**
 * 根据 marker.bodyText 粗略猜测装备槽位。
 * entity_gen 模板 prompt 用中文槽位名 (武器/护甲/身体/头部/饰品/腰带/鞋子/主手/副手/惯用手)。
 */
function guessSlot(bodyText: string, itemType: string): string {
  if (itemType !== 'equipment') return '';
  const t = bodyText;
  if (/杖|剑|刀|弓|枪|斧|锤|棍|长枪|匕/.test(t)) return '武器';
  if (/袍|甲|铠|衣|衫|长袍/.test(t)) return '身体';
  if (/盔|帽|冠|头巾/.test(t)) return '头部';
  if (/靴|鞋|护腿|腿甲/.test(t)) return '鞋子';
  if (/戒|戒指/.test(t)) return '饰品';
  if (/项链|护符|项圈/.test(t)) return '饰品';
  if (/腰带|束带/.test(t)) return '腰带';
  return '身体';
}

// ========== $chargen API（兼容旧引用点） ==========

export const $chargen = {
  /** 运行完整实体生成链（角色/物品） */
  generate: runEntityGenChain,
  /** 组装 CharacterState (纯函数) */
  assemble: assembleCharacterState,
};
