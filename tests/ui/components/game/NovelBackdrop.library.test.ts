/** @vitest-environment jsdom */
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { nextTick } from 'vue';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { backgroundRevision, loadBackgroundBlob } from '@ui/lib/background-library';
import NovelBackdrop from '@ui/components/game/NovelBackdrop.vue';
import { makePrivatePack } from '../../../helpers/pack-auth-fixture';

vi.mock('@ui/lib/background-library', async () => ({
  loadBackgroundBlob: vi.fn(),
  backgroundRevision: (await import('vue')).shallowRef(0),
}));
const city = {
  id: 'city',
  tag: '古城',
  code: '001',
  group: '地标',
  portraitX: 44,
  daylight: true,
  bytes: 38,
  width: 1,
  height: 1,
  sha256: 'a'.repeat(64),
  locationPaths: ['古城'],
};
const castle = {
  ...city,
  id: 'castle',
  tag: '金冠高地',
  code: '002',
  sha256: 'b'.repeat(64),
  locationPaths: ['古城-高地', '高地'],
};
const load = vi.mocked(loadBackgroundBlob);
const revoke = vi.fn();
let n = 0;
function stage() {
  return mount(NovelBackdrop, {
    props: { location: '古城', speaker: '', showPortrait: false },
    global: { plugins: [createPinia()] },
  });
}
enableAutoUnmount(afterEach);
beforeEach(() => {
  n = 0;
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL() {
        return 'blob:img-' + ++n;
      }
      static override revokeObjectURL = revoke;
    },
  );
  installRuntimePack(
    { ...makePrivatePack(), novelBackgroundFormat: 2, novelBackgrounds: [city, castle] },
    false,
  );
});
afterEach(() => {
  installRuntimePack(undefined, false);
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
describe('独立背景舞台', () => {
  it('缺失地标在短地名下复用上级的已解码画面，补装后重读，锁定时释放', async () => {
    load.mockImplementation(async (hash) => (hash === city.sha256 ? new Blob() : undefined));
    const wrapper = stage();
    await flushPromises();
    const img = wrapper.get('img');
    await img.trigger('load');
    await wrapper.setProps({ location: '高地' });
    await flushPromises();
    expect(wrapper.get('img').element).toBe(img.element);
    expect(wrapper.get('img').classes()).toContain('ready');
    expect(load).toHaveBeenCalledWith(castle.sha256);
    load.mockResolvedValue(new Blob());
    backgroundRevision.value++;
    await flushPromises();
    expect(wrapper.classes()).toContain('castle');
    expect(wrapper.get('img').attributes('src')).toBe('blob:img-2');
    expect(revoke).toHaveBeenCalledWith('blob:img-1');
    installRuntimePack(undefined, true);
    await nextTick();
    expect(wrapper.find('img').exists()).toBe(false);
    expect(revoke).toHaveBeenCalledWith('blob:img-2');
  });
  it('导入时同一哈希尚在读取，旧请求不干扰新库', async () => {
    let resolve!: (blob: Blob) => void;
    load
      .mockImplementationOnce(
        () =>
          new Promise<Blob>((r) => {
            resolve = r;
          }),
      )
      .mockResolvedValue(new Blob());
    const wrapper = stage();
    backgroundRevision.value++;
    await flushPromises();
    expect(load).toHaveBeenCalledTimes(2);
    expect(wrapper.get('img').attributes('src')).toBe('blob:img-1');
    resolve(new Blob());
    await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:img-1');
    expect(revoke).toHaveBeenCalledWith('blob:img-2');
  });
  it('无图时保持默认舞台，预读只取下一页的有效编号', async () => {
    load.mockResolvedValue(undefined);
    const wrapper = stage();
    await flushPromises();
    expect(wrapper.classes()).toContain('neutral');
    await wrapper.setProps({ nextBackgroundTag: 'https://example.org' });
    expect(load).toHaveBeenCalledTimes(1);
    await wrapper.setProps({ nextBackgroundTag: '002' });
    expect(load).toHaveBeenLastCalledWith(castle.sha256);
  });
});
