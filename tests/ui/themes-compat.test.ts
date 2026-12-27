import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..', '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

describe('外观主题与组件 CSS 变量兼容性回归（P2-2/P2-3/P2-4/P3-1）', () => {
  it('深色主题声明 color-scheme: dark，浅色主题声明 color-scheme: light 且补齐浅色 tag 变量', () => {
    for (const dark of [
      'variables.css',
      'obsidian.css',
      'bronze.css',
      'crimson.css',
      'ocean.css',
      'sakura.css',
      'wanxiang.css',
    ]) {
      expect(read(`src/ui/themes/${dark}`), dark).toMatch(/color-scheme:\s*dark;/);
    }

    for (const light of [
      'ivory.css',
      'parchment.css',
      'forest.css',
      'indigo.css',
      'misty-lilac.css',
    ]) {
      const css = read(`src/ui/themes/${light}`);
      expect(css, light).toMatch(/color-scheme:\s*light;/);
      expect(css, light).toContain('--theme-tag-present-text:');
      expect(css, light).toContain('--theme-tag-contract-text:');
      expect(css, light).toContain('--theme-ascension-element:');
    }
  });

  it('TurnChoices 原生 select option 显式设置底色与字色，避免深色主题浅底浅字', () => {
    const css = read('src/ui/components/game/TurnChoices.vue');
    expect(css).toMatch(/select\s+option\s*\{[\s\S]*background:\s*var\(--option-bg\)/);
    expect(css).toMatch(/select\s+option\s*\{[\s\S]*color:\s*var\(--option-ink\)/);
  });

  it('已修复组件不再引用未定义或单主题专有 CSS 变量', () => {
    const plotOutline = read('src/ui/components/create/PlotOutlinePreview.vue');
    expect(plotOutline).not.toContain('--theme-accent');
    expect(plotOutline).not.toContain('--theme-badge-bg');

    for (const rel of [
      'src/ui/components/settings/agent/PresetManager.vue',
      'src/ui/components/settings/agent/AgentPromptCard.vue',
      'src/ui/components/settings/WorldBookSection.vue',
    ]) {
      const src = read(rel);
      expect(src, rel).not.toContain('--color-surface');
      expect(src, rel).not.toContain('--color-border');
      expect(src, rel).not.toContain('--color-warning');
    }

    for (const rel of [
      'src/ui/components/shared/PlaytestSurveyModal.vue',
      'src/ui/components/settings/DiscordPackAccess.vue',
      'src/ui/components/game/CharacterListPanel.vue',
      'src/ui/components/game/ItemsPanel.vue',
    ]) {
      expect(read(rel), rel).not.toContain('--theme-danger');
    }

    const banner = read('src/ui/components/shared/ContentStatusBanner.vue');
    expect(banner).not.toContain('--theme-bg-elevated');
    expect(banner).not.toContain('--theme-border');
    expect(banner).not.toMatch(/var\(--theme-text[),]/);
  });
});
