import { resolve } from 'node:path';
import { normalizePath } from 'vite';
import { reference } from './reference.mjs';

/** 仅供本机原卡开发入口和隔离回放使用。 */
export function pinnedCard(options) {
  const { moduleSource } = reference(options);
  // Vite 通过正斜杠判断模块是否在 root 内。Windows 盘符路径不能作为浏览器 URL 回传。
  const url = '/scripts/turn-lab/virtual-reference.mjs';
  const id = normalizePath(resolve('.' + url));
  const binding = normalizePath(resolve('src/ui/lib/turn-rules.ts'));
  return {
    name: 'pinned-turn-reference',
    enforce: 'pre',
    resolveId(source) {
      if (source === 'virtual:turn-reference' || source === url || source === id) return id;
    },
    load(source) {
      const file = normalizePath(source);
      if (file === id) return moduleSource;
      if (file === binding)
        return [
          "import { referenceRules } from '/scripts/turn-lab/adapter.mjs';",
          'export { referenceRules };',
          'export async function loadReferenceRules() { return referenceRules; }',
        ].join('\n');
    },
  };
}
