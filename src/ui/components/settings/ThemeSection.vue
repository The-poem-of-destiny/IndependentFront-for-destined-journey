<script setup lang="ts">
/**
 * 外观主题分区 —— 主题选择 + 字体 / 字号 / 首页背景 / 悬停延迟 / 减少动态效果
 * （Q-25 从 SettingsPage.vue 抽出）
 *
 * 🔴 字体是**两格独立设置**（正文 / 标题），不是一个三档单选。旧的「字体风格」
 *    只写 `--theme-font-body`，`mixed` 那档渲染出来与 `sans` 完全一样（它只是
 *    一条字体栈，有中文字形的字符全部命中第一个）—— 三个选项实际只有两种结果。
 *    拆成两格之后，「标题字体」才第一次能碰到 `--theme-font-title`
 *    （叙事正文、角色名、物品名、全部分区标题，共 111 处引用）。
 */
import AppCard from '../shared/AppCard.vue';
import { useThemeStore, type FontFamilyChoice } from '../../stores/theme-store';
import { useUIStore } from '../../stores/ui-store';
import { useSettingsStore } from '../../stores/settings-store';

const theme = useThemeStore();
const ui = useUIStore();
const s = useSettingsStore().settings;
const paletteNames = { dark: '深色系', warm: '暖色系', light: '浅色系' };

// 在设置分区内解析随包截图，主题列表只负责提供稳定的主题 ID。
const previews = import.meta.glob<string>('../../assets/themes/previews/*.webp', {
  eager: true,
  import: 'default',
  query: '?url',
});

function selectTheme(id: string) {
  theme.apply(id);
  ui.toast(`主题：${theme.currentTheme?.nameZh}`, 'success');
}

/** `<select>` 的值收窄成字体选项 —— 两个下拉框共用，省掉模板里的 `as any` */
function asFontChoice(e: Event): FontFamilyChoice {
  return (e.target as HTMLSelectElement).value === 'serif' ? 'serif' : 'sans';
}
</script>

<template>
  <section class="section centered theme-section">
    <h3>外观主题</h3>
    <p class="section-desc">
      当前：<strong>{{ theme.currentTheme?.nameZh }}</strong
      >（{{
        theme.currentTheme?.description ?? paletteNames[theme.currentTheme?.type ?? 'light']
      }}）
    </p>
    <div class="theme-grid">
      <button
        v-for="t in theme.THEME_LIST"
        :key="t.id"
        type="button"
        class="theme-option"
        :title="t.description"
        :aria-pressed="t.id === theme.current"
        @click="selectTheme(t.id)"
      >
        <img
          class="theme-preview"
          :src="previews[`../../assets/themes/previews/${t.id}.webp`]"
          alt=""
          loading="lazy"
        />
        <span class="theme-name">
          {{ t.nameZh }}
          <i v-if="t.id === theme.current" class="fa-solid fa-check" aria-hidden="true"></i>
        </span>
      </button>
    </div>
    <AppCard padding="md"
      ><div class="form-grid">
        <label class="form-label"
          >正文字体
          <p class="form-hint">
            界面标签、表单、列表与说明文字。无衬线更适合长时间阅读，也是默认值。
          </p>
          <select
            class="form-input"
            :value="theme.fontBody"
            @change="theme.setFontBody(asFontChoice($event))"
          >
            <option value="sans">无衬线 (Noto Sans SC)</option>
            <option value="serif">衬线 (Noto Serif SC)</option>
          </select></label
        ><label class="form-label"
          >标题字体
          <p class="form-hint">
            分区标题、叙事正文、角色名与物品名。衬线体是古籍手稿观感的来源，改成无衬线会让全站失去这层对比。
          </p>
          <select
            class="form-input"
            :value="theme.fontTitle"
            @change="theme.setFontTitle(asFontChoice($event))"
          >
            <option value="serif">衬线 (Noto Serif SC)</option>
            <option value="sans">无衬线 (Noto Sans SC)</option>
          </select></label
        ><label class="form-label"
          >字体大小
          <p class="form-hint">调整所有界面文字大小</p>
          <select
            class="form-input"
            :value="theme.fontSize"
            @change="theme.setFontSize(($event.target as HTMLSelectElement).value)"
          >
            <option value="14">小 (14px)</option>
            <option value="16" selected>默认 (16px)</option>
            <option value="18">大 (18px)</option>
            <option value="20">特大 (20px)</option>
          </select></label
        ><label class="form-label"
          >悬停提示延迟
          <p class="form-hint">
            鼠标停留多久才弹出详情气泡（状态效果、在场角色心声等全站悬停浮层）。键盘聚焦不受此延迟影响，始终即时显示。
          </p>
          <select v-model.number="s.hoverDelayMs" class="form-input">
            <option :value="0">立即</option>
            <option :value="120">快 (120ms)</option>
            <option :value="200">默认 (200ms)</option>
            <option :value="350">慢 (350ms)</option>
            <option :value="500">很慢 (500ms)</option>
          </select></label
        >
        <div class="form-label">
          首页动态背景
          <p class="form-hint">
            在标题画面显示星流、符文火花与法阵电荷微粒。关闭后使用轻量静态背景；减少动态效果开启时也会自动停用。
          </p>
          <div class="toggle-row">
            <span>{{ s.homeBackdrop ? '已开启' : '已关闭' }}</span>
            <label class="toggle-label">
              <input v-model="s.homeBackdrop" type="checkbox" class="toggle-input" />
              <span class="toggle-slider"></span>
            </label>
          </div>
        </div>
        <div class="form-label">
          界面特效
          <p class="form-hint">
            为界面加上光泽流转、场景氛围与轻微视差等装饰效果。关闭后界面与以往完全一致；减少动态效果开启时也会自动停用。
          </p>
          <div class="toggle-row">
            <span>{{ s.visualEffects ? '已开启' : '已关闭' }}</span>
            <label class="toggle-label">
              <input v-model="s.visualEffects" type="checkbox" class="toggle-input" />
              <span class="toggle-slider"></span>
            </label>
          </div>
        </div>
        <div class="form-label">
          减少动态效果
          <p class="form-hint">
            关掉卡片入场、骨架屏脉动、折叠展开等过渡动画。若系统已开启「减少动态效果」，
            无需在此重复设置 —— 系统偏好始终独立生效，本开关只是额外强制开启。
          </p>
          <div class="toggle-row">
            <span>{{ s.reducedMotion ? '已开启' : '跟随系统' }}</span>
            <label class="toggle-label">
              <input v-model="s.reducedMotion" type="checkbox" class="toggle-input" />
              <span class="toggle-slider"></span>
            </label>
          </div>
        </div></div
    ></AppCard>
  </section>
</template>

<!-- 共用外壳（.section>h3 / .section-desc / .form-* / .toggle-*）：唯一一份在 settings-chrome.css -->
<style scoped src="./settings-chrome.css"></style>

<style scoped>
.theme-section.centered {
  max-width: 1000px;
}
.theme-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(184px, 1fr));
  gap: var(--theme-spacing-md);
}
.theme-option {
  min-width: 0;
  overflow: hidden;
  border: 2px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  background: var(--theme-card-bg);
  color: var(--theme-text-primary);
  transition:
    background-color var(--theme-transition-fast),
    border-color var(--theme-transition-fast);
}
.theme-option:hover {
  background: color-mix(in srgb, var(--theme-primary) 8%, var(--theme-card-bg));
  border-color: color-mix(in srgb, var(--theme-primary) 55%, var(--theme-card-border));
}
.theme-option[aria-pressed='true'] {
  background: var(--theme-primary);
  color: var(--theme-primary-text);
  border-color: var(--theme-primary);
}
.theme-preview {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
}
.theme-name {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--theme-spacing-xs);
  padding: var(--theme-spacing-sm) var(--theme-spacing-md);
  font-size: 0.875rem;
  font-weight: 600;
}
@media (max-width: 720px) {
  .theme-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--theme-spacing-sm);
  }
  .theme-name {
    padding-inline: var(--theme-spacing-sm);
  }
}
</style>
