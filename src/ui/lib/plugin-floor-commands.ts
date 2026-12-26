import { evaluatePluginExpect } from '@engine/plugins/plugin-commands';
import { applyFloorPluginPatch } from '@engine/plugins/floor-plugin-commands';
import type { PluginProjectionInput } from '@engine/plugins/plugin-projection';
import { toEpochMinutes } from '@engine/time/time-system';
import type { PluginRecord, PluginResult } from '@engine/types/types-plugin';
import type { FloorUI } from './floor-ui';
import type { PluginHostStateManager } from './plugin-host';

/** 一次授权命令批对应一次编辑。条件失败或中途任一条出错时丢弃完整副本。 */
export function floorPluginCommands(
  floor: FloorUI,
  record: PluginRecord,
  project: () => PluginProjectionInput,
  authorized: () => boolean,
): PluginHostStateManager {
  return {
    async commitPluginCommand(input) {
      const { saveId, pluginId, patches, expect, commandIndexOfPatch } = input;
      const floorId = floor.floorId;
      const allowed = input.isAllowed();
      if (allowed !== 'ok') return { ok: false, code: allowed, message: '当前不能写入' };
      if (floor.blocked)
        return { ok: false, code: 'BUSY', message: '请先处理当前草稿或结束当前操作' };
      if (!authorized() || pluginId !== record.id || saveId !== floor.saveId)
        return { ok: false, code: 'DENIED', message: '插件授权已失效' };
      let failure: PluginResult = { ok: false, code: 'INVALID', message: '插件命令未能保存' };
      try {
        await floor.edit('插件操作 · ' + record.manifest.name, (draft) => {
          if (!authorized() || floor.saveId !== saveId || floor.floorId !== floorId)
            throw new Error('存档或授权已变更');
          const { profile, characters } = project();
          const check = evaluatePluginExpect(expect, { profile, characters: [...characters] });
          if (!check.ok) {
            failure = {
              ok: false,
              code: 'PRECONDITION_FAILED',
              message: '前置条件未满足',
              index: check.index,
            };
            throw new Error('前置条件未满足');
          }
          for (const [index, patch] of patches.entries()) {
            failure = {
              ok: false,
              code: 'INVALID',
              message: '命令无法应用',
              index: commandIndexOfPatch?.[index] ?? index,
            };
            applyFloorPluginPatch(
              draft,
              patch,
              saveId,
              floor.creation,
              Math.floor(toEpochMinutes(profile.gameTime) / 1440),
            );
          }
        });
        return { ok: true };
      } catch {
        return failure;
      }
    },
    // 本地楼已包含完整快照，不能触碰旧存档的快照方法。
    amendCurrentTurnSnapshot: () => Promise.resolve(),
  };
}
