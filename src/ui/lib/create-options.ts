/**
 * 捏人页与「设置 → 剧情系统」共用的选项与范围常量（UIL-10）。
 *
 * 设置页给的是「新档默认值」，捏人页「剧情规划」逐档调整同一组参数 —— 两处的枚举与范围
 * 必须一致：此前设置页 8 个难度、捏人页只有 5 个，默认值落在 T1/T5/T6 时捏人页按钮全灭；
 * 章节数设置页可填 0（AI 自行判断）、捏人页最小 1，一旦调高就再也回不到 0。
 * 所以只在这里定义一份，两边都从这里读。
 */

/** 保留原来的步骤编号和草稿，暂停向导中的剧情规划。 */
export const CREATION_PLOT_ENABLED = false;
export const PRESET_STEP = 7;
// 步骤 id 也写进草稿，展示顺序与编号彼此独立。
export const ATTRIBUTES_STEP = 9;
export const PORTRAIT_STEP = 10;
const portraitStep = { id: PORTRAIT_STEP, label: '主角立绘', chapter: 'Portrait', optional: true };
export const JOURNEY_STEPS: { id: number; label: string; chapter: string; optional?: boolean }[] = [
  { id: 2, label: '世界与核心', chapter: 'World' },
  { id: 0, label: '开局条件', chapter: 'Rules' },
  { id: 1, label: '角色资料', chapter: 'Profile' },
  portraitStep,
  { id: ATTRIBUTES_STEP, label: '属性分配', chapter: 'Attributes' },
  { id: 3, label: '角色启用', chapter: 'Characters', optional: true },
  { id: 4, label: '初始行装', chapter: 'Inventory', optional: true },
  { id: 5, label: '背景故事', chapter: 'Story', optional: true },
  { id: PRESET_STEP, label: '调整预设', chapter: 'Preset', optional: true },
  { id: PRESET_STEP + 1, label: '启程确认', chapter: 'Departure' },
];
export const LEGACY_STEPS = [
  { id: 0, label: '难度选择' },
  { id: 1, label: '基础信息' },
  portraitStep,
  { id: 2, label: '命定核心' },
  { id: 3, label: '角色启用' },
  { id: 4, label: '装备选择' },
  { id: 5, label: '背景故事' },
  { id: 6, label: '剧情规划' },
  { id: PRESET_STEP, label: '确认提交' },
];
export function stepNumber(position: number) {
  return String(position).padStart(2, '0');
}
export function confirmStep(withPreset: boolean) {
  return withPreset ? PRESET_STEP + 1 : PRESET_STEP;
}
export function creationStepDisabled(step: number) {
  return step === 6 && !CREATION_PLOT_ENABLED;
}

/** 剧情难度层级选项：`'adaptive'` = 按玩家层级自适应，数字 = 固定层级上限 */
export const PLOT_DIFFICULTY_OPTIONS: ReadonlyArray<{
  value: 'adaptive' | number;
  label: string;
  desc?: string;
}> = [
  { value: 'adaptive', label: '自适应', desc: '根据玩家的生命层级自动适配' },
  { value: 1, label: 'T1 普通' },
  { value: 2, label: 'T2 中坚' },
  { value: 3, label: 'T3 精英' },
  { value: 4, label: 'T4 史诗' },
  { value: 5, label: 'T5 传说' },
  { value: 6, label: 'T6 神话' },
  { value: 7, label: 'T7 神祇' },
];

/** 主线持续年份范围 */
export const PLOT_DURATION_YEARS_MIN = 1;
export const PLOT_DURATION_YEARS_MAX = 50;

/** 章节数 / 每章事件数范围；0 = AI 自行判断（剧情设置里不写该字段） */
export const PLOT_COUNT_MIN = 0;
export const PLOT_COUNT_MAX = 20;

/**
 * 建档必填校验失败时错误消息的固定前缀。
 *
 * `persistJourney` 抛它、`CreatePage` 据此区分「缺必填项」与「落库失败」——
 * 前者要把缺什么原样告诉玩家，后者只给通用的重试提示。
 */
export const MISSING_FIELDS_PREFIX = '创建前请先补全：';

/** 页脚「下一步」被禁用时的缺项提示：前缀 + 缺项（各带所属步骤，供跳转） */
export interface BlockedHint {
  prefix: string;
  /** 当前所在步骤：同一步内的缺项不必再给跳转 */
  currentStep: number;
  items: Array<{ label: string; step: number }>;
}
