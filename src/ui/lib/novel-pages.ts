import { DIALOGUE_CARD_RULE_ID, type BeautifierMatchSegment } from '@engine/story/beautifier';
import type { StoryBackground } from '@engine/story/story-backgrounds';
import type { BeautifierRule } from '@engine/types/types';
import { narrativeParts, type RenderPart, type WorkshopNarrative } from './narrative-parts';
import type { StagePlaybackView } from './stage-playback';
import type { TurnCharacterCard } from './turn-character-card';

export interface NovelSource {
  id: string;
  saveId: string;
  content: string;
  backgrounds?: readonly StoryBackground[];
  workshop?: WorkshopNarrative & { pages?: readonly BeautifierMatchSegment[] };
  depth: number;
  view: StagePlaybackView | null;
  draft: boolean;
  streaming: boolean;
  handoff: boolean;
}

export interface NovelLine {
  section: number;
  background?: StoryBackground;
  speaker: string;
  portrait: string;
  mood: string;
  text: string;
  // 初见随下一句一起揭晓，不占用对话栏。末尾只有角色时暂存，等待下一节。
  entrances?: readonly TurnCharacterCard[];
  entranceOnly?: boolean;
  rich?: Exclude<RenderPart, { kind: 'character' }>;
}

export interface NovelPage extends NovelLine {
  line: number;
  offset: number;
}

function speakerName(raw: string) {
  return raw.replace(/^[\s*]+|[\s*]+$/g, '');
}

/** 第三方规则的捕获组没有统一顺序。只用原匹配里明确署名的姓名，不读替换 HTML。 */
function signedSpeaker(source: string) {
  const tag = /^\s*<[\w:-]+(?=\s)[^>]*?\sname\s*=\s*(["'])([^"'<>]{1,64})\1/i.exec(source);
  const quote = /^\s*>\s*([^\r\n：:<>]{1,40})[：:]\s*[「“『"]/.exec(source);
  return speakerName(tag?.[2] ?? quote?.[1] ?? '');
}

/** 换景只影响阅读分页。已解锁的一节可以有多个场景，但整张正则卡不能从中切开。 */
function visibleSections(source: NovelSource) {
  const { content, view } = source;
  return view
    ? view.sections.slice(0, view.revealedCount).map(({ start, end, text }) => ({
        start,
        text: view.visibleEnd >= end ? text : content.slice(start, view.visibleEnd).trimEnd(),
      }))
    : [{ start: 0, text: content }];
}

export function novelLines(
  source: NovelSource,
  rules: BeautifierRule[] | undefined,
  showImage: (occurrence: number) => boolean,
): NovelLine[] {
  const { depth, streaming } = source;
  const lines: NovelLine[] = [];
  let portrait = '';
  let entrances: TurnCharacterCard[] = [];
  let images = 0;
  const hints = source.backgrounds ?? [];
  let nextHint = 0;
  let background: StoryBackground | undefined;
  const workshop = source.draft ? undefined : source.workshop;
  const sections = visibleSections(source);
  const shownWidgets = new Set<string>();
  for (const [section, { start, text }] of sections.entries()) {
    const cues = new Map<number, StoryBackground>();
    const firstVisible = text.search(/\S/);
    while (nextHint < hints.length && hints[nextHint].at < start + text.length) {
      const hint = hints[nextHint++];
      if (hint.at < start) continue;
      const offset = hint.at - start;
      if (offset <= firstVisible) background = hint;
      else cues.set(offset, hint);
    }
    function add(body: string, name = '', mood = '', rich?: NovelLine['rich']) {
      const speaker = speakerName(name);
      if (!rich && !body.trim()) return;
      if (speaker) portrait = speaker;
      lines.push({
        section,
        speaker,
        portrait,
        entrances: entrances.length ? entrances : undefined,
        mood: mood.trim(),
        text: body.trim(),
        rich,
        background,
      });
      background = undefined;
      entrances = [];
    }
    const breaks = [...cues.keys()];
    for (const part of narrativeParts(
      {
        text,
        floor: true,
        streaming,
        depth,
        rules,
        breaks,
        cards: workshop?.cards,
        envelope: workshop?.envelope,
      },
      shownWidgets,
    )) {
      if (part.breakAt !== undefined) background = cues.get(part.breakAt);
      if (part.kind === 'character') {
        entrances.push(part.card);
        portrait = part.card.name;
      } else if (part.kind === 'image') {
        const occurrence = images++;
        if (!source.draft && showImage(occurrence)) add('', '', '', { ...part, occurrence });
      } else if (part.kind !== 'prose') {
        add('', '', '', part);
      } else {
        for (const segment of part.segments) {
          if (segment.kind === 'text') {
            for (const paragraph of segment.text
              .replace(/<!--[\s\S]*?-->/g, '')
              .split(/\n\s*\n+/)) {
              // 美化关闭时 plainDialogue 已把原生对白还原为「姓名（动作）：「台词」」。
              const line =
                /^\s*([^「」：:\n（）]{1,40})(?:（([^（）\n]{0,60})）)?：「([^「」]+)」\s*$/.exec(
                  paragraph,
                );
              if (line) add(line[3], line[1], line[2]);
              else add(paragraph);
            }
          } else if (segment.replacement.trim()) {
            if (segment.ruleId === DIALOGUE_CARD_RULE_ID) {
              const [name, mood, body] = segment.captures;
              add(body ?? '', name, mood);
            } else {
              add('', signedSpeaker(segment.source), '', { kind: 'prose', segments: [segment] });
            }
          }
        }
      }
    }
  }
  if (entrances.length) {
    lines.push({
      section: sections.length - 1,
      speaker: portrait,
      portrait,
      mood: '',
      text: entrances[entrances.length - 1].entranceQuote,
      background,
      entrances,
      entranceOnly: true,
    });
  }
  // 缺少标记时的独立页面和聊天一样只挂在本楼末尾，不参与正文匹配、换景或提前揭晓。
  if (workshop?.pages && !streaming && (!source.view || source.view.finished)) {
    for (const segment of workshop.pages) {
      lines.push({
        section: Math.max(0, sections.length - 1),
        speaker: '',
        portrait,
        mood: '',
        text: '',
        rich: { kind: 'prose', segments: [segment] },
      });
    }
  }
  return lines;
}

/** 只对已经投影的纯文本排版。偏移按 Unicode 码点记，换屏和调字号仍能找回当前句。 */
export function novelPages(
  lines: readonly NovelLine[],
  columns: number,
  rows: number,
): NovelPage[] {
  const pages: NovelPage[] = [];
  for (const [line, item] of lines.entries()) {
    if (item.rich || item.entranceOnly) {
      pages.push({ ...item, line, offset: 0 });
      continue;
    }
    const letters = Array.from(item.text);
    let offset = 0;
    while (offset < letters.length) {
      let end = offset,
        strong = -1,
        weak = -1,
        row = 1,
        col = 0;
      for (; end < letters.length; end++) {
        const ch = letters[end];
        if (ch === '\n') {
          col = 0;
          if (++row > rows) break;
          continue;
        }
        if (++col > columns) {
          col = 1;
          if (++row > rows) break;
        }
        if (/[。！？!?…；]/u.test(ch)) strong = end + 1;
        else if (/[，、,：:]/u.test(ch)) weak = end + 1;
      }
      if (end < letters.length) {
        const half = offset + (end - offset) * 0.42;
        if (strong > half) end = strong;
        else if (weak > half) end = weak;
        while (end < letters.length && /[”’」』》）】。，、！？：；!?.,…]/u.test(letters[end]))
          end++;
        if (/[（「“『《【]/u.test(letters[end - 1]) && end > offset + 1) end--;
      }
      end = Math.max(end, offset + 1);
      while (end < letters.length && /\s/u.test(letters[end])) end++;
      const text = letters.slice(offset, end).join('');
      if (text.trim()) pages.push({ ...item, line, offset, text });
      offset = end;
    }
  }
  return pages;
}
