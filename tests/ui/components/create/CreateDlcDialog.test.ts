// @vitest-environment jsdom
import { mount, flushPromises } from '@vue/test-utils';
import { it, expect, vi } from 'vitest';
import CreateDlcDialog from '@ui/components/create/CreateDlcDialog.vue';
import type { DlcGroup } from '@ui/lib/create-dlc';

const group: DlcGroup = {
  name: '船长',
  type: '角色',
  author: '记录员',
  description: '渡海的伙伴',
  defaultEnabled: false,
  uids: ['a'],
  requires: [],
  excludes: [],
  titles: [],
};
const event: DlcGroup = {
  ...group,
  name: '远航',
  type: '事件',
  description: '在西岸启程',
  defaultEnabled: true,
  uids: ['b'],
};
const store = {
  dlcGroups: [group, event],
  enabledDlc: [event],
  applyDlc: vi.fn(),
  coreCatalogStatus: 'loaded',
};
vi.mock('@ui/stores/create-store', () => ({ useCreateStore: () => store }));

it('搜索跨分类，编辑暂存到应用，取消和恢复默认不会写入创建状态', async () => {
  const mountDialog = () => mount(CreateDlcDialog, { global: { stubs: { teleport: true } } });
  const first = mountDialog();
  await first.get('[aria-label="启用船长"]').trigger('click');
  await flushPromises();
  await first.get('[aria-label="关闭"]').trigger('click');
  expect(first.emitted('close')).toHaveLength(1);
  expect(store.applyDlc).not.toHaveBeenCalled();
  first.unmount();

  const dialog = mountDialog();
  await dialog.get('input').setValue('西岸');
  expect(dialog.get('h3').text()).toBe('远航');
  await dialog.get('[aria-label="停用远航"]').trigger('click');
  await flushPromises();
  const [reset, , apply] = dialog.findAll('footer button');
  await reset.trigger('click');
  expect(dialog.find('[aria-label="停用远航"]').exists()).toBe(true);
  await dialog.get('input').setValue('伙伴');
  await dialog.get('[aria-label="启用船长"]').trigger('click');
  await flushPromises();
  expect(store.applyDlc).not.toHaveBeenCalled();
  await apply.trigger('click');
  expect(store.applyDlc).toHaveBeenCalledWith(new Set(['船长', '远航']));
  expect(dialog.emitted('close')).toHaveLength(1);
  dialog.unmount();
});
