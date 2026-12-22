import type { PlotChapterOutput, PlotEvent } from '../types/types';

/** 大纲转成章节和关键事件。调用者决定新建标识或沿用确定的楼层标识。 */
export function outlineToEvents(
  chapters: PlotChapterOutput[],
  saveId: string,
  makeId: () => string = () => crypto.randomUUID(),
  now = Date.now(),
): PlotEvent[] {
  const events: PlotEvent[] = [];

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];

    const chapterEvent: PlotEvent = {
      id: makeId(),
      saveId,
      title: ch.title,
      description: ch.summary.slice(0, 500),
      status: 'pending',
      childrenIds: [],
      order: i * 10,
      relatedCharacterIds: [],
      worldLineChanged: false,
      visibility: 'hidden',
      chapterTitle: ch.title,
      ...(ch.npcAgendas ? { npcAgendas: ch.npcAgendas } : {}),
      ...(ch.ifAbsent ? { ifAbsent: ch.ifAbsent } : {}),
      depth: 0,
      createdAt: now,
      updatedAt: now,
    };
    events.push(chapterEvent);

    for (let j = 0; j < ch.keyEvents.length; j++) {
      const ke = ch.keyEvents[j];
      const keyEvent: PlotEvent = {
        id: makeId(),
        saveId,
        title: ke.title,
        description: ke.description.slice(0, 500),
        status: 'pending',
        triggerCondition: ke.triggerHint,
        completeCondition: ke.completeHint,
        failCondition: ke.failHint,
        timeWindow: ke.timeWindow,
        childrenIds: [],
        parentId: chapterEvent.id,
        order: j * 10,
        relatedCharacterIds: [],
        worldLineChanged: false,
        visibility: 'hidden',
        chapterTitle: ch.title,
        depth: 1,
        createdAt: now,
        updatedAt: now,
      };
      chapterEvent.childrenIds.push(keyEvent.id);
      events.push(keyEvent);
    }
  }

  return events;
}
