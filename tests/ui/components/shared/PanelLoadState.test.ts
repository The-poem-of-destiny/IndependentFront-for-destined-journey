// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { ref } from 'vue';
import AppModal from '@ui/components/shared/AppModal.vue';
import PanelLoadState from '@ui/components/shared/PanelLoadState.vue';

enableAutoUnmount(afterEach);

it.each([
  ['设置分区', '<section tabindex="-1">', '</section>'],
  ['地图', '<AppModal open title="地图">', '</AppModal>'],
])('%s 重试时保留外壳内的键盘焦点', async (label, start, end) => {
  const failed = ref(true);
  mount(
    {
      components: { AppModal, PanelLoadState },
      setup: () => ({ label, failed }),
      template:
        start + '<PanelLoadState :label="label" :failed="failed" @retry="failed = false" />' + end,
    },
    { attachTo: document.body },
  );
  const button = document.querySelector<HTMLButtonElement>('[role="alert"] button')!;
  button.focus();
  button.click();
  await vi.waitFor(() =>
    expect(document.querySelector('[role="status"]')?.textContent).toContain(label),
  );
  expect(document.activeElement?.matches('section, [role="dialog"]')).toBe(true);
});
