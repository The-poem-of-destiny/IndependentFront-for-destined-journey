/** 地图面板和万象主题共用的图源声明。读取声明不需要加载地图查看器。 */
export interface MapSourceConfig {
  /** 源标识（历史上是 'small' / 'large'，现由内容供给，任意字符串） */
  key: string;
  name: string;
  url: string;
}

/**
 * 从注册表 `branding` 面解析地图图源（D23）。
 *
 * 🔴 **公开仓默认空**：原来这里硬编码着两条 `i.ibb.co` 热链（第三方图床，既是外部资源
 * 也是世界内容），已删。图源改由内容包的 `branding.mapSources` 供给；没有内容包时返回
 * 空数组，MapPanel 渲染空态而不是去连一个不存在的地址。
 *
 * 形状容错：`branding` 是注册表的 `unknown` 面，可能是 undefined / 任意 JSON。
 * 逐项校验三个字符串字段，坏项跳过而不是整份丢弃。
 */
export function resolveMapSources(branding: unknown): MapSourceConfig[] {
  if (!branding || typeof branding !== 'object') return [];
  const raw = (branding as { mapSources?: unknown }).mapSources;
  if (!Array.isArray(raw)) return [];
  const out: MapSourceConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { key, name, url } = item as Record<string, unknown>;
    if (typeof key !== 'string' || !key) continue;
    if (typeof url !== 'string' || !url) continue;
    out.push({ key, name: typeof name === 'string' && name ? name : key, url });
  }
  return out;
}
