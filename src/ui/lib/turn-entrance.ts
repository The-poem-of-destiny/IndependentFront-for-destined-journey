import type { InjectionKey } from 'vue';
import type { TurnVisualProfile } from '@engine/turn/visual-profile';
import type { TurnCharacterCard } from './turn-character-card';

export type EntranceTab = 'profile' | 'status' | 'equipment' | 'skills' | 'bag';

export interface EntranceSelection {
  card: TurnCharacterCard;
  tab: EntranceTab;
  chronicleEnd?: number;
  profile?: TurnVisualProfile;
}

/** 逐节推进的临时投影。只影响左侧人物列表，不写入关系列表。 */
export interface SceneCast {
  pending: ReadonlySet<string>;
  arrivals: ReadonlyMap<string, EntranceSelection>;
}

/** 查看器挂在滚动区外，生成草稿交接给正式楼时不用关掉玩家正在看的资料。 */
export const turnEntranceKey: InjectionKey<{
  profileFor: (id: string | undefined, name: string) => TurnVisualProfile | undefined;
  arrive?: (card: TurnCharacterCard, messageId: string | undefined, play: boolean) => void;
  open: (selection: EntranceSelection) => void;
}> = Symbol('turn-entrance');
