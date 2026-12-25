/**
 * AI JSON → `StatePatch[]` 的**纯翻译层**（Q-19）。
 *
 * 这些规则此前挤在 `agent-orchestrator.processStageMarkers` 里 —— 一个从 765 行写到
 * 1327 行的私有方法，一并塞着 stage 归类、正则抠块、落库、marker 回调编排。
 * 翻译本身是纯函数（输入 parsed 对象，输出 patch 数组）却没有函数边界，于是
 * `agent-orchestrator.test.ts` 里想断言「AI 给 `path=equipment` 应该产一条
 * `add_item`」，得先搭一整条 pipeline + mock client + mock StateManager。
 *
 * 这条缝**不违反 ADR-21**：`commitChatState` 仍是唯一写入口，搬走的只是纯映射，
 * 反而让 ADR-21 更容易审计 —— 本文件没有任何 I/O，连 import 都只有类型。
 *
 * 🔴 留在 orchestrator 的：marker 的 position 偏移重算。它会 mutate
 * `this.pendingCraftMarkers` 与 `this.context.agentOutputs`，不是翻译。
 */
import type { StatePatch, StatePatchOp } from '../types/types';
import { normalizeSlot } from '../content/field-enums';
import { parsePositiveIntQuantity } from '../story/marker-protocol';

/** 提取可选的交付关联标识与动作序号（只保留非空字符串与有限数字） */
function readDeliveryMeta(entry: Record<string, any> | undefined): Record<string, any> {
  if (!entry || typeof entry !== 'object') return {};
  const meta: Record<string, any> = {};
  const deliveryRaw = entry.deliveryId ?? entry.delivery;
  if (typeof deliveryRaw === 'string' && deliveryRaw.trim().length > 0) {
    meta.deliveryId = deliveryRaw.trim();
  }
  if (typeof entry.order === 'number' && Number.isFinite(entry.order)) {
    meta.order = entry.order;
  }
  return meta;
}

/** 校验并读取显式数量字段：缺省允许回落 defaultValue；显式给出时必须为正整数，否则返回 null */
function readPatchQuantity(raw: unknown, defaultValue: number | null): number | null {
  if (raw === undefined) return defaultValue;
  return parsePositiveIntQuantity(raw);
}

/**
 * dispatcher 的 `tile_ops` 分节认得的六个 op（地图 v1.2 / ADR-33 §2）。
 *
 * 🔴 白名单是**必须的**：不筛一遍就等于让 AI 从这个分节写任意 `StatePatchOp` ——
 *    一条 `{"op":"remove_character","tile":"…"}` 会带着 `target:'map'` 直落进管线。
 *    这个分节的授权面就是这六条，别的一律当没写。
 */
const TILE_OP_NAMES = new Set<string>([
  'tile_status_add',
  'tile_status_remove',
  'tile_building_add',
  'tile_building_update',
  'tile_dev_progress_add',
  'tile_history_note',
]);

/** 非空字符串（`tile_ops` 与各分节必填串字段判据） */
function isFilledString(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.trim().length > 0;
}

/** 纯对象守卫（排除 null / 数组 / 原始值） */
function isPlainObject(raw: unknown): raw is Record<string, any> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw);
}

/** 安全读取数组分节：非数组时记告警并跳过，不抛 TypeError 连坐整批 */
function readArraySection(raw: unknown, section: string): unknown[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    console.warn(`[Orchestrator] vars_update <json> 结构不符：${section} 不是数组，已跳过`);
    return [];
  }
  return raw;
}

/** 安全读取对象分节：非纯对象时记告警并跳过 */
function readObjectSection(raw: unknown, section: string): Record<string, any> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isPlainObject(raw)) {
    console.warn(`[Orchestrator] vars_update <json> 结构不符：${section} 不是对象，已跳过`);
    return undefined;
  }
  return raw;
}

/** 某条 `tile_ops` 除 `tile` 之外还缺不缺必填字段（缺了整条丢，不产半条补丁） */
function tileOpMissingRequired(op: string, row: Record<string, unknown>): boolean {
  switch (op) {
    case 'tile_status_add':
    case 'tile_status_remove':
      return !isFilledString(row.title);
    case 'tile_building_add':
      return !isFilledString(row.name);
    case 'tile_building_update':
      // 🔴 `main: true` 寻址的是**主建筑**（地图 v1.2 §F4b·裁定 §8-19），它的名字随发展档
      //    漂移、不是稳定键 —— 那条路径上 `name` 是可选的**改名**而不是必填的地址。
      //    照旧要求 name 的话，「把城堡授予玩家」这条最要紧的 op 会在这里被静默丢掉。
      return row.main === true ? false : !isFilledString(row.name);
    case 'tile_dev_progress_add':
      return !Number.isFinite(Number(row.amount)) || Number(row.amount) === 0;
    case 'tile_history_note':
      return !isFilledString(row.text);
    default:
      return true;
  }
}

/**
 * dispatcher `<json>.tile_ops` → 六个地块事实 op 的 StatePatch（地图 v1.2 / ADR-33 §2）。
 *
 * 容错口径照本文件既有惯例（`buildNewsPatches`）：**整份认不出就当没写**（不是数组 → 空数组），
 * 单条认不出**只丢那一条**。地块 op 是叙事旁路，一条写坏的记录不该带走同一轮里其他五条。
 *
 * 🔴 `target` 恒为 `'map'`、寻址走 `value.tile`（`StatePatchOp` 那六行的注释讲了为什么）。
 */
function buildTileOpPatches(raw: unknown): StatePatch[] {
  if (!Array.isArray(raw)) return [];
  const patches: StatePatch[] = [];

  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue;
    const { op, ...rest } = item as Record<string, unknown>;
    if (typeof op !== 'string' || !TILE_OP_NAMES.has(op)) {
      console.warn('[Orchestrator] tile_ops 条目的 op 不在六个地块 op 之内，跳过:', op);
      continue;
    }
    const tile = typeof rest.tile === 'string' ? rest.tile.trim() : '';
    if (tile.length === 0) {
      console.warn('[Orchestrator] tile_ops 条目缺 tile（地块名），跳过:', op);
      continue;
    }
    if (tileOpMissingRequired(op, rest)) {
      console.warn('[Orchestrator] tile_ops 条目缺必填字段，跳过:', op);
      continue;
    }
    patches.push({
      op: op as StatePatchOp,
      target: 'map',
      value: { ...rest, tile },
      metadata: { source: 'request_dispatcher' },
    });
  }

  return patches;
}

/** dispatcher <json> 的变量路径是否为世界新闻（含子路径，如 世界新闻.0） */
function isWorldNewsPath(path: unknown): boolean {
  return typeof path === 'string' && (path === '世界新闻' || path.startsWith('世界新闻.'));
}

/**
 * 世界新闻值 → add_news StatePatch 列表（#16 双轨退役: 变量路径退役，唯一真源 profile.news）
 *
 * AI 只填叙事字段 {title(必), content(必), category?}（铁律3，id/publishedAt/read 由 Code 补）。
 * 兼容 dispatcher 的输出形态（AI 实际形状不可控，宽容解析）:
 * - 字符串 → 作 content，标题取首句截断，category 兜底 '世界'
 * - 对象 {title?, content?, category?} → 直用，缺失侧互补
 * - 对象 {date?, event?/text?/news?} → 真机实测形状（2026-07-17）: event 作 content，date 拼前缀
 * - 数组 → 逐条按上述规则展开
 * 空串/null/不可识别值 → 丢弃（不产 patch，也不落变量）。
 */
function buildNewsPatches(
  raw: unknown,
  operation: 'replace' | 'insert',
): import('../types/types').StatePatch[] {
  const items = Array.isArray(raw) ? raw : [raw];
  const patches: import('../types/types').StatePatch[] = [];

  for (const item of items) {
    let title = '';
    let content = '';
    let category: string | undefined;

    if (typeof item === 'string') {
      content = item.trim();
      category = '世界';
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, any>;
      if (typeof obj.title === 'string') title = obj.title.trim();
      // content 候选键宽容: content > event > text > news（真机实测 AI 产 {date, event} 形状）
      const contentRaw = [obj.content, obj.event, obj.text, obj.news].find(
        (v) => typeof v === 'string' && v.trim(),
      );
      if (contentRaw) content = String(contentRaw).trim();
      if (typeof obj.category === 'string' && obj.category) category = obj.category;
      // 游戏内日期是叙事信息 → 拼 content 前缀（publishedAt 是 Code 补的现实时间戳，两者语义不同）
      const dateStr = typeof obj.date === 'string' ? obj.date.trim() : '';
      if (dateStr && content && !content.startsWith('【')) content = `【${dateStr}】${content}`;
    }

    // title/content 互补（applyAddNews 两者必填）
    if (!content && title) content = title;
    if (!title && content) {
      // 短标题: 取首句，截断 20 字（剥掉日期前缀再取）
      const bare = content.replace(/^【[^】]*】/, '');
      const firstSentence = bare.split(/[。！？!?\n]/)[0] || bare;
      title = firstSentence.slice(0, 20);
    }
    if (!title || !content) {
      console.warn('[Orchestrator] 世界新闻条目缺 title/content，跳过:', item);
      continue;
    }

    patches.push({
      op: 'add_news',
      target: 'news', // M2 约定: applyAddNews 落 profile.news，target 仅作标识
      value: category ? { title, content, category } : { title, content },
      metadata: { source: 'request_dispatcher', operation },
    });
  }

  return patches;
}

/**
 * request_dispatcher 的 `<json>` → 全局变量补丁。
 *
 * `delta_time` 不在这里落地（它走 `applyTimeAdvance` 而非 patch），原样带出去由
 * 调用方处理 —— 那一步有 I/O，不属于纯翻译。
 */
export function buildDispatcherPatches(parsed: Record<string, any>): {
  patches: StatePatch[];
  deltaTime: number | undefined;
} {
  const patches: StatePatch[] = [];
  if (!isPlainObject(parsed)) {
    if (parsed !== undefined && parsed !== null) {
      console.warn('[Orchestrator] dispatcher 载荷不是对象，已跳过');
    }
    return { patches, deltaTime: undefined };
  }

  for (const r of readArraySection(parsed.replace, 'replace')) {
    if (!isPlainObject(r)) {
      console.warn('[Orchestrator] replace 条目不是对象，跳过:', r);
      continue;
    }
    // M5: 世界新闻 → add_news（#16 双轨退役）— 不再写 variables.世界新闻，改落 profile.news
    if (isWorldNewsPath(r.path)) {
      patches.push(...buildNewsPatches(r.value, 'replace'));
      continue;
    }
    if (!isFilledString(r.path)) {
      console.warn('[Orchestrator] replace 条目缺 path，跳过:', r);
      continue;
    }
    patches.push({
      op: 'set_variable',
      target: `variables.${r.path}`,
      value: r.value,
      metadata: {
        source: 'request_dispatcher',
        operation: 'replace',
        ...readDeliveryMeta(r),
      },
    });
  }
  for (const ins of readArraySection(parsed.insert, 'insert')) {
    if (!isPlainObject(ins)) {
      console.warn('[Orchestrator] insert 条目不是对象，跳过:', ins);
      continue;
    }
    // M5: 世界新闻 → add_news（#16 双轨退役）— insert 路径同样拦截
    if (isWorldNewsPath(ins.path)) {
      patches.push(...buildNewsPatches(ins.value, 'insert'));
      continue;
    }
    if (!isFilledString(ins.path)) {
      console.warn('[Orchestrator] insert 条目缺 path，跳过:', ins);
      continue;
    }
    patches.push({
      op: 'insert_variable',
      target: `variables.${ins.path}`,
      value: ins.value,
      metadata: {
        source: 'request_dispatcher',
        operation: 'insert',
        index: ins.index,
        ...readDeliveryMeta(ins),
      },
    });
  }

  // 地图 v1.2（ADR-33 §2）：地块事实 op 与变量补丁同处一个 `<json>`，翻译在这里收口
  patches.push(...buildTileOpPatches(parsed.tile_ops));

  const deltaTime =
    typeof parsed.delta_time === 'number' && parsed.delta_time > 0 ? parsed.delta_time : undefined;
  return { patches, deltaTime };
}

/** vars_update 翻译诊断：记录被拒的非法数量/越权键（供交付结算阻断，而非静默吞掉） */
export interface VarsUpdateTranslationIssue {
  code: 'invalid_quantity' | 'forbidden_items_add' | 'forbidden_modify_quantity';
  message: string;
  deliveryId?: string;
  owner?: string;
  itemName?: string;
}

/**
 * vars_update 的 `<json>` → 角色 / 物品 / 好感度补丁（附带校验问题列表）。
 *
 * CTX-01 规则：
 * - 已有物品数量增量唯一映射到 `characters.add` (`path="inventory"`) → `add_item`（正整数增量，沿用同名累加）；
 * - `items.add` 禁止使用（避免与 `characters.add.inventory` / `entity_gen` 双重入库）；
 * - `items.modify` 严格仅改描述/耐久/属性，禁止改 `quantity` 或从描述推测数量增量。
 */
export function buildVarsUpdatePatchesWithIssues(parsed: Record<string, any>): {
  patches: StatePatch[];
  issues: VarsUpdateTranslationIssue[];
} {
  const patches: StatePatch[] = [];
  const issues: VarsUpdateTranslationIssue[] = [];
  if (!isPlainObject(parsed)) {
    if (parsed !== undefined && parsed !== null) {
      console.warn('[Orchestrator] vars_update 载荷不是对象，已跳过');
    }
    return { patches, issues };
  }

  const charactersSection = readObjectSection(parsed.characters, 'characters');

  // --- characters.replace → set_hp/set_mp/set_sp/set_location/update_character ---
  // M4: 名字寻址唯一化（铁律1）— key 只认 name，缺 name 跳过
  for (const r of readArraySection(charactersSection?.replace, 'characters.replace')) {
    if (!isPlainObject(r)) {
      console.warn('[Orchestrator] characters.replace 条目不是对象，跳过:', r);
      continue;
    }
    if (!isFilledString(r.name)) {
      console.warn('[Orchestrator] characters.replace 条目缺 name，跳过');
      continue;
    }
    if (!isFilledString(r.path)) {
      console.warn('[Orchestrator] characters.replace 条目缺 path，跳过');
      continue;
    }
    const key = r.name;
    const { path, value } = r;
    const deliveryMeta = readDeliveryMeta(r);
    switch (path) {
      case 'hp':
        patches.push({
          op: 'set_hp',
          target: `characters.${key}`,
          value,
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'mp':
        patches.push({
          op: 'set_mp',
          target: `characters.${key}`,
          value,
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'sp':
        patches.push({
          op: 'set_sp',
          target: `characters.${key}`,
          value,
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'location':
        patches.push({
          op: 'set_location',
          target: `characters.${key}`,
          value: value,
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'currentAction':
        // M3: currentAction 走 update_character，不再顶掉 location（#19 翻译侧收口）
        patches.push({
          op: 'update_character',
          target: `characters.${key}`,
          value: { currentAction: value },
          metadata: { source: 'vars_update', path, ...deliveryMeta },
        });
        break;
      default:
        patches.push({
          op: 'update_character',
          target: `characters.${key}`,
          value: { [path]: value },
          metadata: { source: 'vars_update', path, ...deliveryMeta },
        });
    }
  }

  // --- characters.delta → delta_hp/delta_mp/delta_sp/update_character(delta) ---
  // M4: 名字寻址唯一化（铁律1）— key 只认 name，缺 name 跳过
  for (const d of readArraySection(charactersSection?.delta, 'characters.delta')) {
    if (!isPlainObject(d)) {
      console.warn('[Orchestrator] characters.delta 条目不是对象，跳过:', d);
      continue;
    }
    if (!isFilledString(d.name)) {
      console.warn('[Orchestrator] characters.delta 条目缺 name，跳过');
      continue;
    }
    if (!isFilledString(d.path)) {
      console.warn('[Orchestrator] characters.delta 条目缺 path，跳过');
      continue;
    }
    const key = d.name;
    const { path, amount } = d;
    const deliveryMeta = readDeliveryMeta(d);
    switch (path) {
      case 'hp':
        patches.push({
          op: 'delta_hp',
          target: `characters.${key}`,
          amount,
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'mp':
        patches.push({
          op: 'delta_mp',
          target: `characters.${key}`,
          amount,
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'sp':
        patches.push({
          op: 'delta_sp',
          target: `characters.${key}`,
          amount,
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'money':
        // M3: money delta 走 update_character + metadata.delta=true（M2 Task 9 真加法承接 #20）
        patches.push({
          op: 'update_character',
          target: `characters.${key}`,
          value: { money: amount },
          metadata: { source: 'vars_update', path, delta: true, ...deliveryMeta },
        });
        break;
      default:
        patches.push({
          op: 'update_character',
          target: `characters.${key}`,
          value: { [path]: amount },
          metadata: { source: 'vars_update', path, delta: true, ...deliveryMeta },
        });
    }
  }

  // --- characters.add → add_status_effect/add_skill/add_item（M3: 零 id 生成，装备单 patch） ---
  // M4: 名字寻址唯一化（铁律1）— key 只认 name，缺 name 跳过
  for (const a of readArraySection(charactersSection?.add, 'characters.add')) {
    if (!isPlainObject(a)) {
      console.warn('[Orchestrator] characters.add 条目不是对象，跳过:', a);
      continue;
    }
    if (!isFilledString(a.name)) {
      console.warn('[Orchestrator] characters.add 条目缺 name，跳过');
      continue;
    }
    if (!isFilledString(a.path)) {
      console.warn('[Orchestrator] characters.add 条目缺 path，跳过');
      continue;
    }
    const key = a.name;
    const { path, value } = a;
    const deliveryMeta = readDeliveryMeta(a);
    switch (path) {
      case 'statusEffects':
        patches.push({
          op: 'add_status_effect',
          target: `characters.${key}`,
          value,
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'skills':
        patches.push({
          op: 'add_skill',
          target: `characters.${key}`,
          value,
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'inventory': {
        // CTX-01 第 1 步：唯一映射到 characters.add.inventory → add_item；显式 quantity 必须为正整数
        const valObj = isPlainObject(value) ? value : undefined;
        const itemName = typeof valObj?.name === 'string' ? valObj.name.trim() : '';
        const qty = readPatchQuantity(valObj?.quantity, 1);
        if (qty === null) {
          const message = `characters.add.inventory「${itemName || '未知物品'}」的 quantity 必须为正整数，实际为 ${JSON.stringify(valObj?.quantity)}`;
          console.warn('[Orchestrator]', message);
          issues.push({
            code: 'invalid_quantity',
            message,
            deliveryId: deliveryMeta.deliveryId,
            owner: key,
            itemName: itemName || undefined,
          });
          continue;
        }
        // M3: 单 add_item，无 id 生成，equippedSlot 直传
        patches.push({
          op: 'add_item',
          target: `characters.${key}`,
          value: {
            name: itemName || '未知物品',
            description: valObj?.description,
            quantity: qty,
            type: valObj?.type,
            rarity: valObj?.rarity,
            equippedSlot: valObj?.equippedSlot ?? null,
          },
          metadata: { source: 'vars_update', path, add: true, ...deliveryMeta },
        });
        break;
      }
      case 'equipment': {
        // M3: 装备=带 equippedSlot 的物品，单 add_item 落库（不再 add_item+equip_item 两步）
        // M4: itemId 过渡读拆除（原 itemId 语义已废，只认 name）
        const valObj = isPlainObject(value) ? value : undefined;
        const eqName = valObj?.name ?? '未知装备';
        const eqSlot = normalizeSlot(valObj?.slot ?? '');
        patches.push({
          op: 'add_item',
          target: `characters.${key}`,
          value: {
            name: eqName,
            description: valObj?.description,
            quantity: 1,
            type: '装备',
            rarity: valObj?.rarity,
            equippedSlot: eqSlot, // null = 槽位不可识别，留背包
          },
          metadata: { source: 'vars_update', path, add: true, ...deliveryMeta },
        });
        break;
      }
      default:
        patches.push({
          op: 'update_character',
          target: `characters.${key}`,
          value: { [path]: value },
          metadata: { source: 'vars_update', path, add: true, ...deliveryMeta },
        });
    }
  }

  // --- characters.remove → remove_status_effect/unequip_item/remove_skill（M3: 统一 {name} 对象形态） ---
  // M4: 名字寻址唯一化（铁律1）— key 只认 name，缺 name 跳过
  for (const rm of readArraySection(charactersSection?.remove, 'characters.remove')) {
    if (!isPlainObject(rm)) {
      console.warn('[Orchestrator] characters.remove 条目不是对象，跳过:', rm);
      continue;
    }
    if (!isFilledString(rm.name)) {
      console.warn('[Orchestrator] characters.remove 条目缺 name，跳过');
      continue;
    }
    if (!isFilledString(rm.path)) {
      console.warn('[Orchestrator] characters.remove 条目缺 path，跳过');
      continue;
    }
    if (rm.path !== 'equipment' && !isFilledString(rm.target)) {
      console.warn('[Orchestrator] characters.remove 条目缺 path/target，跳过');
      continue;
    }
    const key = rm.name;
    const { path, target: rmTarget } = rm;
    const deliveryMeta = readDeliveryMeta(rm);
    switch (path) {
      case 'statusEffects':
        patches.push({
          op: 'remove_status_effect',
          target: `characters.${key}`,
          value: { name: rmTarget },
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'equipment':
        patches.push({
          op: 'unequip_item',
          target: `characters.${key}`,
          value: {
            ...(isFilledString(rmTarget) ? { name: rmTarget } : {}),
            ...(isFilledString(rm.slot) ? { slot: rm.slot } : {}),
          },
          metadata: { source: 'vars_update', ...deliveryMeta },
        });
        break;
      case 'skills':
        patches.push({
          op: 'remove_skill',
          target: `characters.${key}`,
          value: { name: rmTarget },
          metadata: { source: 'vars_update', path, remove: true, ...deliveryMeta },
        });
        break;
    }
  }

  const itemsSection = readObjectSection(parsed.items, 'items');

  // --- items.add（禁止：唯一映射是 characters.add.inventory → add_item） ---
  for (const invalidAdd of readArraySection(itemsSection?.add, 'items.add')) {
    if (!isPlainObject(invalidAdd)) {
      console.warn('[Orchestrator] items.add 条目不是对象，跳过:', invalidAdd);
      continue;
    }
    const deliveryMeta = readDeliveryMeta(invalidAdd);
    const itemName = invalidAdd.target ?? invalidAdd.name;
    const message = `items.add 不受支持（物品「${itemName ?? '未知'}」增量必须走 characters.add.inventory → add_item）`;
    console.warn('[Orchestrator]', message);
    issues.push({
      code: 'forbidden_items_add',
      message,
      deliveryId: deliveryMeta.deliveryId,
      owner: invalidAdd.owner,
      itemName,
    });
  }

  // --- items.consume → remove_item ---
  for (const c of readArraySection(itemsSection?.consume, 'items.consume')) {
    if (!isPlainObject(c)) {
      console.warn('[Orchestrator] items.consume 条目不是对象，跳过:', c);
      continue;
    }
    if (!isFilledString(c.owner) || !isFilledString(c.target)) {
      console.warn('[Orchestrator] items.consume 条目缺 owner/target，跳过:', c);
      continue;
    }
    const deliveryMeta = readDeliveryMeta(c);
    const qty = readPatchQuantity(c.quantity, 1);
    if (qty === null) {
      const message = `items.consume「${c.target}」的 quantity 必须为正整数，实际为 ${JSON.stringify(c.quantity)}`;
      console.warn('[Orchestrator]', message);
      issues.push({
        code: 'invalid_quantity',
        message,
        deliveryId: deliveryMeta.deliveryId,
        owner: c.owner,
        itemName: c.target,
      });
      continue;
    }
    patches.push({
      op: 'remove_item',
      target: `characters.${c.owner}`,
      value: { name: c.target, quantity: qty },
      metadata: { source: 'vars_update', operation: 'consume', ...deliveryMeta },
    });
  }

  // --- items.equip → equip_item ---
  for (const e of readArraySection(itemsSection?.equip, 'items.equip')) {
    if (!isPlainObject(e)) {
      console.warn('[Orchestrator] items.equip 条目不是对象，跳过:', e);
      continue;
    }
    if (!isFilledString(e.owner) || !isFilledString(e.target)) {
      console.warn('[Orchestrator] items.equip 条目缺 owner/target，跳过:', e);
      continue;
    }
    // M2: e.target 本来就是物品名 → {name, slot}（杀 #23）// M3 重写
    patches.push({
      op: 'equip_item',
      target: `characters.${e.owner}`,
      value: { name: e.target, slot: e.slot },
      metadata: { source: 'vars_update', operation: 'equip', ...readDeliveryMeta(e) },
    });
  }

  // --- items.unequip → unequip_item ---
  for (const u of readArraySection(itemsSection?.unequip, 'items.unequip')) {
    if (!isPlainObject(u)) {
      console.warn('[Orchestrator] items.unequip 条目不是对象，跳过:', u);
      continue;
    }
    if (!isFilledString(u.owner) || !isFilledString(u.target)) {
      console.warn('[Orchestrator] items.unequip 条目缺 owner/target，跳过:', u);
      continue;
    }
    // M2: u.target 是物品名 → {name} 对象形态（applyUnequipItem 按名脱）// M3 重写
    patches.push({
      op: 'unequip_item',
      target: `characters.${u.owner}`,
      value: { name: u.target },
      metadata: { source: 'vars_update', operation: 'unequip', ...readDeliveryMeta(u) },
    });
  }

  // --- items.transfer → transfer_item（M3: 单 patch 原子转移，杀 #5 transfer 断裂） ---
  for (const t of readArraySection(itemsSection?.transfer, 'items.transfer')) {
    if (!isPlainObject(t)) {
      console.warn('[Orchestrator] items.transfer 条目不是对象，跳过:', t);
      continue;
    }
    if (!isFilledString(t.from) || !isFilledString(t.to) || !isFilledString(t.target)) {
      console.warn('[Orchestrator] items.transfer 条目缺 from/to/target，跳过:', t);
      continue;
    }
    const deliveryMeta = readDeliveryMeta(t);
    const qty = readPatchQuantity(t.quantity, 1);
    if (qty === null) {
      const message = `items.transfer「${t.target}」的 quantity 必须为正整数，实际为 ${JSON.stringify(t.quantity)}`;
      console.warn('[Orchestrator]', message);
      issues.push({
        code: 'invalid_quantity',
        message,
        deliveryId: deliveryMeta.deliveryId,
        owner: t.from,
        itemName: t.target,
      });
      continue;
    }
    patches.push({
      op: 'transfer_item',
      target: `characters.${t.from}`,
      value: { name: t.target, to: t.to, quantity: qty },
      metadata: { source: 'vars_update', operation: 'transfer', ...deliveryMeta },
    });
  }

  // --- items.modify → update_item ---
  for (const m of readArraySection(itemsSection?.modify, 'items.modify')) {
    if (!isPlainObject(m)) {
      console.warn('[Orchestrator] items.modify 条目不是对象，跳过:', m);
      continue;
    }
    if (!isFilledString(m.owner) || !isFilledString(m.target)) {
      console.warn('[Orchestrator] items.modify 条目缺 owner/target，跳过:', m);
      continue;
    }
    // M2: itemUpdate 假字段被 update_character 白名单拒 → 改专用 op update_item {name, changes} // M3 重写
    // changes 里的 name/quantity/id 是 update_item 禁改键 → 剥离（防 AI 夹带触发 throw），
    // 且严禁从 description 推测任何数量变化。
    const rawChanges = isPlainObject(m.changes) ? m.changes : {};
    const deliveryMeta = readDeliveryMeta(m);
    if ('quantity' in rawChanges && rawChanges.quantity !== undefined) {
      issues.push({
        code: 'forbidden_modify_quantity',
        message: `items.modify「${m.target}」禁止修改 quantity（已剥离；数量变更请走 characters.add.inventory 或 items.consume）`,
        deliveryId: deliveryMeta.deliveryId,
        owner: m.owner,
        itemName: m.target,
      });
    }
    const { name: _n, quantity: _q, id: _i, ...changes } = rawChanges;
    patches.push({
      op: 'update_item',
      target: `characters.${m.owner}`,
      value: { name: m.target, changes },
      metadata: { source: 'vars_update', operation: 'modify', ...deliveryMeta },
    });
  }

  const affectionsSection = readObjectSection(parsed.affections, 'affections');

  // --- affections.set/delta → set_affection/delta_affection（M5: #15 #44 好感度接线，写 profile.affections） ---
  // M4 prompt 教的键格式: {"affections":{"set":[{name,value}],"delta":[{name,amount}]}}
  for (const s of readArraySection(affectionsSection?.set, 'affections.set')) {
    if (!isPlainObject(s)) {
      console.warn('[Orchestrator] affections.set 条目不是对象，跳过:', s);
      continue;
    }
    if (!isFilledString(s.name)) {
      console.warn('[Orchestrator] affections.set 条目缺 name，跳过');
      continue;
    }
    patches.push({
      op: 'set_affection',
      target: `affections.${s.name}`,
      value: s.value,
      metadata: { source: 'vars_update', ...readDeliveryMeta(s) },
    });
  }
  for (const d of readArraySection(affectionsSection?.delta, 'affections.delta')) {
    if (!isPlainObject(d)) {
      console.warn('[Orchestrator] affections.delta 条目不是对象，跳过:', d);
      continue;
    }
    if (!isFilledString(d.name)) {
      console.warn('[Orchestrator] affections.delta 条目缺 name，跳过');
      continue;
    }
    patches.push({
      op: 'delta_affection',
      target: `affections.${d.name}`,
      amount: d.amount,
      metadata: { source: 'vars_update', ...readDeliveryMeta(d) },
    });
  }

  // --- fp.delta → delta_variable profile.fp（命运点数：**存档级**元货币，可由叙事驱动盈亏） ---
  // 🔴 FP 不在角色身上 —— `customFields.destinyPoints` 只是建号快照（`create-journey.ts` 已把它
  //    作为开局 FP 计入 profile.fp）。故 AI 只声明 `fp.delta`，由既有 FP 账务（addFP/spendFP）落库；
  //    只接受有限非零数值，0 / 缺省不产 patch。
  const fpSection = readObjectSection(parsed.fp, 'fp');
  const fpDelta = fpSection?.delta;
  if (typeof fpDelta === 'number' && Number.isFinite(fpDelta) && fpDelta !== 0) {
    patches.push({
      op: 'delta_variable',
      target: 'profile.fp',
      amount: fpDelta,
      metadata: { source: 'vars_update', ...readDeliveryMeta(fpSection) },
    });
  }

  return { patches, issues };
}

/** vars_update 的 `<json>` → 角色 / 物品 / 好感度补丁 */
export function buildVarsUpdatePatches(parsed: Record<string, any>): StatePatch[] {
  return buildVarsUpdatePatchesWithIssues(parsed).patches;
}

/** vars_update 的 `<json>.quests` → 任务补丁（Phase 10g） */
export function buildQuestPatches(quests: Record<string, any>): StatePatch[] {
  const patches: StatePatch[] = [];
  if (!isPlainObject(quests)) {
    if (quests !== undefined && quests !== null) {
      console.warn('[Orchestrator] quests 不是对象，已跳过');
    }
    return patches;
  }

  for (const q of readArraySection(quests.upsert, 'quests.upsert')) {
    if (!isPlainObject(q)) {
      console.warn('[Orchestrator] quests.upsert 条目不是对象，跳过:', q);
      continue;
    }
    const { name, deliveryId: _d, delivery: _d2, order: _o, ...questFields } = q;
    if (!isFilledString(name)) {
      console.warn('[Orchestrator] quests.upsert 条目缺 name，跳过');
      continue;
    }
    patches.push({
      op: 'update_quest',
      target: `quests.${name}`,
      value: { name, ...questFields },
      metadata: { source: 'vars_update', operation: 'upsert', ...readDeliveryMeta(q) },
    });
  }

  for (const q of readArraySection(quests.remove, 'quests.remove')) {
    if (!isPlainObject(q)) {
      console.warn('[Orchestrator] quests.remove 条目不是对象，跳过:', q);
      continue;
    }
    if (!isFilledString(q.name)) {
      console.warn('[Orchestrator] quests.remove 条目缺 name，跳过');
      continue;
    }
    patches.push({
      op: 'remove_quest',
      target: `quests.${q.name}`,
      value: { name: q.name }, // #40: 形态统一为 {name} 对象
      metadata: { source: 'vars_update', operation: 'remove', ...readDeliveryMeta(q) },
    });
  }

  return patches;
}
