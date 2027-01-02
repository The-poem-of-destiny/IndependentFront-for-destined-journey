import { computed, shallowRef } from 'vue';
import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@engine/types/types';
import { useNovelCast } from '@ui/composables/useNovelCast';
import { entranceCards } from '@ui/composables/useTurnEntrances';
import { cardCharacter, parseTurnCharacterCard } from '@ui/lib/turn-character-card';

function person(name: string, present = true) {
  return { ...cardCharacter(parseTurnCharacterCard('姓名：' + name)!), present };
}

function fixture() {
  const handoffId = shallowRef<string>();
  const speaker = shallowRef('');
  const read = shallowRef(false);
  const bella = person('贝拉・黑森');
  const player = { ...person('莉亚'), type: 'player' as const };
  const roster = shallowRef([player, person('莉亚・黑森'), person('西蒙', false), bella]);
  const text = '<char_info>姓名：贝拉・黑森</char_info>';
  const story = (id: string, content: string) =>
    ({ id, role: 'assistant', timestamp: 0, content }) as ChatMessage;
  const messages = computed(() => [
    story('parent', '序章。'),
    ...(handoffId.value ? [story('new', text)] : []),
  ]);
  const book = {
    source: { id: 'draft', draft: true },
    get page() {
      return { portrait: speaker.value };
    },
    get readLines() {
      return [
        { speaker: speaker.value, entrances: read.value ? [...entranceCards(text).values()] : [] },
      ];
    },
  };
  const { cast, active } = useNovelCast({
    book,
    roster,
    handoffId,
    parent: () => 'parent',
    messages: () => messages.value,
    cardsOf: (msg) => entranceCards(msg.content),
  });
  return { cast, active, speaker, read, handoffId, roster };
}

describe('视觉小说的在场人物', () => {
  it('正式楼先于流式草稿收尾时，未读新人不能从任一名单提前看到', () => {
    const { cast, read, handoffId, roster } = fixture();
    handoffId.value = 'new';
    expect(cast.value.cards.map((member) => member.name)).toEqual(['莉亚・黑森']);
    expect(cast.value.absent.map((member) => member.name)).toEqual(['西蒙']);
    read.value = true;
    expect(cast.value.cards.map((member) => member.name)).toEqual(['莉亚・黑森', '贝拉・黑森']);
    roster.value = roster.value.map((member) =>
      member.name === '贝拉・黑森' ? { ...member, present: false } : member,
    );
    expect(cast.value.absent.map((member) => member.name)).toEqual(['西蒙', '贝拉・黑森']);
  });

  it('主角姓名优先于同名简称，重名时不猜测人物', () => {
    const { active, speaker, roster } = fixture();
    speaker.value = '莉亚';
    expect(active.value).toBeUndefined();
    speaker.value = '贝拉';
    expect(active.value?.name).toBe('贝拉・黑森');
    roster.value = [...roster.value, person('贝拉・费兰')];
    expect(active.value).toBeUndefined();
  });
});
