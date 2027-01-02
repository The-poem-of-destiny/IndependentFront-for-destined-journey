import { computed, effectScope, getCurrentInstance, type ComputedRef } from 'vue';
import { ASSET_TYPE_AVATAR_CHAIN } from '@engine/assets/asset-resolve';
import { characterAssetRows } from '@engine/character/character-definitions';
import { playerPortraitKey } from '@engine/turn/creation';
import type { AssetMetaRecord, AssetType } from '@engine/types/types';
import { useAssetStore } from '../stores/asset-store';
import { useGameStore } from '../stores/game-store';
import { useFloorUI, type FloorUI } from './floor-ui';

type Game = ReturnType<typeof useGameStore>;
type Portrait = { saveId: string; player: boolean; linked: ComputedRef<AssetMetaRecord[]> };
type Portraits = Map<string, Portrait | null>;

const byGame = new WeakMap<Game, ComputedRef<Portraits>>();

/** 楼层档只读根楼。旧版存档导入没有经过创建资料校验，换图前同样限制素材组名。 */
export function savePortraitKey(floor: FloorUI | undefined, game: Game) {
  if (floor) return floor.creation?.playerPortraitKey;
  const key = game.activeSave?.metadata?.playerPortraitKey;
  return key === undefined ? undefined : playerPortraitKey.safeParse(key).data;
}

/** 同屏台词共用本分支的可见名册。只在有台词时才解析该角色的显式关联。 */
function portraits(game: Game, library: ReturnType<typeof useAssetStore>) {
  const cached = byGame.get(game);
  if (cached) return cached;

  const build = () => {
    const index: Portraits = new Map();
    for (const character of game.characters) {
      const { name, saveId } = character;
      if (index.has(name)) {
        // 台词只提供姓名，主角与 NPC 同名时不猜身份。
        index.set(name, null);
        continue;
      }
      const linked = computed(() =>
        character.definition?.assets?.length
          ? characterAssetRows(character.definition, library.assets)
          : [],
      );
      index.set(name, { saveId, player: character.type === 'player', linked });
    }
    return index;
  };

  // 索引不应随着第一条台词离开屏幕而停止更新。
  const index = effectScope(true).run(() => computed(build)) ?? computed(build);
  byGame.set(game, index);
  return index;
}

export function useDialoguePortrait(
  name: () => string,
  types: readonly AssetType[] = ASSET_TYPE_AVATAR_CHAIN,
) {
  // 独立预览没有注入 Pinia 时只显示首字，不能借用另一个应用的活跃存档。
  const pinia = getCurrentInstance()?.proxy?.$pinia;
  if (!pinia) return computed(() => undefined);
  const game = useGameStore(pinia);
  const floor = useFloorUI();
  const library = useAssetStore(pinia);
  const index = portraits(game, library);
  const vnTypes = types.filter((type) => type.endsWith('vn'));
  return computed(() => {
    const saveId = floor ? floor.saveId : game.activeSaveId;
    if (!saveId || !name()) return undefined;
    const match = index.value.get(name());
    if (match?.saveId !== saveId) return undefined;
    const assetKey = match.player ? savePortraitKey(floor, game) : undefined;
    if (assetKey) return { saveId, assetKey, assetId: undefined };
    // 头像与舞台立绘共用身份和本地关联，按各自允许的类型取图。
    for (const type of types) {
      const hit = match.linked.value.find((row) => row.type === type);
      if (!hit) continue;
      // 原卡通常已关联普通画像。人物栏仍应优先使用玩家同名导入的 VN 主图。
      if (
        vnTypes.length &&
        !vnTypes.includes(type) &&
        library.assets.some(
          (row) => row.name === name() && !row.variant && vnTypes.includes(row.type),
        )
      )
        break;
      return { saveId, assetId: hit.id };
    }
    return { saveId, assetId: undefined };
  });
}
