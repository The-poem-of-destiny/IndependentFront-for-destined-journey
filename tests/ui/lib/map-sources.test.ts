// 在没有 window 的环境里验证，避免万象主题因读取图源而引入 OpenSeadragon。
import { describe, expect, it } from 'vitest';
import { resolveMapSources } from '../../../src/ui/lib/map-sources';

describe('resolveMapSources', () => {
  it('注册表未加载（undefined）→ 空列表', () => {
    expect(resolveMapSources(undefined)).toEqual([]);
  });

  it('没有 mapSources 字段 → 空列表（公开仓默认态）', () => {
    expect(resolveMapSources({ appName: '演示' })).toEqual([]);
  });

  it('mapSources 不是数组 → 空列表，不抛', () => {
    expect(resolveMapSources({ mapSources: 'https://example.invalid/map.webp' })).toEqual([]);
  });

  it('逐项校验：坏项跳过，好项保留（不是一颗老鼠屎坏一锅）', () => {
    const out = resolveMapSources({
      mapSources: [
        { key: 'small', name: '高清地图', url: '/data/content/map-small.webp' },
        null,
        { key: '', name: '没有 key', url: '/x.webp' },
        { key: 'no-url', name: '没有地址' },
        { key: 'large', name: '超清地图', url: '/data/content/map-large.webp' },
      ],
    });
    expect(out).toEqual([
      { key: 'small', name: '高清地图', url: '/data/content/map-small.webp' },
      { key: 'large', name: '超清地图', url: '/data/content/map-large.webp' },
    ]);
  });

  it('缺 name 时回落成 key —— 按钮上不许出现空白文字', () => {
    expect(resolveMapSources({ mapSources: [{ key: 'small', url: '/m.webp' }] })).toEqual([
      { key: 'small', name: 'small', url: '/m.webp' },
    ]);
  });
});
