<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { EQUIP_SLOTS, type EquipSlot } from '@engine/content/field-enums';
import { applyNsfwMode, nsfwEnabled } from '@engine/content/nsfw-filter';
import type { FloorData } from '@engine/turn/floor-store';
import { assertNoDoubleSettlement, blockedReason, type LocalAction } from '@engine/turn/actions';
import { giftInput, type GiftIntent } from '@engine/turn/gift';
import { itemSlot } from '@engine/turn/actions/inventory';
import { key, row, visible } from '@engine/turn/actions/shared';
import { atlas } from '@engine/turn/actions/world';
import { qualityVar } from '@ui/lib/quality-colors';
import AppButton from '../shared/AppButton.vue';

const props = defineProps<{
  floor: FloorData;
  busy: boolean;
  geo: Record<string, unknown>;
  initialTab?: '地图' | '行装' | '战斗';
}>();
const emit = defineEmits<{ action: [action: LocalAction]; gift: [intent: GiftIntent] }>();
const tabs = ['行装', '资产', '地图', '战斗', '角色管理'];
const tab = ref(props.initialTab ?? tabs[0]);
const restriction = computed(() =>
  blockedReason(
    props.floor,
    tab.value === '角色管理'
      ? 'presence'
      : tab.value === '战斗'
        ? 'attack'
        : tab.value === '地图'
          ? 'travel'
          : 'use',
  ),
);
const hero = computed(() => row(props.floor.stat.主角));
const equipped = computed(() => visible(hero.value.装备));
const bag = computed(() => visible(hero.value.背包));
const assets = computed(() => visible(hero.value.资产));
const people = computed(() => visible(props.floor.stat.关系列表));
const nearby = computed(() => people.value.filter(({ item }) => item.在场 === true));
const gift = ref<GiftIntent>();
const discard = ref<{ name: string; available: number; quantity: number }>();
const validStock = (count: unknown): count is number =>
  typeof count === 'number' && Number.isSafeInteger(count) && count > 0;
const canDiscard = computed(() => {
  const next = discard.value;
  return !!next && validStock(next.quantity) && next.quantity <= next.available;
});
function toggleDiscard(name: string, count: unknown) {
  if (props.busy || restriction.value || !validStock(count)) return;
  gift.value = undefined;
  discard.value =
    discard.value?.name === name ? undefined : { name, available: count, quantity: 1 };
}
function confirmDiscard() {
  if (props.busy || restriction.value || !discard.value || !canDiscard.value) return;
  const { name, quantity } = discard.value;
  // 发出动作前先关闭确认，避免界面尚未收到 busy 时连续点击重复扣除。
  discard.value = undefined;
  send({ kind: 'discard', name, quantity });
}
watch([tab, () => props.busy], () => {
  discard.value = undefined;
});
const giftIssue = computed(() => {
  const next = gift.value;
  if (!next || !next.recipient) return '';
  try {
    giftInput(props.floor.stat, next);
  } catch (error) {
    return error instanceof Error ? error.message : '无法核对赠礼，请检查物品和接收人';
  }
  try {
    assertNoDoubleSettlement(props.floor, [
      { path: '/主角/背包/' + key(next.item) },
      { path: '/关系列表/' + key(next.recipient) + '/背包/' + key(next.item) },
    ]);
    return '';
  } catch {
    return '本地操作已结算，请先推进叙事，再赠送这件物品。';
  }
});
function toggleGift(item: string) {
  if (props.busy || restriction.value) return;
  discard.value = undefined;
  gift.value = gift.value?.item === item ? undefined : { item, recipient: '', quantity: 1 };
}
function stageGift() {
  if (props.busy || restriction.value || !gift.value?.recipient || giftIssue.value) return;
  emit('gift', { ...gift.value });
  gift.value = undefined;
}
const skills = computed(() => visible(hero.value.技能).filter(({ item }) => item.类型 === '主动'));
const skill = ref('');
const target = ref('');
const slot = ref<EquipSlot>('武器');
const preview = ref('');
const selectedAsset = ref('');
const parent = ref('');
const map = computed(() => atlas(props.floor.stat, props.geo, preview.value));
const focus = computed(() =>
  map.value.places.find((p) => p.id === (preview.value || map.value.current)),
);
const home = computed(() => !preview.value || preview.value === map.value.current);
const text = (v: unknown) => applyNsfwMode(String(v ?? ''), nsfwEnabled());
function send(action: LocalAction) {
  if (!props.busy && !blockedReason(props.floor, action.kind)) emit('action', action);
}
watch(
  () => props.floor,
  () => {
    discard.value = undefined;
    gift.value = undefined;
    preview.value = '';
    target.value = '';
    skill.value = '';
    selectedAsset.value = '';
    parent.value = '';
  },
);
</script>
<template>
  <div class="turn-actions">
    <div class="choices" aria-label="本地操作">
      <button
        v-for="name in tabs"
        :key="name"
        type="button"
        :aria-pressed="tab === name"
        @click="tab = name"
      >
        {{ name }}
      </button>
    </div>
    <p v-if="restriction" role="status">{{ restriction }}</p>
    <fieldset :disabled="busy || !!restriction">
      <legend>{{ tab }}</legend>
      <template v-if="tab === '行装'">
        <div v-for="{ name, item } in equipped" :key="'wear' + name" class="line">
          <div>
            <small>{{ text(item.位置) }}</small>
            <span class="item-name" :style="{ color: qualityVar(String(item.品质)) }">{{
              text(name)
            }}</span>
          </div>
          <button type="button" @click="send({ kind: 'unequip', name })">卸下</button>
        </div>
        <p v-if="!bag.length && !equipped.length">暂无随身物品。取得装备或消耗品后可在这里操作。</p>
        <label v-if="bag.some(({ item }) => item.类型 === '装备')"
          >通用装备位置
          <select v-model="slot">
            <option v-for="s in EQUIP_SLOTS" :key="s">{{ s }}</option>
          </select>
        </label>
        <div v-for="{ name, item } in bag" :key="'bag' + name" class="line">
          <div>
            <span class="item-name" :style="{ color: qualityVar(String(item.品质)) }">{{
              text(name)
            }}</span>
            × {{ validStock(item.数量) ? item.数量 : '未知' }}
          </div>
          <button
            v-if="itemSlot(item) || item.类型 === '装备'"
            type="button"
            @click="send({ kind: 'equip', name, slot: itemSlot(item) ?? slot })"
          >
            穿戴 · {{ itemSlot(item) ?? slot }}
          </button>
          <button
            v-else-if="item.类型 === '消耗品'"
            type="button"
            @click="send({ kind: 'use', name })"
          >
            使用一件
          </button>
          <small v-else>通过叙事使用</small>
          <button
            v-if="nearby.length"
            type="button"
            :aria-expanded="gift?.item === name"
            :aria-label="(gift?.item === name ? '取消赠礼 · ' : '赠礼 · ') + text(name)"
            @click="toggleGift(name)"
          >
            {{ gift?.item === name ? '取消赠礼' : '赠礼' }}
          </button>
          <button
            v-if="validStock(item.数量) && item.位置 === undefined"
            type="button"
            :aria-expanded="discard?.name === name"
            :aria-label="(discard?.name === name ? '取消丢弃 · ' : '丢弃 · ') + text(name)"
            @click="toggleDiscard(name, item.数量)"
          >
            {{ discard?.name === name ? '取消丢弃' : '丢弃' }}
          </button>
          <Transition name="item">
            <div v-if="discard && discard.name === name" class="item-panel">
              <label>
                丢弃数量
                <input
                  v-model.number="discard.quantity"
                  type="number"
                  min="1"
                  :max="discard.available"
                  step="1"
                />
              </label>
              <small v-if="!canDiscard" role="alert"
                >请输入 1 到 {{ discard.available }} 之间的整数。</small
              >
              <small v-else role="status">
                将从背包丢弃「{{ text(name) }}」× {{ discard.quantity }}，剩余
                {{ discard.available - discard.quantity }} 件。确认后立即生效，可回退到上一楼。
              </small>
              <AppButton
                type="button"
                variant="danger"
                size="sm"
                :disabled="!canDiscard"
                @click="confirmDiscard"
                >确认丢弃</AppButton
              >
            </div>
            <div v-else-if="gift && gift.item === name" class="item-panel">
              <div class="gift-fields">
                <label>
                  接收人
                  <select v-model="gift.recipient">
                    <option value="">选择在场人物</option>
                    <option v-for="person in nearby" :key="person.name" :value="person.name">
                      {{ text(person.name) }}
                    </option>
                  </select>
                </label>
                <label>
                  赠礼数量
                  <input
                    v-model.number="gift.quantity"
                    type="number"
                    min="1"
                    :max="typeof item.数量 === 'number' ? item.数量 : undefined"
                    step="1"
                  />
                </label>
              </div>
              <small v-if="giftIssue" role="alert">{{ text(giftIssue) }}</small>
              <small v-else>写入行动后可继续编辑。发送后，对方收下才会扣除物品。</small>
              <button type="button" :disabled="!gift.recipient || !!giftIssue" @click="stageGift">
                写入行动
              </button>
            </div>
          </Transition>
        </div>
        <small v-if="bag.length && !nearby.length">有在场人物时，可在此选择物品赠礼。</small>
        <small v-if="bag.length || equipped.length"
          >固定上限和单项定量恢复可直接结算。其他效果由叙事处理。</small
        >
      </template>
      <template v-else-if="tab === '资产'">
        <strong>持有 {{ hero.金钱 ?? '未知' }} Z</strong>
        <p v-if="!assets.length">当前没有可管理的资产。</p>
        <div v-for="{ name, item } in assets" :key="name" class="asset">
          <strong>{{ text(name) }}</strong>
          <p>{{ text(item.位置) }} · {{ text(item.结算) }}</p>
          <small v-if="Array.isArray(item.标签)">{{ text(item.标签.join(' · ')) }}</small>
          <p v-for="inside in visible(item.内部资产)" :key="inside.name">
            {{ text(inside.name) }} × {{ inside.item.数量 }}
          </p>
          <div class="choices">
            <button type="button" @click="send({ kind: 'rent', name })">收取一期租金</button>
            <button
              type="button"
              @click="
                selectedAsset = selectedAsset === name ? '' : name;
                parent = '';
              "
            >
              设置上级
            </button>
          </div>
          <label v-if="selectedAsset === name"
            >上级资产
            <select v-model="parent">
              <option value="">独立管理</option>
              <option
                v-for="other in assets.filter((x) => x.name !== name)"
                :key="other.name"
                :value="other.name"
              >
                {{ text(other.name) }}
              </option>
            </select>
            <button type="button" @click="send({ kind: 'link', name, parent: parent || null })">
              确认归属
            </button>
          </label>
        </div>
        <small>仅收取有起算日且已到期的固定租金。预计收益、资产交易与合并需通过叙事处理。</small>
      </template>
      <template v-else-if="tab === '地图'">
        <p>所在位置 · {{ text(row(floor.stat.世界).地点) }}</p>
        <p v-if="!map.places.length">未加载原卡地理资料，无法旅行。</p>
        <template v-else>
          <label
            >浏览路线
            <select v-model="preview">
              <option value="">回到当前位置</option>
              <option v-for="p in map.places" :key="p.id" :value="p.id">{{ text(p.name) }}</option>
            </select>
          </label>
          <p v-if="!focus">当前地点无法唯一定位。可浏览各地路线。</p>
          <template v-else>
            <strong>{{ text(focus.name) }}</strong>
            <small>{{ text(focus.brief) }}</small>
            <p v-if="!home">仅浏览，从当前所在地点才能出发。</p>
            <p v-if="!map.routes.length">原卡未记录此地的连接路线，请通过叙事离开。</p>
            <div v-for="route in map.routes" :key="route.index" class="line route">
              <div>
                <button type="button" class="destination" @click="preview = route.to">
                  → {{ text(route.name) }}
                </button>
                <small
                  >{{ text(route.transport) }} ·
                  {{ route.days !== null ? route.days + ' 天' : '天数未知' }}</small
                >
              </div>
              <button
                v-if="home"
                type="button"
                :disabled="route.days === null"
                @click="
                  send({ kind: 'travel', index: route.index, from: route.from, to: route.to })
                "
              >
                出发
              </button>
            </div>
          </template>
        </template>
      </template>
      <template v-else-if="tab === '战斗'">
        <p v-if="!nearby.length">当前没有在场人物。</p>
        <template v-else>
          <label
            >敌对目标
            <select v-model="target">
              <option value="">选择在场人物</option>
              <option v-for="{ name, item } in nearby" :key="name" :value="name">
                {{ text(name) }} · 生命 {{ row(item.生命值).当前 ?? '未知' }}
              </option>
            </select>
          </label>
          <label
            >攻击方式
            <select v-model="skill">
              <option value="">普通攻击</option>
              <option v-for="{ name, item } in skills" :key="name" :value="name">
                {{ text(name) }} · {{ text(item.消耗) }}
              </option>
            </select>
          </label>
          <button
            type="button"
            :disabled="!target || !!restriction"
            @click="send({ kind: 'attack', target, skill: skill || null })"
          >
            确认攻击
          </button>
        </template>
        <small
          >每轮可先执行一次动作，再进行一次普攻或单段物理攻击。攻击后需先推进叙事。条件被动、复杂技能、敌方行动和逃跑请在行动输入框描述。</small
        >
      </template>
      <template v-else>
        <p v-if="!people.length">暂无可管理的人物。</p>
        <div v-for="{ name, item } in people" :key="name" class="line">
          <span>{{ text(name) }} · {{ item.在场 ? '在场' : '不在场' }}</span>
          <button type="button" @click="send({ kind: 'presence', name, present: !item.在场 })">
            {{ item.在场 ? '离场' : '入场' }}
          </button>
        </div>
        <small
          >按原卡规则，重新入场会补满人物资源。如果这会覆盖本轮伤害，请先推进叙事。第三方插件写入和创意工坊尚未开放。</small
        >
      </template>
    </fieldset>
  </div>
</template>
<style scoped>
.turn-actions {
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
  min-width: 0;
}
.choices,
.line {
  display: flex;
  gap: var(--theme-spacing-sm);
  align-items: center;
  flex-wrap: wrap;
}
.line {
  justify-content: space-between;
}
.line,
.asset {
  padding-block: var(--theme-spacing-sm);
  border-bottom: 1px solid var(--theme-card-border);
}
p {
  margin: var(--theme-spacing-sm) 0;
}
fieldset {
  border: 0;
  margin: var(--theme-spacing-md) 0;
  padding: 0;
  min-width: 0;
}
legend {
  font-size: 0.875rem;
  color: var(--theme-primary);
  font-family: var(--theme-font-title);
  padding: 0;
}
small {
  display: block;
  color: var(--theme-text-secondary);
  font-size: 0.75rem;
}
label {
  display: grid;
  gap: var(--theme-spacing-xs);
  margin-block: var(--theme-spacing-sm);
  grid-template-columns: minmax(0, 1fr);
}
.item-panel {
  flex-basis: 100%;
  min-width: 0;
}
@media (prefers-reduced-motion: no-preference) {
  .item-enter-active {
    transition: opacity var(--motion-duration-fast) var(--motion-ease-enter);
  }
  .item-enter-from {
    opacity: 0;
  }
  button {
    transition:
      background-color var(--motion-duration-fast) var(--motion-ease-standard),
      color var(--motion-duration-fast) var(--motion-ease-standard);
  }
}
.gift-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(5rem, 30%);
  gap: var(--theme-spacing-sm);
}
.item-panel button {
  margin-top: var(--theme-spacing-sm);
}
.item-panel input {
  min-width: 0;
}
.item-panel input,
select,
button {
  min-height: 36px;
  max-width: 100%;
  color: inherit;
  border-radius: var(--theme-radius-sm);
  border: 1px solid var(--theme-card-border);
  background: var(--theme-surface-muted);
  padding: var(--theme-spacing-sm);
  font: inherit;
}
button,
select {
  cursor: pointer;
}
button:enabled:hover,
button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
  color: var(--theme-primary);
  border-color: var(--theme-primary);
}
button:disabled,
select:disabled {
  opacity: 0.55;
  cursor: default;
}
.destination {
  border: 0;
  background: transparent;
  padding: 0;
  color: var(--theme-primary);
}
.item-name::before {
  content: '';
  display: inline-block;
  width: 0.5rem;
  height: 0.5rem;
  background: currentColor;
  border-radius: 50%;
  margin-right: var(--theme-spacing-xs);
}
</style>
