import { effectScope, nextTick, reactive, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { remoteAssetSlotKey } from '@ui/lib/remote-asset-sync';
import { useTurnPortrait } from '@ui/lib/turn-visual-profile';

const settings = reactive({ remoteAssetsEnabled: true, remoteAssetTombstones: [] as string[] });
vi.mock('@ui/stores/settings-store', () => ({ useSettingsStore: () => ({ settings }) }));
const address = 'https://images.example.org/portrait.webp';
function ok() {
  return new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/webp' } });
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  settings.remoteAssetsEnabled = true;
  settings.remoteAssetTombstones = [];
});
describe('原卡临时立绘', () => {
  it('下载成功但媒体解码失败时，切换备用图，耗尽后停止请求', async () => {
    const scope = effectScope();
    const request = vi.fn(async () => ok());
    vi.stubGlobal('fetch', request);
    vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:bad')
      .mockReturnValueOnce('blob:next');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    try {
      const portrait = scope.run(() =>
        useTurnPortrait(
          () => ({ portraitUrls: [address, address + '?next'] }),
          () => '甲',
          () => true,
        ),
      )!;
      await vi.waitFor(() => expect(portrait.url.value).toBe('blob:bad'));
      portrait.retry();
      await vi.waitFor(() => expect(portrait.url.value).toBe('blob:next'));
      expect(revoke).toHaveBeenCalledWith('blob:bad');
      portrait.retry();
      await nextTick();
      expect(portrait.url.value).toBeNull();
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      scope.stop();
    }
  });
  it('本地优先，遵守同步开关、用户删除和网络地址限制，重复投影不下载第二次', async () => {
    const scope = effectScope();
    const needed = ref(false);
    const source = ref({ portraitUrls: [address] });
    const fetchMock = vi.fn(async () => ok());
    vi.stubGlobal('fetch', fetchMock);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:portrait');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    try {
      const { url } = scope.run(() =>
        useTurnPortrait(
          () => source.value,
          () => '甲',
          () => needed.value,
        ),
      )!;
      settings.remoteAssetsEnabled = false;
      needed.value = true;
      await nextTick();
      settings.remoteAssetTombstones = [remoteAssetSlotKey('甲', '立绘')];
      settings.remoteAssetsEnabled = true;
      await nextTick();
      settings.remoteAssetTombstones = [];
      source.value = {
        portraitUrls: [
          'https://localhost/a',
          'http://127.0.0.1/a',
          'https://a:p@public.example/a',
          'data:image/webp;base64,AA==',
        ],
      };
      await nextTick();
      expect(fetchMock).not.toHaveBeenCalled();
      source.value = { portraitUrls: [address] };
      await vi.waitFor(() => expect(url.value).toBe('blob:portrait'));
      expect(fetchMock).toHaveBeenCalledWith(
        address,
        expect.objectContaining({
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
        }),
      );
      source.value = { portraitUrls: [address] };
      await nextTick();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledOnce();
      needed.value = false;
      await nextTick();
      expect(url.value).toBeNull();
      expect(revoke).toHaveBeenCalledWith('blob:portrait');
    } finally {
      scope.stop();
    }
  });
  it('同一来源只占一个下载位，先离开的一方不撤销其他立绘，排队离场不再请求', async () => {
    let finish!: () => void;
    const open = new Promise<void>((done) => {
      finish = done;
    });
    const fetchMock = vi.fn(async () => {
      await open;
      return ok();
    });
    vi.stubGlobal('fetch', fetchMock);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:shared');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const viewers = [0, 0, 1, 2, 3, 4, 5].map((i) => {
      const scope = effectScope();
      const portrait = scope.run(() =>
        useTurnPortrait(
          () => ({ portraitUrls: [address + '?id=' + i] }),
          () => '旅客',
          () => true,
        ),
      )!;
      return { scope, portrait };
    });
    try {
      expect(fetchMock).toHaveBeenCalledTimes(4);
      viewers[6].scope.stop();
      finish();
      await vi.waitFor(() => expect(viewers[5].portrait.url.value).toBe('blob:shared'));
      expect(fetchMock).toHaveBeenCalledTimes(5);
      expect(create).toHaveBeenCalledTimes(5);
      viewers[0].scope.stop();
      expect(revoke).not.toHaveBeenCalled();
      expect(viewers[1].portrait.url.value).toBe('blob:shared');
      viewers[1].scope.stop();
      expect(revoke).toHaveBeenCalledOnce();
    } finally {
      finish();
      viewers.forEach((v) => v.scope.stop());
    }
  });
  it('离开角色时中止未完成的请求，不保留过期图像', async () => {
    const scope = effectScope();
    let resolve!: (value: Response) => void;
    const response = new Promise<Response>((done) => {
      resolve = done;
    });
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => response);
    vi.stubGlobal('fetch', fetchMock);
    const create = vi.spyOn(URL, 'createObjectURL');
    scope.run(() =>
      useTurnPortrait(
        () => ({ portraitUrls: [address] }),
        () => '甲',
        () => true,
      ),
    );
    const signal = fetchMock.mock.calls[0][1].signal!;
    scope.stop();
    expect(signal.aborted).toBe(true);
    resolve(ok());
    await new Promise((done) => setTimeout(done, 0));
    expect(create).not.toHaveBeenCalled();
  });
});
