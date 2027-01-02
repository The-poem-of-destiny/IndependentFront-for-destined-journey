import { describe, expect, it } from 'vitest';
import { isAnimatedAsset } from '@ui/lib/animated-asset';

describe('角色动态素材识别', () => {
  it.each(['image/gif', 'image/apng', 'video/mp4'])(
    '%s 直接保留原件，可用扩展名补充 MIME',
    async (type) => {
      expect(await isAnimatedAsset(new Blob([]), type)).toBe(true);
    },
  );
  it('按 WebP 扩展头的动画位区分静态透明与动画', async () => {
    const webp = (flag: number) =>
      new Blob(['RIFF0000WEBPVP8X', new Uint8Array([10, 0, 0, 0, flag])], { type: 'image/webp' });
    expect(await isAnimatedAsset(webp(0x10))).toBe(false);
    expect(await isAnimatedAsset(webp(0x12))).toBe(true);
  });
  it('PNG 按块跳过长元数据，只有图像数据之前的动画控制块算动图', async () => {
    const header = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const png = (first: string) =>
      new Blob(
        [
          header,
          new Uint8Array([0, 0, 16, 0]),
          'iTXt',
          'acTL',
          new Uint8Array(4096),
          new Uint8Array(4),
          first,
          'acTL',
        ],
        { type: 'image/png' },
      );
    expect(await isAnimatedAsset(png('acTL'))).toBe(true);
    expect(await isAnimatedAsset(png('IDAT'))).toBe(false);
  });
  it('AVIF 动画序列与静态图片分开', async () => {
    const avif = (brand: string) =>
      new Blob([new Uint8Array([0, 0, 0, 20]), 'ftypavif0000', brand], { type: 'image/avif' });
    expect(await isAnimatedAsset(avif('avis'))).toBe(true);
    expect(await isAnimatedAsset(avif('mif1'))).toBe(false);
  });
});
