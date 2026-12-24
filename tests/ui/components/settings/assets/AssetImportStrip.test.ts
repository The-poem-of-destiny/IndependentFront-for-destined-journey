// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import AssetImportStrip from '../../../../../src/ui/components/settings/assets/AssetImportStrip.vue';

const exportZip = vi.hoisted(() => vi.fn());
vi.mock('../../../../../src/ui/stores/asset-store', () => ({
  useAssetStore: () => ({ exportZip, getStorageEstimate: async () => null }),
}));

function openStrip() {
  const downloads: string[] = [];
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:测试', revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
  const wrapper = mount(AssetImportStrip);
  const click = async (label: string) => {
    const button = wrapper.findAll('button').find((el) => el.text() === label);
    expect(button, label).toBeDefined();
    await button!.trigger('click');
    await flushPromises();
  };
  return { wrapper, click, downloads };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  exportZip.mockReset();
});

describe('素材包下载', () => {
  it('读取失败后须显式选择部分导出，下载前可查看不完整归档和超限原件', async () => {
    const item = { filename: '素材_不完整.zip', blob: new Blob() };
    exportZip
      .mockResolvedValueOnce({
        parts: [],
        originals: [],
        failed: 1,
        canExportPartial: true,
        message: '音轨库读取失败',
      })
      .mockResolvedValueOnce({
        ...item,
        parts: [item],
        originals: [{ filename: '大图.png', blob: new Blob() }],
        failed: 2,
        message: '导出不完整',
      });
    const { wrapper, click, downloads } = openStrip();
    await click('导出素材包');
    expect(exportZip).toHaveBeenNthCalledWith(1, false);
    expect(wrapper.text()).toContain('音轨库读取失败');
    await click('仅导出可读取的库');
    expect(exportZip).toHaveBeenNthCalledWith(2, true);
    expect(downloads).toEqual([]);
    await click('保存 素材_不完整.zip');
    await click('另存原件 大图.png');
    expect(downloads).toEqual(['素材_不完整.zip', '大图.png']);
    await click('关闭');
    expect(wrapper.text()).not.toContain('导出不完整');
    wrapper.unmount();
  });

  it('完整单包直接下载，拆包后分别选择保存', async () => {
    const item = { filename: '素材.zip', blob: new Blob() };
    exportZip
      .mockResolvedValueOnce({ ...item, parts: [item], originals: [], message: '已导出' })
      .mockResolvedValueOnce({
        parts: ['1.zip', '2.zip'].map((filename) => ({ filename, blob: new Blob() })),
        originals: [],
        message: '已分包',
      });
    const { wrapper, click, downloads } = openStrip();
    await click('导出素材包');
    await click('导出素材包');
    expect(downloads).toEqual(['素材.zip']);
    await click('保存 2.zip');
    await click('保存 1.zip');
    expect(downloads).toEqual(['素材.zip', '2.zip', '1.zip']);
    wrapper.unmount();
  });
});
