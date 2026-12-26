import { readFileSync } from 'node:fs';
import Dexie from 'dexie';
import { expect, it } from 'vitest';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { loadReferenceRules } from '@ui/lib/turn-rules';
import { openReference, replay } from '@engine/turn/replay';
import { rulePrompts } from '@engine/turn/rule-prompts';
import { FloorStore } from '@engine/turn/floor-store';
import { exportFloorBackup } from '@engine/turn/floor-backup';

const file = process.env.POEM_PACK_FILE;
it.skipIf(!file)('授权包楼层仅保存事件标识，恢复后能重建升级提示且下一次提交时消费', async () => {
  const pack = JSON.parse(readFileSync(file!, 'utf8'));
  if (!pack.turnPresets?.runtime) return;
  const name = 'test-prompts-' + crypto.randomUUID();
  const store = new FloorStore(name);
  try {
    installRuntimePack(pack, true);
    const rules = await loadReferenceRules();
    const base = openReference(rules).data;
    expect(base.runtime.protectedContent).toBe(true);
    const raw =
      '正文<UpdateVariable><JSONPatch>[{"op":"delta","path":"/主角/累计经验值","value":120}]</JSONPatch></UpdateVariable>';
    const level = replay(rules, base, '行动', raw, 1);
    const prompts = rulePrompts(rules, level);
    expect(prompts.some((item) => item.id === '等级提升')).toBe(true);
    await store.start('升级档', base);
    const { head } = (await store.read('升级档'))!;
    await store.commit('升级档', head, head.headId, '升级', level);
    const backup = await exportFloorBackup(store, '升级档');
    const restored = await store.restore(backup);
    const current = (await store.read(restored))!.floor.data;
    expect(current.runtime.prompts).toEqual(prompts.map(({ id }) => ({ id })));
    expect(rulePrompts(rules, current)).toEqual(prompts);
    const next = replay(
      rules,
      current,
      '继续',
      '正文<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
      2,
    );
    expect(rulePrompts(rules, next).some((item) => item.id === '等级提升')).toBe(false);
  } finally {
    installRuntimePack(undefined, false);
    store.close();
    await Dexie.delete(name);
  }
});
