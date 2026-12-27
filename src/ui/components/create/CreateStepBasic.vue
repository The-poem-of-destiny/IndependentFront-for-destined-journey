<script setup lang="ts">
import { turnCardEnabled } from '../../lib/turn-route';
import { LOCAL_COMBAT_ENABLED } from '@engine/turn/actions/combat';
import { cardMonthLength } from '@engine/time/card-date';
import { computed } from 'vue';
import { useCreateStore } from '../../stores/create-store';
import { ATTRIBUTE_NAMES } from '@engine/content/start-catalog';
import FormInput from '../shared/form/FormInput.vue';
import FormSelect from '../shared/form/FormSelect.vue';
import FormStepper from '../shared/form/FormStepper.vue';
import ResourceBar from '../shared/ResourceBar.vue';
import AttributeEditor from './AttributeEditor.vue';
import AppButton from '../shared/AppButton.vue';
import { MAX_START_LEVEL } from '@engine/content/start-catalog-mechanics';

defineProps<{ section?: 'profile' | 'attributes' }>();
const store = useCreateStore();

/** 三条资源条的最大值，用于统一比例尺 */
const peakMax = computed(() => Math.max(store.hpPreview, store.mpPreview, store.spPreview, 1));

/* ===== 生日（可选）：0 表示「不设置」；原卡按所选月份显示可用日 ===== */
const BIRTHDAY_MONTH_OPTIONS = [
  { label: '不设置', value: 0 },
  ...Array.from({ length: 12 }, (_, i) => ({ label: `${i + 1}月`, value: i + 1 })),
];
const monthLength = (month: number) => (turnCardEnabled ? cardMonthLength(month) : 30);
const birthdayDayOptions = computed(() =>
  Array.from({ length: monthLength(store.birthday?.month ?? 1) }, (_, i) => ({
    label: `${i + 1}日`,
    value: i + 1,
  })),
);

const birthdayMonth = computed<number>({
  get: () => store.birthday?.month ?? 0,
  set: (month) => {
    if (month < 1 || month > 12) {
      store.birthday = null;
      return;
    }
    // 换到短月时退到该月最后一天，避免下拉留空而内部还保留无效日期。
    store.birthday = { month, day: Math.min(store.birthday?.day ?? 1, monthLength(month)) };
  },
});

const birthdayDay = computed<number>({
  get: () => store.birthday?.day ?? 1,
  set: (day) => {
    if (!store.birthday || day < 1 || day > monthLength(store.birthday.month)) return;
    store.birthday = { month: store.birthday.month, day };
  },
});
</script>

<template>
  <section class="step-basic">
    <!-- ====== 表单区: 两列 Grid ====== -->
    <div class="basic-grid" :class="{ split: section }">
      <!-- 左列: 角色信息 -->
      <div v-if="section !== 'attributes'" class="form-left">
        <h3 v-if="!section" class="section-label">角色信息</h3>
        <FormInput v-model="store.name" label="角色名" placeholder="输入角色名称" />
        <FormSelect
          v-model="store.gender"
          label="性别"
          :options="store.GENDER_OPTIONS.map((g) => ({ label: g, value: g }))"
        />
        <FormInput
          v-if="store.gender === '自定义'"
          v-model="store.customGender"
          label="自定义性别"
          placeholder="输入性别"
          class="custom-field"
        />
        <FormStepper v-model="store.age" label="年龄" :min="1" :max="999" />
        <!-- 生日（可选）：月、日两个下拉；未设月时日下拉禁用 -->
        <div class="birthday-row" data-test="birthday">
          <FormSelect
            v-model="birthdayMonth"
            label="生日（可选）"
            :options="BIRTHDAY_MONTH_OPTIONS"
            class="birthday-month"
            data-test="birthday-month"
          />
          <FormSelect
            v-model="birthdayDay"
            label="日"
            :options="birthdayDayOptions"
            :disabled="!store.birthday"
            class="birthday-day"
            data-test="birthday-day"
          />
        </div>
        <p v-if="turnCardEnabled" class="form-hint" data-test="birthday-hint">
          2 月 29 日只在闰年显示。不设置生日时按 1 月 1 日计龄，日历不显示生日。
        </p>
        <p v-else class="form-hint" data-test="birthday-hint">
          每月 30 天；不设置则按 1 月 1 日计龄且不进日历
        </p>
        <FormSelect v-model="store.race" label="种族" :options="store.raceOptions" />
        <FormInput
          v-if="store.race === '自定义'"
          v-model="store.customRace"
          label="自定义种族"
          placeholder="输入种族名称"
          class="custom-field"
        />
        <FormSelect
          v-model="store.identity"
          label="身份"
          :options="store.identityOptions.map((id) => ({ label: id, value: id }))"
        />
        <FormInput
          v-if="store.identity === '自定义'"
          v-model="store.customIdentity"
          label="自定义身份"
          placeholder="输入身份名称"
          class="custom-field"
        />
        <FormSelect
          v-model="store.startLocation"
          class="location-field"
          label="起始地点"
          :options="
            store.flatLocationOptions.length > 0
              ? store.flatLocationOptions
              : [{ label: '自定义', value: '自定义' }]
          "
          placeholder="选择起始地点"
        />
        <FormInput
          v-if="store.startLocation === '自定义'"
          v-model="store.customStartLocation"
          label="自定义地点"
          placeholder="输入地点名称"
          class="custom-field"
        />
        <!-- 🆕 经验档位（简单/普通模式，2026-08-24）：游戏内可随时切换，捏人时先选一份默认 -->
        <FormSelect
          v-if="!turnCardEnabled || LOCAL_COMBAT_ENABLED"
          v-model="store.experienceMode"
          label="经验档位"
          :options="[
            { label: '普通', value: 'normal' },
            { label: '简单', value: 'easy' },
          ]"
        />
        <p v-if="turnCardEnabled && LOCAL_COMBAT_ENABLED" class="form-hint">
          简单模式会提示模型提高战斗经验，具体数值由模型和原卡规则决定。
        </p>
        <p v-else-if="!turnCardEnabled" class="form-hint">
          简单模式升级更快：一层约2倍、二层约1.8倍、三层约1.5倍战斗经验，层级越高差距越小，六层起与普通持平。可随时切换。
        </p>
        <FormInput
          v-model="store.persona"
          class="persona-field"
          label="人设"
          placeholder="自由描述你的角色（可选）"
          type="textarea"
        />
      </div>

      <!-- 右列: 等级 + 属性面板 -->
      <div v-if="section !== 'profile'" class="form-right">
        <!-- 等级 + 层级徽章 -->
        <div class="level-section">
          <FormStepper
            v-model="store.level"
            label="等级"
            :min="1"
            :max="MAX_START_LEVEL"
            class="level-stepper"
          />
          <div class="tier-badge">
            <span class="tier-name">T{{ store.tier }} {{ store.tierName }}</span>
            <span class="tier-range">
              Lv.{{
                store.tier <= 1
                  ? '1-4'
                  : store.tier <= 2
                    ? '5-8'
                    : store.tier <= 3
                      ? '9-12'
                      : store.tier <= 4
                        ? '13-16'
                        : store.tier <= 5
                          ? '17-20'
                          : store.tier <= 6
                            ? '21-24'
                            : '25'
              }}
            </span>
          </div>
        </div>
        <span class="cost-note">每升 1 级消耗 5 点（当前 {{ store.levelCost }} 点）</span>
        <!-- 开局等级上限（所有难度含创造模式）：建档入口拒收超过上限的等级 -->
        <p class="form-hint" data-test="level-cap-hint">初始等级最高 Lv.{{ MAX_START_LEVEL }}</p>

        <!-- ★ 属性表格 (原版 5 列) -->
        <div class="attr-table-wrapper">
          <!-- 基础点快捷分配：只动「基础」列 -->
          <div class="bp-quick" data-test="bp-quick">
            <AppButton
              variant="ghost"
              size="sm"
              data-test="bp-even"
              :disabled="store.remainingBP === 0"
              @click="store.distributeBasePointsEvenly()"
            >
              平均分配
            </AppButton>
            <AppButton
              variant="ghost"
              size="sm"
              data-test="bp-random"
              @click="store.randomizeBasePoints()"
            >
              随机分配
            </AppButton>
            <AppButton
              variant="ghost"
              size="sm"
              data-test="bp-reset"
              :disabled="store.usedBP === 0"
              @click="store.resetBasePoints()"
            >
              重置
            </AppButton>
          </div>
          <table class="attr-table">
            <thead>
              <tr>
                <th class="col-name">属性</th>
                <th class="col-bp">基础</th>
                <th class="col-tier">层级</th>
                <th class="col-ap">额外</th>
                <th class="col-result">结果</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="attr in ATTRIBUTE_NAMES" :key="attr">
                <td class="attr-name">{{ attr }}</td>
                <td class="attr-bp">
                  <AttributeEditor
                    :attr-key="attr"
                    label=""
                    :model-value="store.basePoints[attr] || 0"
                    :max="store.BP_PER_ATTR_MAX"
                    :remaining="store.remainingBP"
                    editable
                    @inc="store.addBasePoint"
                    @dec="store.removeBasePoint"
                    @set="store.setBasePoint"
                  />
                </td>
                <td class="attr-tier-cell">
                  <span class="tier-bonus">+{{ store.tierBonus }}</span>
                </td>
                <td class="attr-ap">
                  <AttributeEditor
                    :attr-key="attr"
                    label=""
                    :model-value="store.attributePoints[attr] || 0"
                    :max="99"
                    :remaining="store.remainingAP"
                    @inc="store.addAttributePoint"
                    @dec="store.removeAttributePoint"
                  />
                </td>
                <td class="attr-result-cell">
                  <strong>{{ store.finalAttributes[attr] }}</strong>
                </td>
              </tr>
            </tbody>
          </table>

          <!-- 点数状态 -->
          <div class="points-status">
            <span class="bp-status" :class="{ exhausted: store.remainingBP === 0 }">
              基础点数: <strong>{{ store.usedBP }}</strong> / {{ store.MAX_BP }}
              <span v-if="store.remainingBP > 0" class="remaining"
                >剩余 {{ store.remainingBP }}</span
              >
            </span>
            <span class="divider">|</span>
            <span class="ap-status" :class="{ over: store.remainingAP < 0 }">
              额外点数: <strong>{{ store.usedAP }}</strong> / {{ store.maxAP }}
              <span v-if="store.remainingAP > 0" class="remaining"
                >剩余 {{ store.remainingAP }}</span
              >
            </span>
          </div>
        </div>

        <!-- ResourceBar 预览 (统一比例尺: 以三项中最大值为 100%) -->
        <div class="preview-section">
          <h3 class="section-label">资源预览</h3>
          <div class="preview-bars">
            <div class="preview-row">
              <span class="preview-label">HP</span>
              <span class="preview-nums">{{ store.hpPreview }} / {{ store.hpPreview }}</span>
              <ResourceBar
                label=""
                :current="store.hpPreview"
                :max="peakMax"
                color="var(--theme-hp, #e74c3c)"
                :show-values="false"
                :height="16"
              />
            </div>
            <div class="preview-row">
              <span class="preview-label">MP</span>
              <span class="preview-nums">{{ store.mpPreview }} / {{ store.mpPreview }}</span>
              <ResourceBar
                label=""
                :current="store.mpPreview"
                :max="peakMax"
                color="var(--theme-mp, #3498db)"
                :show-values="false"
                :height="16"
              />
            </div>
            <div class="preview-row">
              <span class="preview-label">SP</span>
              <span class="preview-nums">{{ store.spPreview }} / {{ store.spPreview }}</span>
              <ResourceBar
                label=""
                :current="store.spPreview"
                :max="peakMax"
                color="var(--theme-sp, #f1c40f)"
                :show-values="false"
                :height="16"
              />
            </div>
          </div>
        </div>

        <!-- 经济 -->
        <div class="money-section">
          <h3 class="section-label">初始资源</h3>
          <div class="money-row">
            <div class="money-item">
              <FormStepper
                v-model="store.money"
                label="金钱 (G)"
                :min="0"
                :max="99999"
                :step="100"
              />
              <span class="cost-note">100G = 1 点（当前 {{ store.moneyCost }} 点）</span>
            </div>
            <div class="money-item">
              <FormStepper
                v-model="store.destinyPoints"
                label="命运点数 (FP)"
                :min="0"
                :max="9999"
              />
              <span class="cost-note">2 FP = 1 点（当前 {{ store.destinyCost }} 点）</span>
            </div>
          </div>
        </div>

        <!-- 消耗摘要：列全每一项开销（C-09），顶栏数字的每一点都能在这里对上 -->
        <div class="cost-summary" :class="{ over: store.overspentPoints > 0 }">
          <span>种族「{{ store.race }}」{{ store.raceCost }}点</span>
          <span>身份「{{ store.identity }}」{{ store.identityCost }}点</span>
          <span>等级 Lv.{{ store.level }} {{ store.levelCost }}点</span>
          <span>额外属性点 {{ store.usedAP }}点</span>
          <span>金钱 {{ store.moneyCost }}点</span>
          <span>命运点数 {{ store.destinyCost }}点</span>
          <span
            >装备 {{ store.equipmentCost }} | 道具 {{ store.itemCost }} | 技能
            {{ store.skillCost }}</span
          >
          <span class="cost-total"
            >合计 {{ store.totalCost }} / {{ store.reincarnationPoints }} 点</span
          >
          <!-- C-06：超支就地说明，并指出能从哪里收回点数 -->
          <p v-if="store.overspentPoints > 0" class="cost-over" role="status">
            转生点数超支 {{ store.overspentPoints }}
            点。请降低等级、金钱或命运点数，或减少已选的装备、道具、技能；超支时无法创建角色。
          </p>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* ===== 容器 ===== */
.step-basic {
  max-width: 100%;
  margin: 0 auto;
  padding-bottom: 2.5em;
}

/* ===== 两列 Grid ===== */
.basic-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--theme-spacing-xl);
  align-items: start;
}
.basic-grid.split {
  grid-template-columns: minmax(0, 1fr);
}
@container journey (min-width: 34rem) {
  .split .form-left {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--theme-spacing-lg);
  }
  .split .form-left :is(.location-field, .custom-field, .form-hint, .persona-field) {
    grid-column: 1/-1;
  }
  .split .form-hint {
    color: var(--theme-text-secondary);
  }
}
@media (max-width: 768px) {
  .basic-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--theme-spacing-md);
  }
}

/* ===== 分区标题 ===== */
.section-label {
  font-size: 0.8rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--theme-text-muted);
  margin-bottom: var(--theme-spacing-sm);
  padding-bottom: 4px;
  border-bottom: 1px solid var(--theme-card-border);
}

/* ===== 左侧表单 ===== */
.form-left {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-sm);
}
.persona-field :deep(textarea) {
  min-height: 12em;
}
.custom-field {
  margin-top: -6px;
  padding: var(--theme-spacing-xs) var(--theme-spacing-sm);
  background: color-mix(in srgb, var(--theme-color-primary) 6%, transparent);
  border: 1px solid color-mix(in srgb, var(--theme-color-primary) 25%, var(--theme-card-border));
  border-radius: var(--theme-radius-sm);
}
/* 🆕 经验档位说明小字（对齐 FormInput.vue 的 .form-hint 口径：0.75rem + muted） */
.form-hint {
  margin: -2px 0 0;
  font-size: 0.75rem;
  line-height: 1.6;
  color: var(--theme-text-muted);
}

/* 生日：月/日并排，窄屏仍并排（两个短下拉，各占一半） */
.birthday-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--theme-spacing-sm);
  align-items: end;
}

/* ===== 右侧 ===== */
.form-right {
  display: flex;
  flex-direction: column;
  gap: var(--theme-spacing-md);
}

/* ===== 等级 + 层级 ===== */
.level-section {
  display: flex;
  align-items: flex-end;
  gap: var(--theme-spacing-md);
}
.level-stepper {
  flex: 1;
}
.tier-badge {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 5px 18px;
  border-radius: var(--theme-radius-md);
  background: color-mix(in srgb, var(--theme-quality-epic) 10%, var(--theme-card-bg));
  border: 1px solid color-mix(in srgb, var(--theme-quality-epic) 45%, var(--theme-card-border));
  color: var(--theme-quality-epic);
  margin-bottom: 4px;
}
.tier-name {
  font-family: var(--theme-font-title, serif);
  font-weight: 800;
  font-size: 1rem;
  letter-spacing: 0.04em;
}
.tier-range {
  font-size: 0.6rem;
  color: var(--theme-text-muted);
}

/* ===== 属性表格 ===== */
.attr-table-wrapper {
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-lg);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
}
.bp-quick {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--theme-spacing-xs);
  padding-bottom: var(--theme-spacing-xs);
  border-bottom: 1px solid var(--theme-card-border);
  margin-bottom: var(--theme-spacing-xs);
}
.attr-table {
  width: 100%;
  border-collapse: collapse;
}
.attr-table th {
  font-size: 0.65rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--theme-text-muted);
  padding: 4px 2px;
  text-align: center;
  border-bottom: 1px solid var(--theme-card-border);
}
.attr-table th.col-name {
  text-align: left;
}
.attr-table td {
  padding: 3px 2px;
  vertical-align: middle;
}
.attr-table tbody tr:not(:last-child) td {
  border-bottom: 1px solid var(--theme-card-border);
}

/* 属性名 */
.attr-name {
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--theme-text-primary);
  padding-left: 2px !important;
}

/* tier 列 */
.attr-tier-cell {
  text-align: center;
}
.tier-bonus {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--theme-text-muted);
}

/* 结果列 */
.attr-result-cell {
  text-align: center;
}
.attr-result-cell strong {
  font-size: 1rem;
  color: var(--theme-color-primary);
  font-family: var(--theme-font-title, serif);
}

/* 窄屏保留列名，基础和额外属性分别编辑。 */
@media (max-width: 480px) {
  .attr-table-wrapper {
    padding-inline: var(--theme-spacing-xs);
    overflow-x: auto;
  }
  .attr-name {
    font-size: 0.75rem;
    min-width: 32px;
  }
}

/* ===== 点数状态 ===== */
.points-status {
  display: flex;
  justify-content: center;
  gap: var(--theme-spacing-sm);
  padding-top: var(--theme-spacing-sm);
  margin-top: var(--theme-spacing-xs);
  border-top: 1px solid var(--theme-card-border);
  font-size: 0.75rem;
  color: var(--theme-text-secondary);
}
.points-status .divider {
  color: var(--theme-card-border);
}
/* 基础/额外点数必须清零才能进下一步：剩余未分配是「待办」，用警示色而非成功绿（UIL-13） */
.points-status .remaining {
  color: var(--theme-warning);
  margin-left: 4px;
  font-weight: 600;
}
.bp-status.exhausted .remaining {
  color: var(--theme-text-muted);
}
.ap-status.over {
  color: var(--theme-quality-mythic);
  font-weight: 700;
}

/* ===== ResourceBar 预览 ===== */
.preview-section {
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-lg);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
}
.preview-bars {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.preview-row {
  display: grid;
  grid-template-columns: 28px 72px minmax(0, 1fr);
  gap: var(--theme-spacing-sm);
  align-items: center;
}
.preview-label {
  font-size: 0.7rem;
  font-weight: 700;
  color: var(--theme-text-secondary);
  text-transform: uppercase;
  text-align: right;
}
.preview-nums {
  font-size: 0.65rem;
  font-weight: 600;
  color: var(--theme-text-muted);
  text-align: center;
  white-space: nowrap;
}

/* ===== 经济 ===== */
.money-section {
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-lg);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
}
.money-row {
  display: flex;
  gap: var(--theme-spacing-lg);
}
.money-item {
  flex: 1;
}
.cost-note {
  font-size: 0.6rem;
  color: var(--theme-text-muted);
}

/* ===== 消耗摘要 ===== */
.cost-summary {
  display: flex;
  flex-wrap: wrap;
  gap: var(--theme-spacing-xs) var(--theme-spacing-lg);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  background: var(--theme-surface-muted);
  border-radius: var(--theme-radius-md);
  font-size: 0.72rem;
  color: var(--theme-text-secondary);
  border: 1px solid var(--theme-card-border);
  line-height: 1.6;
}
.cost-summary .cost-total {
  font-weight: 700;
  color: var(--theme-text-primary);
}
.cost-summary.over {
  border-color: var(--theme-error);
}
.cost-summary.over .cost-total {
  color: var(--theme-error);
}
.cost-over {
  flex-basis: 100%;
  margin: 0;
  font-weight: 600;
  color: var(--theme-error);
}
</style>
