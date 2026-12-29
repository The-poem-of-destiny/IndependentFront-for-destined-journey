// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { markRaw, nextTick, ref } from 'vue';
import SaveManagerHost from '@ui/components/shared/SaveManagerHost.vue';
import type { TurnControls } from '@ui/lib/use-turn-controls';

const manager = vi.hoisted(() => {
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { loading: vi.fn(), ready, finish };
});
vi.mock('@ui/components/shared/SaveManager.vue', async () => {
  manager.loading();
  await manager.ready;
  return {
    default: {
      props: ['turn'],
      emits: ['closeTurn'],
      template:
        '<button class="manager" @click="$emit(\'closeTurn\')">{{ turn ? "楼层" : "旧档" }}</button>',
    },
  };
});

enableAutoUnmount(afterEach);

it('两个入口共用按需载入，旧档关闭后迟到的模块只进入缓存，楼层保留会话与关闭守卫', async () => {
  const host = mount(SaveManagerHost, { props: { open: false } });
  expect(manager.loading).not.toHaveBeenCalled();
  await host.setProps({ open: true });
  await vi.waitFor(() => expect(manager.loading).toHaveBeenCalledOnce());
  expect(document.querySelector('[role="status"]')?.textContent).toContain('存档管理');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(host.emitted('close')).toHaveLength(1);
  await host.setProps({ open: false });

  const turn = markRaw({ busy: ref(true) } as TurnControls);
  const floorHost = mount(SaveManagerHost, { props: { open: true, turn } });
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(floorHost.emitted('close')).toBeUndefined();
  turn.busy.value = false;
  await nextTick();
  manager.finish();
  await vi.dynamicImportSettled();
  expect(host.find('.manager').exists()).toBe(false);
  expect(floorHost.get('.manager').text()).toBe('楼层');
  await floorHost.get('.manager').trigger('click');
  expect(floorHost.emitted('close')).toHaveLength(1);
  await floorHost.setProps({ open: false });
  await host.setProps({ open: true });
  expect(host.get('.manager').text()).toBe('旧档');
  expect(manager.loading).toHaveBeenCalledOnce();
});
