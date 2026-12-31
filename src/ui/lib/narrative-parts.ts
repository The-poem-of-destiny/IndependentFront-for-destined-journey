import {
  compileBeautifierSegments,
  plainDialogue,
  type BeautifierSegment,
} from '@engine/story/beautifier';
import { splitSceneImageSegments } from '@engine/image/image-segments';
import type { BeautifierRule } from '@engine/types/types';
import type { SceneImageMarker } from '@engine/types/types-image';
import { parseTurnCharacterCard, type TurnCharacterCard } from './turn-character-card';
import { splitTurnNarrative, turnNarrativeText, type TurnSegment } from './turn-narrative';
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

interface NarrativeSource {
  text: string;
  floor: boolean;
  streaming: boolean;
  depth: number;
  /** 调用方按存档过滤规则。未提供表示美化关闭，空数组仍可渲染模型自带的美化块。 */
  rules?: BeautifierRule[];
}

/** 先按原消息（交互推进时按已放出的整节）匹配规则，阅读器只能对结果分页。 */
export function narrativeParts(props: NarrativeSource): RenderPart[] {
  if (!props.text) return [];
  const { rules } = props;
  // 插画始终先切开，避免在流式 / 关闭美化时漏出标记，或被跨段正则吞掉。
  const narrativeSegments = splitSceneImageSegments(props.text);
  const hasImageSegments = narrativeSegments.some((segment) => segment.kind === 'image');
  function trimAroundImages(text: string): string {
    return hasImageSegments ? text.replace(/^[\r\n]+|[\r\n]+$/g, '') : text;
  }

  /** 美化仍受开关 / 流式约束 —— 这一层没变，变的只是它现在**逐个文本段**跑 */
  function beautify(text: string): BeautifierSegment[] {
    // Incomplete matches change on nearly every token. Keep streaming output
    // readable and promote it to rich frames once the committed message arrives;
    // this also prevents legacy scripts from executing repeatedly mid-generation.
    if (props.streaming || !rules) {
      return [{ kind: 'text' as const, text }];
    }
    return compileBeautifierSegments(text, 'maintext', rules, {
      depth: props.depth,
      protectTags: props.floor,
    });
  }
  // 有完整覆盖面板的规则时，让自定义规则优先于内置面板。
  const yieldToRules =
    !props.streaming && rules && rulesClaimActionInfo(rules, props.text, 'maintext', props.depth);
  function trimAroundPanels(text: string): string {
    return text.replace(/^[\r\n]+|[\r\n]+$/g, '');
  }
  const out: RenderPart[] = [];
  const tags = new Set<string>();
  if (props.floor && !props.streaming && rules) {
    for (const rule of rules) {
      if (!rule.enabled || (rule.scope !== 'maintext' && rule.scope !== 'global')) continue;
      for (const match of rule.pattern.matchAll(/<([a-z][\w:-]*)/gi))
        tags.add(match[1].toLowerCase());
    }
  }
  for (const segment of narrativeSegments) {
    if (segment.kind === 'image') {
      out.push({ kind: 'image', occurrence: segment.occurrence, marker: segment.marker });
      continue;
    }
    const text = trimAroundImages(segment.text);
    if (text === '') continue;
    if (props.floor) {
      const ruleTags = tags.size && text.includes('<') ? tags : undefined;
      for (const part of splitTurnNarrative(text, props.streaming, ruleTags)) {
        if (part.kind === 'card') {
          const card = part.character ? parseTurnCharacterCard(part.text) : null;
          out.push(card ? { kind: 'character', card } : part);
        } else if (part.kind === 'action' && !yieldToRules) {
          const panel = parseActionPanel(part.text);
          if (panel.sections.length) out.push({ kind: 'panel', panel });
        } else {
          const body =
            part.kind === 'action' ? '<action_info>' + part.text + '</action_info>' : part.text;
          const segments = beautify(body);
          if (part.kind === 'story') {
            for (const segment of segments) {
              if (segment.kind !== 'text') continue;
              // 保留给规则的标签尚未解码。其余文本只转对白，不能再把字面量当标签解析。
              segment.text = ruleTags
                ? turnNarrativeText(segment.text)
                : plainDialogue(segment.text, props.streaming);
            }
          }
          out.push({ kind: 'prose', segments });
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
