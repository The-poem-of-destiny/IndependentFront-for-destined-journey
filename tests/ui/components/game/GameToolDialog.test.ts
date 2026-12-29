// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { markRaw } from 'vue';
import type { TurnControls } from '@ui/lib/use-turn-controls';
import GameToolDialog from '@ui/components/game/GameToolDialog.vue';

const map = vi.hoisted(() => {
  let resolve!: () => void;
  const ready = new Promise<void>((done) => (resolve = done));
  return { ready, complete: () => resolve(), loading: vi.fn() };
});
vi.mock('@ui/components/game/MapPanel.vue', async () => {
  map.loading();
  await map.ready;
  return { default: { template: '<div class="map-test">地图内容</div>' } };
});
vi.mock('@ui/components/game/MemoryPanel.vue', () => ({
  default: { name: 'MemoryPanel', props: ['session'], template: '<div>记忆内容</div>' },
}));
vi.mock('@ui/components/game/SnapshotPanel.vue', () => ({
  default: { template: '<div>快照内容</div>' },
}));

enableAutoUnmount(afterEach);
const session = markRaw({} as TurnControls);

it('加载期间先接管 Esc，关闭一次，迟到的地图不会重开或覆盖记忆', async () => {
  const wrapper = mount(GameToolDialog, {
    props: { session, active: null },
    attachTo: document.body,
  });
  expect(map.loading).not.toHaveBeenCalled();
  await wrapper.setProps({ active: 'map' });
  await vi.waitFor(() => expect(map.loading).toHaveBeenCalledOnce());
  expect(document.querySelector('[role="status"]')?.textContent).toContain('地图');
  expect(document.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(wrapper.emitted('close')).toHaveLength(1);
  await wrapper.setProps({ active: null });
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  await wrapper.setProps({ active: 'memory' });
  const memory = await vi.waitFor(() => wrapper.getComponent({ name: 'MemoryPanel' }));
  expect(memory.props('session')).toBe(session);
  map.complete();
  await vi.dynamicImportSettled();
  expect(document.querySelector('.map-test')).toBeNull();
  expect(document.querySelector('.modal-xxl .modal-title')?.textContent).toBe('记忆');
  await wrapper.setProps({ active: 'map' });
  await vi.waitFor(() => expect(document.querySelector('.map-test')).toBeTruthy());
  expect(map.loading).toHaveBeenCalledOnce();
});

it('快照使用中等窗口，变量修改器和其他非工具键由原来的外壳处理', async () => {
  const wrapper = mount(GameToolDialog, { props: { session, active: 'snapshots' } });
  await vi.waitFor(() =>
    expect(document.querySelector('.modal-md')?.textContent).toContain('快照内容'),
  );
  for (const active of ['variables', 'combat', 'constructor', null]) {
    await wrapper.setProps({ active });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  }
});
