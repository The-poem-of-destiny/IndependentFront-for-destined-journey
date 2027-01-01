import {
  compileBeautifierLayout,
  compileBeautifierSegments,
  consumedBeautifierSource,
  type BeautifierCompileOptions,
  plainDialogue,
  type BeautifierTextSegment,
  type BeautifierMatchSegment,
  type BeautifierSegment,
} from '@engine/story/beautifier';
import { splitSceneImageSegments } from '@engine/image/image-segments';
import type { BeautifierRule } from '@engine/types/types';
import type { SceneImageMarker } from '@engine/types/types-image';
import { parseTurnCharacterCard, type TurnCharacterCard } from './turn-character-card';
import {
  floorRuleMarkers,
  splitTurnNarrative,
  turnNarrativeText,
  type TurnSegment,
} from './turn-narrative';
import type { StoryEnvelope } from './floor-display';
import type { useWorkshopCards } from './workshop-cards';
import {
  parseActionPanel,
  rulesClaimActionInfo,
  splitActionInfo,
  type ActionPanel as ActionPanelData,
} from './action-panel';

export type RenderPart =
  | { kind: 'character'; card: TurnCharacterCard }
  | Extract<TurnSegment, { kind: 'card' }>
  | { kind: 'panel'; panel: ActionPanelData }
  | { kind: 'prose'; segments: BeautifierSegment[] }
  | { kind: 'image'; occurrence: number; marker: SceneImageMarker };

export interface WorkshopNarrative {
  cards?: ReturnType<typeof useWorkshopCards>;
  envelope?: StoryEnvelope;
}

interface NarrativeSource extends WorkshopNarrative {
  text: string;
  floor: boolean;
  streaming: boolean;
  depth: number;
  /** 调用方按存档过滤规则。未提供表示美化关闭，空数组仍可渲染模型自带的美化块。 */
  rules?: BeautifierRule[];
  /** 已按位置排序的楼层阅读断点。只在规则匹配结束后切分普通文本。 */
  breaks?: readonly number[];
}

type ReadingPart = RenderPart & { breakAt?: number };

function textUnits(text: string) {
  return text.replace(/\s/g, '').length;
}

// 投影会解码实体、去掉标签和压缩空行。按相同投影中的非空白字符数定位断点，
// 面板和图片各占一个位置。每段原文只计量一次，不对片段执行美化规则。
function readingBreaks(
  props: NarrativeSource,
  tags: ReadonlySet<string>,
  segments: ReturnType<typeof splitSceneImageSegments>,
) {
  const offsets = new Map<number, number>();
  const keepTags: boolean[] = [];
  let run = 0;
  for (const segment of segments) {
    if (segment.kind === 'image') run++;
    else keepTags[run] = !!tags.size && segment.text.includes('<');
  }
  let start = 0,
    size = 0;
  run = 0;
  for (const at of props.breaks ?? []) {
    for (const segment of splitSceneImageSegments(props.text.slice(start, at))) {
      if (segment.kind === 'image') {
        run++;
        size++;
        continue;
      }
      const parts = splitTurnNarrative(
        segment.text,
        props.streaming,
        keepTags[run] ? tags : undefined,
      );
      for (const part of parts) size += part.kind === 'story' ? textUnits(part.text) : 1;
    }
    offsets.set(size, at);
    start = at;
  }
  return offsets;
}

/** 匹配卡按原文长度整体前进，卡内断点无效。普通文本在转对白前按断点分组。 */
function readingParts(
  breaks: Map<number, number> | undefined,
  project: (part: BeautifierTextSegment) => BeautifierMatchSegment | undefined,
) {
  const out: ReadingPart[] = [];
  let position = 0;
  function compileProse(text: string, rules: BeautifierRule[], options: BeautifierCompileOptions) {
    const result = compileBeautifierLayout(
      text,
      'maintext',
      rules,
      options,
      breaks?.size ? { breaks, start: position, units: textUnits } : undefined,
    );
    breaks = result.breaks;
    return result.segments;
  }
  function emit(part: RenderPart, size = 1) {
    const breakAt = breaks?.get(position);
    // 零宽匹配可在同一位置插卡。只在最先读到的内容上触发一次。
    if (breakAt !== undefined) breaks?.delete(position);
    out.push(breakAt === undefined ? part : { ...part, breakAt });
    position += size;
  }
  function prose(segments: BeautifierSegment[], plain: (text: string) => string) {
    if (!breaks) {
      for (const [index, segment] of segments.entries()) {
        if (segment.kind !== 'text') continue;
        const projected = project(segment);
        if (projected) segments[index] = projected;
        else segment.text = plain(segment.text);
      }
      out.push({ kind: 'prose', segments });
      return;
    }
    for (const segment of segments) {
      if (segment.kind === 'match') {
        emit({ kind: 'prose', segments: [segment] }, textUnits(consumedBeautifierSource(segment)));
        continue;
      }
      const projected = project(segment);
      if (projected) {
        // 还原的外壳只用于匹配，不能占用原文的换景位置。
        emit({ kind: 'prose', segments: [projected] }, textUnits(segment.text));
        continue;
      }
      const { text } = segment;
      let start = 0,
        size = 0;
      function flush(end: number) {
        const body = plain(text.slice(start, end));
        emit({ kind: 'prose', segments: [{ kind: 'text', text: body }] }, size);
        start = end;
        size = 0;
      }
      for (let i = 0; i < text.length; i++) {
        if (/\s/.test(text[i])) continue;
        if (size && breaks.has(position + size)) flush(i);
        size++;
      }
      flush(text.length);
    }
  }
  return { out, emit, prose, compileProse };
}

/** 分节时由同一条消息的可见各节共享 shownWidgets，重算或换消息时重新开始。 */
export function narrativeParts(props: NarrativeSource, shownWidgets?: Set<string>): ReadingPart[] {
  if (!props.text) return [];
  const { cards, envelope } = props;
  const rules = shownWidgets?.size
    ? props.rules?.filter((r) => !shownWidgets.has(r.id))
    : props.rules;
  const options = {
    depth: props.depth,
    protectTags: props.floor,
    workshopUser: cards?.workshopUser,
    escapeCaptures: cards?.interactive.value,
  };
  // 只对原生面板、插画、已有规则匹配之后剩余的可见正文还原外壳。
  const envelopeRules =
    props.floor && !props.streaming && envelope && rules
      ? rules.filter((rule) => envelope.ruleIds.includes(rule.id))
      : [];
  function matchEnvelope({ text, containsWorkshopName }: BeautifierTextSegment) {
    if (!envelope || !envelopeRules.length || !text.trim() || text.includes('<')) return;
    const source = envelope.open + text + envelope.close;
    const allowed =
      containsWorkshopName && cards
        ? envelopeRules.filter(
            (r) => !cards.interactive.value.has(r.id) || cards.cards.value.get(r.id)?.stat,
          )
        : envelopeRules;
    const [result] = compileBeautifierSegments(source, 'maintext', allowed, options);
    if (result?.kind === 'match' && result.source === source) return result;
  }
  // 插画始终先切开，避免在流式 / 关闭美化时漏出标记，或被跨段正则吞掉。
  const narrativeSegments = splitSceneImageSegments(props.text);
  const hasImageSegments = narrativeSegments.some((segment) => segment.kind === 'image');
  function trimAroundImages(text: string): string {
    return hasImageSegments ? text.replace(/^[\r\n]+|[\r\n]+$/g, '') : text;
  }

  // 插画和原生面板会分隔正文。独立挂件在本次渲染首次命中后不再参与后续文本段。
  let remainingRules = rules;
  const widgets = new Set(rules?.filter((r) => r.workshopSlot === 'append').map((r) => r.id));
  function beautify(text: string, kind?: 'story' | 'action'): BeautifierSegment[] {
    // Incomplete matches change on nearly every token. Keep streaming output
    // readable and promote it to rich frames once the committed message arrives;
    // this also prevents legacy scripts from executing repeatedly mid-generation.
    if (props.streaming || !remainingRules) {
      return [{ kind: 'text' as const, text }];
    }
    // 面板只占一个换景位置，面板里的改写不改变后文坐标。挂件去重仍按整条消息计。
    const segments =
      kind === 'story'
        ? compileProse(text, remainingRules, options)
        : compileBeautifierSegments(text, 'maintext', remainingRules, options);
    if (widgets.size) {
      for (const part of segments) {
        if (part.kind === 'match' && widgets.delete(part.ruleId)) {
          shownWidgets?.add(part.ruleId);
          remainingRules = remainingRules.filter((r) => r.id !== part.ruleId);
        }
      }
    }
    return segments;
  }
  // 有完整覆盖面板的规则时，让自定义规则优先于内置面板。
  const yieldToRules =
    !props.streaming && rules && rulesClaimActionInfo(rules, props.text, 'maintext', props.depth);
  function trimAroundPanels(text: string): string {
    return text.replace(/^[\r\n]+|[\r\n]+$/g, '');
  }
  const tags =
    props.floor && !props.streaming && rules && props.text.includes('<')
      ? floorRuleMarkers(rules, props.depth)
      : new Set<string>();
  const breaks =
    props.floor && props.breaks?.length ? readingBreaks(props, tags, narrativeSegments) : undefined;
  const { out, emit, prose, compileProse } = readingParts(breaks, matchEnvelope);
  for (const segment of narrativeSegments) {
    if (segment.kind === 'image') {
      emit({ kind: 'image', occurrence: segment.occurrence, marker: segment.marker });
      continue;
    }
    const text = trimAroundImages(segment.text);
    if (text === '') continue;
    if (props.floor) {
      const ruleTags = tags.size && text.includes('<') ? tags : undefined;
      for (const part of splitTurnNarrative(text, props.streaming, ruleTags)) {
        if (part.kind === 'card') {
          const card = part.character ? parseTurnCharacterCard(part.text) : null;
          emit(card ? { kind: 'character', card } : part);
        } else if (part.kind === 'action' && !yieldToRules) {
          const panel = parseActionPanel(part.text);
          if (panel.sections.length) emit({ kind: 'panel', panel });
          // 无有效行的面板不显示，保留它占用的位置，让换景顺延到下一行。
          else if (breaks) emit({ kind: 'prose', segments: [] });
        } else {
          const body =
            part.kind === 'action' ? '<action_info>' + part.text + '</action_info>' : part.text;
          const segments = beautify(body, part.kind);
          if (part.kind === 'action') {
            emit({ kind: 'prose', segments });
            continue;
          }
          // 保留给规则的标签尚未解码。其余文本只转对白，不能再把字面量当标签解析。
          const plain = (text: string) =>
            ruleTags ? turnNarrativeText(text) : plainDialogue(text, props.streaming);
          prose(segments, plain);
        }
      }
      continue;
    }
    if (yieldToRules) {
      out.push({ kind: 'prose', segments: beautify(text) });
      continue;
    }
    const pieces = splitActionInfo(text, { partial: props.streaming });
    if (!pieces.some((piece) => piece.kind === 'panel')) {
      // 没有面板：整段照旧（流式中裁掉的半截残标签除外），与改造前逐字节一致
      const prose = pieces.map((piece) => (piece.kind === 'text' ? piece.text : '')).join('');
      const body = props.streaming ? prose : text;
      if (body) out.push({ kind: 'prose', segments: beautify(body) });
      continue;
    }
    for (const piece of pieces) {
      if (piece.kind === 'panel') {
        const panel = parseActionPanel(piece.raw);
        if (panel.sections.length === 0) continue;
        // 有「行动者」行的直出战斗逐拍也交给 ActionPanel（它按 view.kind 画成交锋）
        out.push({ kind: 'panel', panel });
        continue;
      }
      const prose = trimAroundPanels(piece.text);
      if (prose.trim()) out.push({ kind: 'prose', segments: beautify(prose) });
    }
  }
  return out;
}
