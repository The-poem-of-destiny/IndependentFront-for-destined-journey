<script setup lang="ts">
import { useNsfwText } from '../../composables/useNsfwText';
import { ref, shallowRef, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import { row } from '@engine/turn/actions/shared';
import { floorCharacters } from '@ui/lib/floor-characters';
import { useFloorUI } from '@ui/lib/floor-ui';
import { removeFloorEntry, rewriteFloorEntry } from '@ui/lib/floor-loadout';
import { turnScene } from '@ui/lib/turn-overview';
import { useGameStore } from '../../stores/game-store';
import { useAssetStore } from '../../stores/asset-store';
import { useUIStore } from '../../stores/ui-store';
import { characterAssetRows } from '@engine/character/character-definitions';
import { useTweenedNumber } from '../../composables/useTweenedNumber';
import AssetMedia from '../shared/AssetMedia.vue';
import { ASSET_TYPE_AVATAR_CHAIN } from '@engine/assets/asset-resolve';
import { getAffectionLabel } from '@engine/character/affection-system';
import { formatCharacterAge } from '@engine/character/character-age';
import ResourceBar from '../shared/ResourceBar.vue';
import BuffChip from '../shared/BuffChip.vue';
// 装备/技能/背包详情与玩家背包面板（ItemsPanel）**共用**同一份渲染（数据结构等价，避免显示分叉）
import ItemDetailBody from './ItemDetailBody.vue';
import type { PanelEntry } from '../../lib/item-view';
import { statusChipDuration, statusDurationLabel } from '../../lib/status-view';
// 登神三档的渲染与 CharacterViewerModal 共用同一条判定入口（别各写一套 —— 一处跟了新形状、
// 另一处没跟，症状就是本面板把要素对象 `JSON.stringify` 成一坨原始数据）
import { buildAscensionTracks, hasAnyAscension } from './character-viewer';
import CharacterViewerModal from './CharacterViewerModal.vue';

const nsfw = useNsfwText();

const game = useGameStore();
const assetStore = useAssetStore();
const ui = useUIStore();
const floor = useFloorUI();

function avatarAssetId(npc: {
  definition?: Parameters<typeof characterAssetRows>[0];
}): string | undefined {
  if (!npc.definition) return undefined;
  const rows = characterAssetRows(npc.definition, assetStore.assets ?? []);
  return ASSET_TYPE_AVATAR_CHAIN.flatMap((type) => rows.filter((r) => r.type === type))[0]?.id;
}

// ═══ NPC 列表 ═══
/**
 * 选中项按**名字**记（审计 CHR-07）：此前记下标，NPC 数量一变（新角色登场、删除）就跳回第一个。
 * 名字自 M4 起唯一；记着的名字不在列表里了（被删 / 改名）才退回第一个。
 */
const selectedName = ref<string | null>(null);
const detailTab = ref<'equipment' | 'skills' | 'overview' | 'ascension' | 'status' | 'bag'>(
  'overview',
);
const selStatusInspected = ref<string | null>(null);

const npcs = computed(() =>
  floor
    ? (floor.active && floorCharacters(floor.active, floor.creation).characters.slice(1)) || []
    : game.npcs || [],
);
/** 命运点变化时数字滚到新值、按涨跌短暂着色（动效 v1；只改显示，见 useTweenedNumber） */
const { display: fpShown, trend: fpTrend } = useTweenedNumber(() => {
  if (!floor) return game.fp;
  const fp = floor.stat.命运点数;
  return typeof fp === 'number' ? fp : undefined;
});
const scene = computed(() => floor?.active && turnScene(floor.active.data, nsfw));

const selected = computed(
  () => npcs.value.find((n) => n.name === selectedName.value) ?? npcs.value[0] ?? null,
);
// 年龄不落库：按年龄锚点与当前游戏时间现算，时间推进后自动变化
const selectedAge = computed(() =>
  selected.value
    ? formatCharacterAge(selected.value, floor ? scene.value?.time : game.gameTime, !!floor)
    : '',
);

// 登神长阶：与 CharacterViewerModal 共用 buildAscensionTracks（唯一判定处）
const selectedAscensionTracks = computed(() =>
  selected.value ? buildAscensionTracks(selected.value) : [],
);
const ascensionUnlocked = computed(() => hasAnyAscension(selectedAscensionTracks.value));

/** 选中一位 NPC（点击 / Enter / 空格 / 方向键共用）；换人时详情回到概览 */
function selectNpc(name: string): void {
  if (selected.value?.name !== name) detailTab.value = 'overview';
  selectedName.value = name;
}

const npcListRef = ref<HTMLElement | null>(null);

/**
 * 列表的键盘导航（listbox 的 roving tabindex：只有选中那一行在 Tab 序里）：
 * ↑/↓ 换到上一位/下一位，Home/End 到首尾，并把焦点跟过去。
 */
function onNpcListKeydown(event: KeyboardEvent): void {
  const list = npcs.value;
  if (list.length === 0) return;
  const current = Math.max(
    0,
    list.findIndex((n) => n.name === selected.value?.name),
  );
  let next: number;
  if (event.key === 'ArrowDown') next = Math.min(list.length - 1, current + 1);
  else if (event.key === 'ArrowUp') next = Math.max(0, current - 1);
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = list.length - 1;
  else return;
  event.preventDefault();
  selectNpc(list[next].name);
  void nextTick(() => {
    npcListRef.value?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.focus();
  });
}

// ═══ 只读档案（审计 CHR-01）═══
/**
 * 角色查看器（档案 / 编年史 / 相册…）此前只能从场景栏「在场」那一行打开，不在场的 NPC 无路可去。
 * 这里挂一个自己的实例：查看器收的是**名字**、每次从 store 回查（见它的文件头），
 * 关掉回到本列表。AppModal 支持叠层，所以开在角色列表这个弹窗之上没问题。
 */
const viewingName = ref<string | null>(null);
watch(
  () => floor?.target,
  (name) => {
    if (!name || !npcs.value.some((npc) => npc.name === name)) return;
    selectNpc(name);
    viewingName.value = name;
  },
  { immediate: true },
);

// ═══ NPC 标签 ═══
function getTags(npc: any): string[] {
  const tags: string[] = [];
  if (npc.present === true) {
    tags.push('在场');
  }
  if (floor) {
    const data = row(row(floor.stat.关系列表)[npc.name]);
    if (data.命定契约 === true) tags.push('契约');
    for (const tag of npc.customFields.tags) if (!tags.includes(tag)) tags.push(tag);
  } else if (game.saveProfile?.contracts?.some((c) => c.targetId === npc.id)) {
    tags.push('契约');
  }
  return tags;
}

// ═══ 好感度 ═══
// M6 收官修: profile.affections 自 M2/M5 起按角色名 key（rename_character 随迁），UUID 索引恒 0（#15 读点收口）
function getAffection(npcName: string): number {
  if (!floor) return game.saveProfile?.affections?.[npcName] ?? 0;
  const value = row(row(floor.stat.关系列表)[npcName]).好感度;
  return typeof value === 'number' ? value : 0;
}
function getAffectionLabelText(npcName: string): string {
  const v = getAffection(npcName);
  if (v === 0) return '';
  return getAffectionLabel(v);
}
function affectionPercent(npcName: string): number {
  const v = getAffection(npcName);
  return ((v + 100) / 200) * 100; // -100→0%, 0→50%, 100→100%
}

// ═══ 详情 Tab 数据 ═══
// M6 完整重构: 装备 = inventory 中 equippedSlot 非空的物品（规范 §3），最小适配 filter 惯用式
const selEquipment = computed(() =>
  ((selected.value as any)?.inventory || []).filter((i: any) => i.equippedSlot),
);
const selBag = computed(() =>
  ((selected.value as any)?.inventory || []).filter((i: any) => !i.equippedSlot),
);
const selSkills = computed(() => (selected.value as any)?.skills || []);

// ItemDetailBody 的判别联合入参（玩家侧同款形状）
const equipmentEntries = computed<PanelEntry[]>(() =>
  (selEquipment.value as any[]).map((row) => ({ kind: 'item' as const, row })),
);
const bagEntries = computed<PanelEntry[]>(() =>
  (selBag.value as any[]).map((row) => ({ kind: 'item' as const, row })),
);
const skillEntries = computed<PanelEntry[]>(() =>
  (selSkills.value as any[]).map((row) => ({ kind: 'skill' as const, row })),
);

// ═══ 删除角色（清理龙套 NPC）═══
const removing = ref(false);

async function deleteSelectedNpc() {
  const npc = selected.value;
  if (!npc || removing.value || floor?.blocked) return;
  const name = npc.name;
  const ok = window.confirm(
    floor
      ? `从当前分支删除角色「${name}」？已有剧情会保留，可回退到上一楼。`
      : `删除角色「${name}」？\n该角色将从存档中移除（不会清除涉及它的记忆/剧情记录）。删除后不可恢复。`,
  );
  if (!ok) return;
  removing.value = true;
  try {
    if (floor) await removeFloorEntry(floor, '关系列表', name);
    else {
      const result = await game.removeCharacter(name);
      if (!result.ok) throw new Error(result.error || '删除失败');
    }
    ui.toast(`已删除角色「${name}」`, 'info');
  } catch (error) {
    ui.toast(error instanceof Error ? error.message : '删除失败', 'error');
  } finally {
    removing.value = false;
  }
}

// ═══ 重铸（单条目，2026-08-24）═══

/** 正在展开重铸输入区的条目（kind + 名字）；null = 未展开 */
const rewriteOf = ref<{ kind: 'equipment' | 'skills' | 'bag'; name: string } | null>(null);
const rewriteDesc = ref('');
const pendingRewrite = shallowRef<AbortController>();
const rewriting = computed(() => !!pendingRewrite.value);
function cancelRewrite() {
  pendingRewrite.value?.abort();
  pendingRewrite.value = undefined;
}
onBeforeUnmount(cancelRewrite);

watch([detailTab, () => selected.value?.name], cancelRewrite);
watch([detailTab, () => selected.value?.name, () => floor?.floorId], () => {
  selStatusInspected.value = null;
  rewriteOf.value = null;
  rewriteDesc.value = '';
});

function toggleRewrite(kind: 'equipment' | 'skills' | 'bag', name: string) {
  cancelRewrite();
  if (rewriteOf.value?.kind === kind && rewriteOf.value.name === name) {
    rewriteOf.value = null;
    rewriteDesc.value = '';
  } else {
    rewriteOf.value = { kind, name };
    rewriteDesc.value = '';
  }
}

function isRewriting(kind: 'equipment' | 'skills' | 'bag', name: string): boolean {
  return rewriteOf.value?.kind === kind && rewriteOf.value.name === name;
}

async function doNpcRewrite(kind: 'equipment' | 'skills' | 'bag', name: string) {
  if (!floor || !selected.value?.name || rewriting.value || removing.value || floor.blocked) return;
  const task = new AbortController();
  pendingRewrite.value = task;
  const group = kind === 'skills' ? '技能' : kind === 'equipment' ? '装备' : '背包';
  try {
    await rewriteFloorEntry(
      floor,
      selected.value.name,
      group,
      name,
      rewriteDesc.value,
      task.signal,
    );
    if (task.signal.aborted) return;
    rewriteOf.value = null;
    rewriteDesc.value = '';
    ui.toast(`已重铸「${name}」`, 'success');
  } catch (error) {
    if (!task.signal.aborted)
      ui.toast(error instanceof Error ? error.message : '重铸失败', 'error');
  } finally {
    if (pendingRewrite.value === task) pendingRewrite.value = undefined;
  }
}
</script>

<template>
  <div v-if="npcs.length > 0" class="char-panel">
    <!-- FP 点数 -->
    <div class="fp-bar">
      <span class="fp-label">命运点数</span>
      <span class="fp-value" :class="fpTrend && `is-${fpTrend}`">
        <i class="fa-solid fa-gem" /> {{ fpShown }}
      </span>
    </div>

    <!-- Master-Detail -->
    <div class="master-detail">
      <!-- 左: NPC 列表 -->
      <!-- 键盘可达（审计 CHR-02）：listbox + 选中行在 Tab 序里，↑/↓/Home/End 换人，Enter/空格选中 -->
      <div
        ref="npcListRef"
        class="npc-list"
        role="listbox"
        aria-label="角色列表"
        @keydown="onNpcListKeydown"
      >
        <div
          v-for="npc in npcs"
          :key="npc.id"
          class="npc-card"
          :class="{ selected: npc.name === selected?.name }"
          role="option"
          :aria-selected="npc.name === selected?.name"
          :tabindex="npc.name === selected?.name ? 0 : -1"
          @click="selectNpc(npc.name)"
          @keydown.enter.prevent="selectNpc(npc.name)"
          @keydown.space.prevent="selectNpc(npc.name)"
        >
          <!-- 2.5rem 圆 = 脸位，走脸位链 头像 → 立绘 → 立绘bg（只有立绘的角色也不留洞） -->
          <div class="npc-avatar">
            <AssetMedia
              :name="npc.name"
              :asset-id="avatarAssetId(npc)"
              :type="ASSET_TYPE_AVATAR_CHAIN"
              >{{ nsfw(npc.name)[0] }}</AssetMedia
            >
          </div>
          <div class="npc-info">
            <div class="npc-name">{{ nsfw(npc.name) }}</div>
            <div class="npc-meta">
              {{ nsfw(npc.race) }} · {{ nsfw(npc.tierName) }} · Lv.{{ npc.level }}
            </div>
            <div v-if="npc.location" class="npc-loc">
              <i class="fa-solid fa-location-dot" /> {{ nsfw(npc.location.split('-').pop() ?? '') }}
            </div>
            <div v-if="getTags(npc).length" class="npc-tags">
              <span v-for="t in getTags(npc)" :key="t" class="tag">{{ nsfw(t) }}</span>
            </div>
          </div>
          <div v-if="getAffection(npc.name) !== 0" class="npc-affection">
            <div class="aff-bar">
              <div
                class="aff-fill"
                :style="{ transform: `scaleX(${affectionPercent(npc.name) / 100})` }"
              />
            </div>
            <div
              class="aff-text"
              :class="{
                positive: getAffection(npc.name) > 0,
                negative: getAffection(npc.name) < 0,
              }"
            >
              {{ getAffectionLabelText(npc.name) }} {{ getAffection(npc.name) }}
            </div>
          </div>
        </div>
      </div>

      <!-- 右: 详情 -->
      <div v-if="selected" class="detail">
        <div class="d-header">
          <!-- 3.5rem 圆 = 脸位，同上 -->
          <div class="d-avatar">
            <AssetMedia
              :name="selected.name"
              :asset-id="avatarAssetId(selected)"
              :type="ASSET_TYPE_AVATAR_CHAIN"
              >{{ nsfw(selected.name)[0] }}</AssetMedia
            >
          </div>
          <div>
            <div class="d-name">{{ nsfw(selected.name) }}</div>
            <div class="d-meta">
              {{ nsfw(selected.race) }} ·
              {{
                nsfw(selected.occupation?.join(' / ') || selected.identity?.join(' / ') || '未知')
              }}
            </div>
            <div class="d-tier">{{ nsfw(selected.tierName) }} · Lv.{{ selected.level }}</div>
          </div>
          <button
            type="button"
            class="d-view-btn"
            title="打开完整档案：编年史、相册与全部资料"
            @click="viewingName = selected.name"
          >
            <i class="fa-solid fa-book-open" aria-hidden="true" />
            查看档案 / 编年史
          </button>
          <button
            class="d-remove-btn"
            :disabled="removing || rewriting || floor?.blocked"
            title="删除该角色（清理龙套）"
            @click="deleteSelectedNpc"
          >
            删除
          </button>
        </div>

        <!-- 标签 + 好感度 -->
        <div class="d-tags-row">
          <span v-for="t in getTags(selected)" :key="t" class="dtag">{{ nsfw(t) }}</span>
          <span
            v-if="getAffection(selected.name) !== 0"
            class="d-aff-label"
            :class="{
              positive: getAffection(selected.name) > 0,
              negative: getAffection(selected.name) < 0,
            }"
          >
            {{ getAffectionLabelText(selected.name) }} {{ getAffection(selected.name) }}
          </span>
        </div>

        <!-- 详情 Tab -->
        <div class="tab-row">
          <button :class="{ active: detailTab === 'overview' }" @click="detailTab = 'overview'">
            概览
          </button>
          <button :class="{ active: detailTab === 'status' }" @click="detailTab = 'status'">
            状态 {{ (selected as any)?.statusEffects?.length || 0 }}
          </button>
          <button :class="{ active: detailTab === 'equipment' }" @click="detailTab = 'equipment'">
            装备 {{ selEquipment.length }}
          </button>
          <button :class="{ active: detailTab === 'skills' }" @click="detailTab = 'skills'">
            技能 {{ selSkills.length }}
          </button>
          <button :class="{ active: detailTab === 'ascension' }" @click="detailTab = 'ascension'">
            登神
          </button>
          <button :class="{ active: detailTab === 'bag' }" @click="detailTab = 'bag'">
            背包 {{ selBag.length }}
          </button>
        </div>

        <!-- Tab 内容 -->
        <div class="tab-content">
          <!-- 属性 -->
          <template v-if="detailTab === 'overview'">
            <!-- 好感度卡片 -->
            <div v-if="getAffection(selected.name) !== 0" class="ov-card">
              <div class="ov-card-title">好感度</div>
              <div class="aff-bar-row">
                <div class="aff-track">
                  <div
                    class="aff-track-fill"
                    :style="{ transform: `scaleX(${affectionPercent(selected.name) / 100})` }"
                  />
                </div>
                <span
                  class="aff-num"
                  :class="{
                    positive: getAffection(selected.name) > 0,
                    negative: getAffection(selected.name) < 0,
                  }"
                  >{{ getAffection(selected.name) }}</span
                >
                <span
                  class="aff-label-text"
                  :class="{
                    positive: getAffection(selected.name) > 0,
                    negative: getAffection(selected.name) < 0,
                  }"
                  >{{ getAffectionLabelText(selected.name) }}</span
                >
              </div>
            </div>

            <!-- 心里话卡片 — 唯一真源 CharacterState.thoughts 正式字段（M6 T1） -->
            <div v-if="nsfw(selected.thoughts)" class="ov-card">
              <div class="ov-card-title">心里话</div>
              <p class="ov-thoughts">{{ nsfw(selected.thoughts) }}</p>
            </div>

            <!-- 基础信息卡片 -->
            <div class="ov-card">
              <div class="ov-card-title">基础信息</div>
              <div class="ov-info-grid">
                <div class="ov-kv">
                  <span>种族</span><span>{{ nsfw(selected.race) }}</span>
                </div>
                <div class="ov-kv">
                  <span>身份</span
                  ><span>{{ nsfw(selected.identity?.join(' / ') || '') || '—' }}</span>
                </div>
                <div class="ov-kv">
                  <span>职业</span
                  ><span>{{ nsfw(selected.occupation?.join(' / ') || '') || '—' }}</span>
                </div>
                <div class="ov-kv">
                  <span>所在地</span
                  ><span class="ov-long">{{ nsfw(selected.location || '未知') }}</span>
                </div>
                <div v-if="selected.gender" class="ov-kv">
                  <span>性别</span><span>{{ nsfw(selected.gender) }}</span>
                </div>
                <div v-if="selectedAge" class="ov-kv">
                  <span>年龄</span><span>{{ selectedAge }}</span>
                </div>
              </div>
            </div>

            <!-- 属性卡片 -->
            <div class="ov-card">
              <div class="ov-card-title">属性</div>
              <div class="ov-attr-grid">
                <div class="ov-attr">
                  <span>力量</span><span>{{ selected.attributes.str }}</span>
                </div>
                <div class="ov-attr">
                  <span>敏捷</span><span>{{ selected.attributes.dex }}</span>
                </div>
                <div class="ov-attr">
                  <span>体质</span><span>{{ selected.attributes.con }}</span>
                </div>
                <div class="ov-attr">
                  <span>智力</span><span>{{ selected.attributes.int }}</span>
                </div>
                <div class="ov-attr">
                  <span>精神</span><span>{{ selected.attributes.spi }}</span>
                </div>
                <div v-if="selected.freeAttrPoints" class="ov-attr">
                  <span>自由点</span><span>{{ selected.freeAttrPoints }}</span>
                </div>
              </div>

              <div class="ov-resources">
                <ResourceBar
                  label="HP"
                  :current="selected.hp"
                  :max="selected.maxHp"
                  color="color-mix(in srgb, var(--theme-hp) 65%, #000)"
                  :height="22"
                  :show-values="true"
                />
                <ResourceBar
                  label="MP"
                  :current="selected.mp"
                  :max="selected.maxMp"
                  color="color-mix(in srgb, var(--theme-mp) 65%, #000)"
                  :height="22"
                  :show-values="true"
                />
                <ResourceBar
                  label="SP"
                  :current="selected.sp"
                  :max="selected.maxSp"
                  color="color-mix(in srgb, var(--theme-sp) 65%, #000)"
                  :height="22"
                  :show-values="true"
                />
              </div>
            </div>

            <!-- 详情列表: 外观/着装 → 性格/背景（M6 T1: 读正式字段，trait→personality） -->
            <div class="ov-detail-list">
              <template v-if="selected.appearance || selected.outfit">
                <div v-if="selected.appearance" class="ov-dl-item">
                  <span class="ov-dl-label">外貌</span>
                  <span class="ov-dl-text">{{ nsfw(selected.appearance) }}</span>
                </div>
                <div v-if="selected.outfit" class="ov-dl-item">
                  <span class="ov-dl-label">着装</span>
                  <span class="ov-dl-text">{{ nsfw(selected.outfit) }}</span>
                </div>
                <div class="ov-dl-divider" />
              </template>
              <div v-if="selected.personality" class="ov-dl-item">
                <span class="ov-dl-label">特征</span>
                <span class="ov-dl-text">{{ nsfw(selected.personality) }}</span>
              </div>
              <div v-if="selected.background" class="ov-dl-item">
                <span class="ov-dl-label">背景</span>
                <span class="ov-dl-text">{{ nsfw(selected.background) }}</span>
              </div>
            </div>
          </template>

          <!-- 状态 -->
          <template v-if="detailTab === 'status'">
            <div v-if="!(selected as any)?.statusEffects?.length" class="empty-tab">
              该角色暂无状态效果
            </div>
            <div v-else class="status-list">
              <!-- 真按钮（审计 CHR-02）：Tab 可达、Enter/空格展开说明 -->
              <button
                v-for="fx in (selected as any).statusEffects"
                :key="fx.name"
                type="button"
                class="status-row"
                :class="{ inspected: selStatusInspected === fx.name }"
                :aria-expanded="selStatusInspected === fx.name"
                @click="selStatusInspected = selStatusInspected === fx.name ? null : fx.name"
              >
                <BuffChip
                  :name="fx.name"
                  :type="
                    fx.category === '增益' ? 'buff' : fx.category === '减益' ? 'debuff' : 'special'
                  "
                  :stacks="fx.stacks"
                />
                <span v-if="statusChipDuration(fx) !== null" class="st-time">{{
                  statusChipDuration(fx)
                }}</span>
              </button>
            </div>
            <div
              v-if="
                selStatusInspected &&
                (selected as any)?.statusEffects?.find((f: any) => f.name === selStatusInspected)
              "
              class="st-detail"
            >
              <template
                v-for="fx in [
                  (selected as any).statusEffects.find((f: any) => f.name === selStatusInspected),
                ]"
                :key="fx.name"
              >
                <div class="st-d-name">{{ nsfw(fx.name) }}</div>
                <div class="st-d-desc">{{ nsfw(fx.description) }}</div>
                <div class="st-d-meta">
                  <span
                    >层数: {{ fx.stacks }}<span v-if="fx.maxStacks">/{{ fx.maxStacks }}</span></span
                  >
                  <span>剩余: {{ statusDurationLabel(fx) }}</span>
                  <span>来源: {{ nsfw(fx.source) }}</span>
                </div>
              </template>
            </div>
          </template>

          <!-- 装备（详情正文与玩家背包面板共用 ItemDetailBody） -->
          <template v-if="detailTab === 'equipment'">
            <div v-if="selEquipment.length === 0" class="empty-tab">暂无装备</div>
            <div v-for="eq in equipmentEntries" :key="eq.row.name" class="equip-card">
              <ItemDetailBody :entry="eq" category="equipment" />
              <button
                v-if="floor"
                class="rewrite-btn"
                :disabled="floor.blocked || removing"
                @click="toggleRewrite('equipment', eq.row.name)"
              >
                {{
                  isRewriting('equipment', eq.row.name)
                    ? rewriting
                      ? '取消重铸'
                      : '收起重铸'
                    : '重铸'
                }}
              </button>
              <div v-if="isRewriting('equipment', eq.row.name)" class="rewrite-body">
                <textarea
                  v-model="rewriteDesc"
                  rows="3"
                  class="rewrite-desc"
                  placeholder="可选：哪里不对…"
                />
                <button
                  class="rewrite-confirm"
                  :disabled="rewriting || removing || floor?.blocked"
                  @click="doNpcRewrite('equipment', eq.row.name)"
                >
                  {{ rewriting ? '重铸中…' : '确认重铸' }}
                </button>
              </div>
            </div>
          </template>

          <!-- 技能（同上，共用 ItemDetailBody —— 品质/效果归一化与主角一致） -->
          <template v-if="detailTab === 'skills'">
            <div v-if="selSkills.length === 0" class="empty-tab">暂无技能</div>
            <div v-for="sk in skillEntries" :key="sk.row.name" class="skill-card">
              <ItemDetailBody :entry="sk" category="skills" />
              <button
                v-if="floor"
                class="rewrite-btn"
                :disabled="floor.blocked || removing"
                @click="toggleRewrite('skills', sk.row.name)"
              >
                {{
                  isRewriting('skills', sk.row.name)
                    ? rewriting
                      ? '取消重铸'
                      : '收起重铸'
                    : '重铸'
                }}
              </button>
              <div v-if="isRewriting('skills', sk.row.name)" class="rewrite-body">
                <textarea
                  v-model="rewriteDesc"
                  rows="3"
                  class="rewrite-desc"
                  placeholder="可选：哪里不对…"
                />
                <button
                  class="rewrite-confirm"
                  :disabled="rewriting || removing || floor?.blocked"
                  @click="doNpcRewrite('skills', sk.row.name)"
                >
                  {{ rewriting ? '重铸中…' : '确认重铸' }}
                </button>
              </div>
            </div>
          </template>

          <!-- 背包 -->
          <template v-if="detailTab === 'bag'">
            <div v-if="selBag.length === 0" class="empty-tab">行囊空空</div>
            <div v-for="item in bagEntries" :key="item.row.name" class="equip-card">
              <ItemDetailBody :entry="item" category="inventory" />
              <button
                v-if="floor"
                class="rewrite-btn"
                :disabled="floor.blocked || removing"
                @click="toggleRewrite('bag', item.row.name)"
              >
                {{
                  isRewriting('bag', item.row.name) ? (rewriting ? '取消重铸' : '收起重铸') : '重铸'
                }}
              </button>
              <div v-if="isRewriting('bag', item.row.name)" class="rewrite-body">
                <textarea
                  v-model="rewriteDesc"
                  rows="3"
                  class="rewrite-desc"
                  placeholder="可选：哪里不对…"
                />
                <button
                  class="rewrite-confirm"
                  :disabled="rewriting || removing || floor?.blocked"
                  @click="doNpcRewrite('bag', item.row.name)"
                >
                  {{ rewriting ? '重铸中…' : '确认重铸' }}
                </button>
              </div>
            </div>
          </template>

          <!-- 登神（渲染逻辑与 CharacterViewerModal 共用 buildAscensionTracks） -->
          <template v-if="detailTab === 'ascension'">
            <div v-if="!selected.ascension?.enabled" class="empty-tab">该角色未开启登神长阶</div>
            <template v-else>
              <div v-for="track in selectedAscensionTracks" :key="track.key" class="asc-section">
                <div class="d-label">
                  {{ track.label }} {{ track.entries.length }}/{{ track.cap }}
                </div>
                <div v-if="!track.entries.length" class="asc-empty">{{ track.unlockLevel }} 起</div>
                <div v-for="entry in track.entries" :key="entry.name" class="asc-item">
                  <div class="asc-item-name">{{ nsfw(entry.name) }}</div>
                  <p v-if="entry.description" class="asc-item-desc">
                    {{ nsfw(entry.description) }}
                  </p>
                  <ul v-if="entry.effects.length" class="asc-item-effects">
                    <li v-for="(fx, i) in entry.effects" :key="i">{{ nsfw(fx) }}</li>
                  </ul>
                  <div v-if="entry.cost" class="asc-item-cost">消耗 · {{ nsfw(entry.cost) }}</div>
                </div>
              </div>
              <div
                v-if="selected.ascension.deityPosition || selected.ascension.divineKingdom?.name"
                class="asc-section"
              >
                <div v-if="selected.ascension.deityPosition">
                  <span class="d-label">神位</span> {{ nsfw(selected.ascension.deityPosition) }}
                </div>
                <div v-if="selected.ascension.divineKingdom?.name">
                  <span class="d-label">神国</span>
                  {{ nsfw(selected.ascension.divineKingdom.name) }}
                </div>
              </div>
              <div v-if="!ascensionUnlocked" class="empty-tab">尚未踏上长阶</div>
            </template>
          </template>

          <!-- 背景 -->
        </div>
      </div>
      <div v-else class="detail-empty">选择一个角色查看详情</div>
    </div>
  </div>
  <div v-else class="empty">暂无角色数据</div>

  <!-- 只读档案（CHR-01）：叠在本弹窗之上，关掉回到列表；自己 Teleport 到 body（见 AppModal） -->
  <CharacterViewerModal :name="viewingName" @close="viewingName = null" />
</template>

<style scoped>
/* ═══ 根 — 书页面板 ═══ */
.char-panel {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 37.5rem;
  --paper-stack:
    0 1px 0 0 color-mix(in srgb, var(--theme-card-border) 40%, transparent),
    0 4px 12px rgba(0, 0, 0, 0.08);
}

/* ═══ FP 卷首 ═══ */
.fp-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  background: color-mix(in srgb, var(--theme-card-bg) 92%, var(--theme-surface-muted) 8%);
  border-radius: var(--theme-radius-md, 6px);
  box-shadow: var(--paper-stack);
  border-bottom: 2px solid #c084fc;
}
.fp-label {
  font-size: 0.75rem;
  color: var(--theme-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.fp-value {
  font-size: 1.125rem;
  color: #c084fc;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--theme-font-title, 'Cinzel', serif);
  font-variant-numeric: tabular-nums;
  transition: color var(--motion-duration-base) var(--motion-ease-standard);
}
.fp-value i {
  font-size: 0.875rem;
}
/* 数值滚动期间的涨跌着色（约半秒，滚完即回原色） */
.fp-value.is-up {
  color: var(--theme-success);
}
.fp-value.is-down {
  color: var(--theme-error);
}

/* ═══ Master-Detail ═══ */
.master-detail {
  display: flex;
  gap: 16px;
  min-height: 31.25rem;
}

/* ═══ 左: NPC 卡片列表 ═══ */
.npc-list {
  width: 18rem;
  flex-shrink: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 42.5rem;
  padding: 10px;
  background: var(--theme-card-bg);
  border-radius: var(--theme-radius-md, 6px);
  box-shadow: var(--paper-stack);
}

/* NPC 卡片 — 书页纸牌 */
.npc-card {
  display: flex;
  gap: 10px;
  padding: 10px;
  border-radius: var(--theme-radius-sm, 4px);
  cursor: pointer;
  border: 1px solid var(--theme-card-border);
  background: var(--theme-card-bg);
  align-items: flex-start;
  transition:
    background 0.12s,
    border-color 0.15s,
    box-shadow 0.15s;
}
.npc-card:hover {
  background: var(--theme-surface-muted);
  border-color: color-mix(in srgb, var(--theme-primary) 30%, var(--theme-card-border));
}
.npc-card:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}
.npc-card.selected {
  border-color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
  box-shadow:
    0 0 0 1px var(--theme-primary),
    0 0 12px color-mix(in srgb, var(--theme-primary) 25%, transparent);
}
.npc-avatar {
  width: 2.5rem;
  height: 2.5rem;
  border-radius: 50%;
  background: var(--theme-primary-bg);
  color: var(--theme-primary-text);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 1rem;
  flex-shrink: 0;
  font-family: var(--theme-font-title, 'Cinzel', serif);
  /* 裁掉铺满的素材，圆形才成立（无素材时不改变任何观感） */
  overflow: hidden;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme-primary) 30%, transparent);
}
.npc-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.npc-name {
  font-weight: 700;
  font-size: 0.875rem;
  color: var(--theme-text-primary);
  font-family: var(--theme-font-title, 'Cinzel', serif);
}
.npc-meta {
  font-size: 0.625rem;
  color: var(--theme-text-secondary);
}
.npc-loc {
  font-size: 0.625rem;
  color: var(--theme-text-muted);
  display: flex;
  align-items: center;
  gap: 3px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.npc-tags {
  display: flex;
  gap: 4px;
  margin-top: 2px;
}
.tag {
  font-size: 0.5625rem;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--theme-surface-muted);
  color: var(--theme-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.npc-affection {
  margin-top: 4px;
  width: 5rem;
  flex-shrink: 0;
}
.aff-bar {
  height: 4px;
  background: var(--theme-surface-muted);
  border-radius: 2px;
  overflow: hidden;
  margin-bottom: 2px;
}
.aff-fill {
  width: 100%;
  height: 100%;
  background: var(--theme-quality-epic);
  border-radius: 2px;
  transform-origin: left;
  transition: transform 0.3s ease-out;
}
.aff-text {
  font-size: 0.5625rem;
  text-align: right;
  white-space: nowrap;
}
.aff-text.positive {
  color: var(--theme-quality-epic);
}
.aff-text.negative {
  color: var(--theme-error);
}

/* ═══ 右: 角色详情 — 书卷内页 ═══ */
.detail {
  min-width: 0;
  overflow-wrap: anywhere;
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 42.5rem;
  padding: 16px;
  background: var(--theme-card-bg);
  border-radius: var(--theme-radius-md, 6px);
  box-shadow: var(--paper-stack);
}
.d-header {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  align-items: center;
  padding-bottom: 10px;
  border-bottom: 2px solid var(--theme-card-border);
}
.d-view-btn {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  font-size: 0.75rem;
  font-family: inherit;
  color: var(--theme-text-primary);
  background: color-mix(in srgb, var(--theme-primary) 10%, var(--theme-card-bg));
  border: 1px solid color-mix(in srgb, var(--theme-primary) 40%, var(--theme-card-border));
  border-radius: var(--theme-radius-sm, 4px);
  cursor: pointer;
  transition: background var(--theme-transition-fast);
  flex-shrink: 0;
}
.d-view-btn:hover {
  background: color-mix(in srgb, var(--theme-primary) 18%, var(--theme-card-bg));
}
.d-view-btn:focus-visible,
.d-remove-btn:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 1px;
}
.d-remove-btn {
  padding: 5px 12px;
  font-size: 0.75rem;
  font-family: inherit;
  color: var(--theme-danger, #e5484d);
  background: color-mix(in srgb, var(--theme-danger, #e5484d) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--theme-danger, #e5484d) 40%, transparent);
  border-radius: var(--theme-radius-sm, 4px);
  cursor: pointer;
  transition: all var(--theme-transition-fast);
  flex-shrink: 0;
}
.d-remove-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--theme-danger, #e5484d) 18%, transparent);
}
.d-remove-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.d-avatar {
  width: 3.5rem;
  height: 3.5rem;
  border-radius: 50%;
  background: var(--theme-primary-bg);
  color: var(--theme-primary-text);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 1.5rem;
  flex-shrink: 0;
  font-family: var(--theme-font-title, 'Cinzel', serif);
  /* 同 .npc-avatar：圆形裁切铺满的素材 */
  overflow: hidden;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary) 35%, transparent);
}
.d-name {
  font-size: 1.125rem;
  font-weight: 700;
  color: var(--theme-text-primary);
  font-family: var(--theme-font-title, 'Cinzel', serif);
}
.d-meta {
  font-size: 0.75rem;
  color: var(--theme-text-secondary);
}
.d-tier {
  font-size: 0.75rem;
  color: var(--theme-quality-epic, #8b5cf6);
  font-weight: 600;
}
.d-tags-row {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
}
.dtag {
  font-size: 0.625rem;
  padding: 2px 8px;
  border-radius: 3px;
  background: var(--theme-surface-muted);
  color: var(--theme-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.d-aff-label {
  font-size: 0.75rem;
  font-weight: 600;
}
.d-aff-label.positive {
  color: #a78bfa;
}
.d-aff-label.negative {
  color: #ef4444;
}

/* ═══ Tab — 书签导航 ═══ */
.tab-row {
  flex-wrap: wrap;
  display: flex;
  gap: 0;
  border-bottom: 2px solid var(--theme-card-border);
  padding-bottom: 0;
}
.tab-row button {
  padding: 7px 14px;
  border: none;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--theme-text-muted);
  font-size: 0.75rem;
  cursor: pointer;
  font-family: var(--theme-font-title, 'Cinzel', serif);
  letter-spacing: 0.03em;
  transition:
    color 0.2s,
    border-color 0.2s;
  margin-bottom: -2px;
}
.tab-row button:hover {
  color: var(--theme-text-secondary);
}
.tab-row button.active {
  color: var(--theme-text-primary);
  border-bottom-color: var(--theme-primary);
  font-weight: 600;
}
.tab-content {
  flex: 1;
  overflow-y: auto;
  padding-top: 10px;
}

/* ═══ 概览卡片 ═══ */
.ov-card {
  background: var(--theme-surface-muted);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 4px);
  padding: 12px 14px;
}
.ov-card + .ov-card {
  margin-top: 8px;
}
.ov-card-title {
  font-size: 0.625rem;
  color: var(--theme-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  margin-bottom: 10px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
}
.ov-card-title::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(to right, var(--theme-card-border), transparent);
}

/* 好感度 */
.aff-bar-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.aff-track {
  flex: 1;
  height: 6px;
  background: var(--theme-surface-muted);
  border-radius: 3px;
  overflow: hidden;
}
.aff-track-fill {
  width: 100%;
  height: 100%;
  background: var(--theme-quality-epic);
  border-radius: 3px;
  transform-origin: left;
  transition: transform 0.3s ease-out;
}
.aff-num {
  font-size: 1rem;
  font-weight: 700;
}
.aff-num.positive {
  color: var(--theme-quality-epic);
}
.aff-num.negative {
  color: var(--theme-error);
}
.aff-label-text {
  font-size: 0.75rem;
  font-weight: 600;
}
.aff-label-text.positive {
  color: #a78bfa;
}
.aff-label-text.negative {
  color: #ef4444;
}

/* 心里话 */
.ov-thoughts {
  font-size: 0.8125rem;
  color: var(--theme-text-secondary);
  line-height: 1.7;
  font-style: italic;
  margin: 0;
}

/* 基础信息 */
.ov-info-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px 14px;
}
.ov-kv {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 5px 0;
  font-size: 0.8125rem;
  border-bottom: 1px solid color-mix(in srgb, var(--theme-card-border) 35%, transparent);
}
.ov-kv span:first-child {
  color: var(--theme-text-muted);
  font-size: 0.6875rem;
  flex-shrink: 0;
  margin-right: 8px;
}
.ov-kv span:last-child {
  color: var(--theme-text-primary);
  text-align: right;
}
.ov-long {
  font-size: 0.6875rem !important;
  max-width: 11.25rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 属性 */
.ov-attr-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
}
.ov-attr {
  background: var(--theme-card-bg);
  border-radius: var(--theme-radius-sm, 4px);
  padding: 7px 10px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  border: 1px solid var(--theme-card-border);
}
.ov-attr span:first-child {
  font-size: 0.625rem;
  color: var(--theme-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.ov-attr span:last-child {
  font-size: 0.9375rem;
  font-weight: 700;
  color: var(--theme-text-primary);
  font-variant-numeric: tabular-nums;
}
.ov-resources {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
  padding-right: 4px;
}

/* 详情列表 */
.ov-detail-list {
  margin-top: 8px;
}
.ov-dl-item {
  display: flex;
  gap: 12px;
  padding: 8px 0;
  align-items: flex-start;
}
.ov-dl-item + .ov-dl-item {
  border-top: 1px solid color-mix(in srgb, var(--theme-card-border) 40%, transparent);
}
.ov-dl-label {
  font-size: 0.6875rem;
  color: var(--theme-text-muted);
  min-width: 2.5rem;
  flex-shrink: 0;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.ov-dl-text {
  font-size: 0.8125rem;
  color: var(--theme-text-primary);
  line-height: 1.6;
}
.ov-dl-divider {
  border-top: 1px solid var(--theme-card-border);
  margin: 4px 0;
  opacity: 0.5;
}

/* 装备/技能卡片 */
.equip-card,
.skill-card {
  padding: 10px;
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-sm, 4px);
  margin-bottom: 6px;
  border: 1px solid var(--theme-card-border);
}
.d-label {
  font-size: 0.625rem;
  color: var(--theme-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  margin-bottom: 4px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
}
.d-label::after {
  content: '';
  flex: 1;
  height: 1px;
  background: linear-gradient(to right, var(--theme-card-border), transparent);
}
.asc-section {
  margin-bottom: 8px;
}
.asc-item {
  font-size: 0.75rem;
  color: var(--theme-text-primary);
  padding: 4px 0;
}
.asc-item-name {
  font-weight: 600;
  color: var(--theme-primary, #c9a24b);
}
.asc-item-desc {
  margin: 2px 0 0;
  color: var(--theme-text-primary);
  line-height: 1.5;
}
.asc-item-effects {
  margin: 4px 0 0;
  padding-left: 1.1em;
  color: var(--theme-text-muted);
  line-height: 1.5;
}
.asc-item-cost {
  margin-top: 3px;
  color: var(--theme-text-muted);
  font-size: 0.7rem;
}
.asc-empty {
  font-size: 0.7rem;
  color: var(--theme-text-muted);
  padding: 2px 0;
}

/* ═══ 重铸（单条目，2026-08-24）═══ */
.rewrite-btn {
  margin-top: 8px;
  padding: 5px 12px;
  font-size: 0.75rem;
  font-family: inherit;
  color: var(--theme-primary, #c9a24b);
  background: color-mix(in srgb, var(--theme-primary, #c9a24b) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--theme-primary, #c9a24b) 40%, transparent);
  border-radius: var(--theme-radius-sm, 4px);
  cursor: pointer;
  transition: all var(--theme-transition-fast);
}
.rewrite-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--theme-primary, #c9a24b) 18%, transparent);
}
.rewrite-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.rewrite-body {
  margin-top: 8px;
  padding: 10px 12px;
  background: var(--theme-surface-muted);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 4px);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rewrite-desc {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  font-family: inherit;
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--theme-text-primary);
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm, 4px);
  resize: vertical;
}
.rewrite-desc:focus {
  outline: none;
  border-color: var(--theme-primary, #c9a24b);
}
.rewrite-confirm {
  align-self: flex-end;
  padding: 5px 14px;
  font-size: 0.75rem;
  font-family: inherit;
  color: var(--theme-primary-text, #fff);
  background: var(--theme-primary, #c9a24b);
  border: none;
  border-radius: var(--theme-radius-sm, 4px);
  cursor: pointer;
  transition: opacity var(--theme-transition-fast);
}
.rewrite-confirm:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* 空态 */
.empty-tab {
  padding: 32px 0;
  text-align: center;
  color: var(--theme-text-muted);
  font-size: 0.8125rem;
  font-style: italic;
}
.empty-tab::before {
  content: '—';
  display: block;
  margin-bottom: 8px;
  font-size: 1.25rem;
  opacity: 0.3;
}

/* 状态 Tab */
.status-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 9.375rem;
  overflow-y: auto;
}
.status-row {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: var(--theme-radius-sm, 4px);
  border: 1px solid transparent;
  /* 按钮外壳复位：观感与原来的 div 一致 */
  background: transparent;
  color: inherit;
  font: inherit;
  transition: border-color 0.12s;
}
.status-row:hover,
.status-row.inspected {
  border-color: var(--theme-card-border);
}
.status-row:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 1px;
}
.st-time {
  font-size: 0.625rem;
  color: var(--theme-text-muted);
}
.st-detail {
  margin-top: 8px;
  padding: 10px 12px;
  background: color-mix(in srgb, var(--theme-primary) 6%, var(--theme-surface-muted));
  border-radius: var(--theme-radius-md, 6px);
  border: 1px solid color-mix(in srgb, var(--theme-primary) 25%, var(--theme-card-border));
}
.st-d-name {
  font-size: 0.8125rem;
  font-weight: 700;
  color: var(--theme-text-primary);
}
.st-d-desc {
  font-size: 0.75rem;
  color: var(--theme-text-secondary);
  margin-top: 4px;
  line-height: 1.5;
}
.st-d-meta {
  display: flex;
  gap: 14px;
  margin-top: 6px;
  font-size: 0.6875rem;
  color: var(--theme-text-muted);
}

/* 未选择 / 空态 */
.detail-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--theme-text-muted);
  font-size: 0.875rem;
  font-style: italic;
  background: var(--theme-card-bg);
  border-radius: var(--theme-radius-md, 6px);
  box-shadow: var(--paper-stack);
}
.detail-empty::before {
  content: '';
  display: block;
  width: 48px;
  height: 1px;
  background: linear-gradient(to right, transparent, var(--theme-text-muted), transparent);
  opacity: 0.3;
}
.empty {
  padding: 48px 0;
  text-align: center;
  color: var(--theme-text-muted);
  font-size: 0.875rem;
  font-style: italic;
}
@container (max-width: 43rem) {
  .master-detail {
    flex-direction: column;
  }
  .npc-list {
    width: 100%;
    max-height: 14rem;
    box-sizing: border-box;
  }
  .detail {
    flex: none;
    max-height: none;
  }
  .d-view-btn {
    margin-left: 0;
  }
}
</style>
