import { toRaw } from 'vue';
import { authorChronicle, turnChronicle } from '@engine/character/character-chronicle';
import { parseCharacterUpdates } from '@engine/character/character-updates';
import { floorResponseMetadata } from '@engine/turn/settle';
import type { CharacterState } from '@engine/types/types';
import type { CharacterChronicleEntry } from '@engine/types/types-character';
import type { FloorUI } from './floor-ui';
import { splitSceneImageSegments } from '@engine/image/image-segments';
import { floorStory } from './turn-chat';
import { splitTurnNarrative } from './turn-narrative';
import { turnScene } from './turn-overview';

export type ChronicleRow = CharacterChronicleEntry & { excerpt?: boolean };

/** 只从当前父链取经历。优先读明确的角色更新，没有更新协议时保留实际出场段落，不代模型评分。 */
export async function floorChronicle(
  floor: FloorUI,
  character: CharacterState,
  filter: (text: string) => string,
  cancelled: () => boolean,
  beforeIndex = Infinity,
) {
  const entries: ChronicleRow[] = authorChronicle(toRaw(character));
  const names = [character.name, ...(character.aliases ?? [])].filter(Boolean);
  for (const [index, message] of (floor.view?.history ?? []).entries()) {
    if (index >= beforeIndex || cancelled()) break;
    if (message.kind === 'local') continue;
    const parsed = parseCharacterUpdates(
      floorResponseMetadata(message.data.raw, 'character_updates'),
    );
    const update = parsed.updates.find((u) => u.name === character.name);
    // 新协议明确声明本轮无经历时，不再把单纯提及姓名的句子算作角色亲历。
    if (parsed.present && !parsed.warnings.length && !update?.chronicle.length) continue;
    const body = splitSceneImageSegments(floorStory(filter(message.data.text)).content)
      .map((part) => (part.kind === 'text' ? part.text : ''))
      .join('');
    const sourceText = splitTurnNarrative(body)
      .filter((part) => part.kind === 'story')
      .map((part) => part.text)
      .join('\n');
    const excerpt = sourceText
      .split(/\n+/)
      .find((line) => names.some((name) => line.includes(name)))
      ?.trim();
    if (!update?.chronicle.length && !excerpt) continue;
    const snapshot =
      message.id === floor.floorId ? floor.active : await floor.readFloor(message.id);
    if (cancelled()) break;
    const scene = snapshot && turnScene(snapshot.data, filter);
    const rows = turnChronicle({
      character,
      source: { sourceTurnKey: message.id, sourceMessageIds: [message.id] },
      sourceText,
      gameTime: scene?.time ?? null,
      createdAt: index,
      update: update?.chronicle.length
        ? update
        : {
            name: character.name,
            profile_changes: {},
            chronicle: [
              {
                title: `第 ${index} 楼 · ${scene?.location || message.presentation?.location || '旅程片段'}`,
                summary: excerpt!,
                location: scene?.location || message.presentation?.location,
                time: { kind: 'this_turn' },
                importance: 0,
              },
            ],
          },
    });
    entries.push(...rows.map((entry) => ({ ...entry, excerpt: !update?.chronicle.length })));
  }
  return entries;
}
