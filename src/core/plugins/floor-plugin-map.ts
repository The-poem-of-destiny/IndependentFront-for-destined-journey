import { findTileByName } from '../map/map-index';
import { getMapIndex, getMapPack } from '../map/map-runtime';
import {
  applyBuildingAdd,
  applyBuildingUpdate,
  applyDevProgressDelta,
  applyMainBuildingUpdate,
  applyTileStatusAdd,
  applyTileStatusRemove,
  recordTileHistory,
  seedTileFacts,
} from '../map/map-dynamics';
import { row, safeKey, type Row } from '../turn/actions/shared';
import type { StatePatch } from '../types/types';
import type { BuildingRecord, TileFactsEntry, TileStatusEffect } from '../types/types-map';

/** 地块事实属于当前分支。只允许改已解析的地块，不接受路径或整包替换。 */
export function applyFloorTile(meta: Row, patch: StatePatch, day: number) {
  const data = row(patch.value);
  const index = getMapIndex();
  const id = findTileByName(index, String(data.tile));
  const tile = id === null ? undefined : index.tileById.get(id);
  if (!tile || !safeKey(tile.name)) throw new Error('没有匹配地块');
  const tiles = row(row(meta.mapFacts).tiles);
  const current = (tiles[tile.name] as TileFactsEntry | undefined) ?? seedTileFacts(tile, day);
  let next: TileFactsEntry | undefined | null;
  const { name, description, ownerFlavor, playerOwned, income } = data;
  const change: Partial<BuildingRecord> = {
    ...(typeof description === 'string' ? { description } : {}),
    ...(typeof ownerFlavor === 'string' ? { ownerFlavor } : {}),
    ...(typeof playerOwned === 'boolean' ? { playerOwned } : {}),
    ...(income
      ? { income: { amount: Number(row(income).amount), periodDays: 30, anchorDay: day } }
      : {}),
  };
  switch (patch.op) {
    case 'tile_status_add':
      next = applyTileStatusAdd(current, {
        title: String(data.title),
        description: String(description ?? ''),
        appliedAtDay: day,
        durationDays: Number(data.durationDays ?? -1),
        effects: (data.effects ?? []) as TileStatusEffect[],
      });
      break;
    case 'tile_status_remove':
      next = applyTileStatusRemove(current, String(data.title));
      break;
    case 'tile_history_note':
      next = recordTileHistory(current, { kind: 'note', day, text: String(data.text) });
      break;
    case 'tile_dev_progress_add':
      next = applyDevProgressDelta(current, tile, Number(data.amount), day)?.entry;
      break;
    case 'tile_building_add': {
      const added = applyBuildingAdd(current, tile, { name: String(name), ...change }, day);
      if (added.ok) next = added.entry;
      break;
    }
    case 'tile_building_update':
      next = data.main
        ? applyMainBuildingUpdate(
            current,
            tile,
            { ...change, ...(typeof name === 'string' ? { name } : {}) },
            day,
            { mainBuildingNames: getMapPack().mainBuildingNames },
          )
        : applyBuildingUpdate(current, String(name), change, day);
      break;
  }
  if (!next) throw new Error('未能应用地块变更');
  meta.mapFacts = { tiles: { ...tiles, [tile.name]: next } };
}
