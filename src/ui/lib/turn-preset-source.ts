import { isTurnPresetCatalog } from '@engine/content/content-source';
import { getActivePackPayload, isProtectedContentInstalled } from '@engine/content/pack-runtime';
import type { TurnPresetCatalog } from '@engine/types/types-content';
import { useContentStore } from '../stores/content-store';

function copyCatalog(value: unknown): TurnPresetCatalog | undefined {
  if (value === undefined) return undefined;
  if (!isTurnPresetCatalog(value)) throw new Error('原卡预设目录损坏，请检查默认项和条目顺序');
  // 已安装的旧包可能同时列出旧版 Prime。只改变读到的目录，不改包、个人导入或存档。
  const items = value.items.filter((item) => item.id !== 'prime-1.18s');
  if (!items.length) throw new Error('此包仅提供已停用的旧版预设，请更新至含 Prime 2.4.2 的内容包');
  const defaultId = items.some((item) => item.id === value.defaultId)
    ? value.defaultId
    : (items.find((item) => item.id === 'prime-2.4.2') ?? items[0]).id;
  return structuredClone({ defaultId, items });
}

/** 只读当前内容源，受保护的原始预设不得另写入旧预设库或常规应用备份。 */
export async function loadTurnPresets() {
  const store = useContentStore();
  if (!(await store.ensurePackLeaseActive())) throw new Error('请先在内容包设置中解锁当前内容包');
  const active = () => {
    const pack = getActivePackPayload();
    if (pack) return pack;
    if (isProtectedContentInstalled() || store.activePackId)
      throw new Error('当前内容包未解锁，暂时无法加载原卡预设');
    if (store.leaseError) throw new Error('读取内容包失败，请在设置中检查内容来源');
    return undefined;
  };
  function snapshot(pack: ReturnType<typeof active>, source?: unknown) {
    const protectedPack = isProtectedContentInstalled();
    return {
      source: copyCatalog(pack ? pack.turnPresets : source),
      scope: pack?.packId ?? 'local-overlay',
      protectedPack,
      ensureCurrent() {
        if (getActivePackPayload() !== pack || protectedPack !== isProtectedContentInstalled())
          throw new Error('内容包已切换或锁定，请重新读取预设');
      },
    };
  }
  const pack = active();
  // 旧包没有本节时不能借用另一份包的默认项。安装、卸载和锁定均由现有运行态管理。
  if (pack) return snapshot(pack);
  if (import.meta.env.DEV) {
    const response = await fetch('/data/defaults/turn-presets.json', { cache: 'no-store' });
    if (
      response.status === 404 ||
      (response.ok && response.headers.get('content-type')?.includes('text/html'))
    )
      return snapshot(active());
    if (!response.ok) throw new Error('无法读取本机原卡预设目录');
    const local: unknown = await response.json();
    // 等待本机文件时若刚好装入了新包，继续按新包处理。
    return snapshot(active(), local);
  }
  return snapshot(undefined);
}
