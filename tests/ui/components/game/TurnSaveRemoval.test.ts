// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FloorStore } from '@engine/turn/floor-store';
import TurnSaveRemoval from '@ui/components/game/TurnSaveRemoval.vue';
import { forgetFloorPlugins } from '@ui/lib/floor-plugin-saves';
import { clearTurnSavePreference } from '@ui/lib/turn-presets';
import { floorImageZip } from '@ui/lib/floor-image-zip';
vi.mock('@ui/lib/floor-image-zip', () => ({ floorImageZip: vi.fn() }));
vi.mock('@ui/lib/floor-plugin-saves', () => ({ forgetFloorPlugins: vi.fn() }));
vi.mock('@ui/lib/turn-presets', () => ({ clearTurnSavePreference: vi.fn() }));

const saveId = 'card-1000-甲';
const backup = '{"备份":"合成存档"}';
const remove = vi.fn(async (_store: FloorStore) => {});
const verify = vi.fn(async (text: string) => {
  if (text !== backup) throw new Error('备份不一致');
  return remove;
});
const prepare = vi.fn(async () => ({
  backup,
  floors: 4,
  branches: 2,
  images: 2,
  storedImages: 1,
  appearances: 3,
  verify,
}));
let page: VueWrapper;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  vi.spyOn(FloorStore.prototype, 'prepareRemoval').mockImplementation(prepare);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL() {
        return 'blob:合成备份';
      }
      static override revokeObjectURL() {}
    },
  );
  page = mount(TurnSaveRemoval, {
    props: { saveId, disabled: false },
    global: {
      plugins: [createPinia()],
      stubs: {
        AppModal: { template: '<section><slot /><slot name="footer" /></section>' },
      },
    },
  });
});

afterEach(() => {
  page.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function button(label: string) {
  const choice = page.findAll('button').find((item) => item.text() === label);
  if (!choice) throw new Error('按钮不存在 ' + label);
  return choice;
}

async function click(label: string) {
  await button(label).trigger('click');
  await flushPromises();
}

async function selectFile(text: string) {
  const picker = page.get('input[type="file"]');
  Object.defineProperty(picker.element, 'files', {
    configurable: true,
    value: [{ text: async () => text }],
  });
  await picker.trigger('change');
  await flushPromises();
}

it('非当前档只读预检，下载后需读回正确的文件并另行确认删除', async () => {
  await click('删除存档');
  expect(prepare).toHaveBeenCalledWith(saveId);
  expect(page.text()).toContain('4 楼，共 2 条分支');
  expect(page.text()).toContain('2 条插画记录和 3 份角色外貌');
  expect(page.text()).toContain('1 张图片文件将永久删除');
  expect(page.text()).toContain('场景描述和提示词');
  expect(button('导出本存档插画 ZIP').exists()).toBe(true);
  expect(page.find('input[type="file"]').exists()).toBe(false);
  await click('下载单档备份');
  expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
  await selectFile('其他文件');
  expect(page.get('[role="alert"]').text()).toContain('备份不一致');
  expect(button('确认删除').attributes('disabled')).toBeDefined();
  await selectFile(backup);
  expect(button('确认删除').attributes('disabled')).toBeUndefined();
  expect(remove).not.toHaveBeenCalled();
  expect(forgetFloorPlugins).not.toHaveBeenCalled();
  await click('确认删除');
  expect(remove).toHaveBeenCalledOnce();
  expect(forgetFloorPlugins).toHaveBeenCalledWith(saveId);
  expect(clearTurnSavePreference).toHaveBeenCalledWith(saveId);
  expect(page.emitted('removed')).toHaveLength(1);
  expect(page.find('section').exists()).toBe(false);
});

it('插画 ZIP 导出传入正在删除的档号，打包期间不能确认删除，ZIP 不替代 JSON 校验', async () => {
  let done!: (blob: Blob) => void;
  vi.mocked(floorImageZip).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  await click('删除存档');
  await click('下载单档备份');
  await selectFile(backup);
  await click('导出本存档插画 ZIP');
  await vi.waitFor(() => expect(floorImageZip).toHaveBeenCalledWith(saveId));
  expect(button('确认删除').attributes('disabled')).toBeDefined();
  done(new Blob(['模拟插画'], { type: 'application/zip' }));
  await flushPromises();
  expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(2);
  expect(button('确认删除').attributes('disabled')).toBeUndefined();
  expect(remove).not.toHaveBeenCalled();
});

it('当前档禁用操作，取消或中途切换活动档后丢弃先前校验', async () => {
  await page.setProps({ disabled: true });
  expect(button('删除存档').attributes('disabled')).toBeDefined();
  await page.setProps({ disabled: false });
  await click('删除存档');
  await click('下载单档备份');
  await selectFile(backup);
  await page.setProps({ disabled: true });
  expect(page.find('section').exists()).toBe(false);
  await page.setProps({ disabled: false });
  await click('删除存档');
  expect(button('确认删除').attributes('disabled')).toBeDefined();
  await click('保留存档');
  expect(remove).not.toHaveBeenCalled();
});

it('未处理草稿阻止下载和删除，确认期间的版本冲突也不触发目录移除', async () => {
  prepare.mockRejectedValueOnce(new Error('请先处理草稿'));
  await click('删除存档');
  expect(page.get('[role="alert"]').text()).toContain('请先处理草稿');
  expect(page.text()).not.toContain('下载单档备份');
  await click('保留存档');
  await click('删除存档');
  await click('下载单档备份');
  await selectFile(backup);
  remove.mockRejectedValueOnce(new Error('存档已变化'));
  await click('确认删除');
  expect(page.get('[role="alert"]').text()).toContain('存档已变化');
  expect(page.emitted('removed')).toBeUndefined();
  expect(button('确认删除').attributes('disabled')).toBeDefined();
});
