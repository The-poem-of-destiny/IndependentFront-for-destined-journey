import { estimateTokens, estimateTokensFromChars } from '../../utils/token-estimate';
import type { MessagePiece, PrimeOptions, PromptTrace } from './types';
import { drawBodyPool } from '../body-pool';

// 只识别原预设使用的系统名插值与条件语法。预设、玩家附加设定均不能注册代码。
export function presetFields(source: string, variables: Record<string, string>) {
  const text = source.replace(/\u001c/g, '');
  if (!text.includes('<%')) return text;
  // 默认原卡未启用可选系统。缺少全部声明时不能生成空名称或凭空引入系统角色。
  const enabled =
    variables.系统核心 !== 'null核心' &&
    !!(variables.系统核心名 || variables.系统名 || variables.系统核心);
  const parts = text.split(/(<%[\s\S]*?%>)/g);
  let condition: boolean | undefined;
  let output = '';
  for (const [i, part] of parts.entries()) {
    if (i % 2 === 0) {
      if (part.includes('<%')) throw new Error('预设脚本标记未闭合');
      if (condition !== false) output += part;
      continue;
    }
    const tag = part
      .slice(2, -2)
      .replace(/^_|[_-]$/g, '')
      .trim();
    const key = /^=\s*getvar\('(系统核心名|系统名)'\)$/.exec(tag)?.[1];
    if (key) {
      if (condition !== false)
        output += variables[key] || variables.系统核心名 || variables.系统名 || '';
    } else if (condition === undefined && tag === "if (getvar('系统核心') != 'null核心') {") {
      condition = enabled;
    } else if (condition === enabled && tag === '} else {') {
      condition = !enabled;
    } else if (condition !== undefined && tag === '}') {
      condition = undefined;
    } else {
      throw new Error('预设包含不支持的脚本或条件');
    }
  }
  if (condition !== undefined) throw new Error('预设的系统核心条件未闭合');
  return output;
}

const boundaries = ['正文开始', '历史开始', '深度900分界', '深度2分界', '历史结束', '正文结束'];
const destinations = ['记忆区', '参考区', '运行规则区'];
const fromPreset = (piece: MessagePiece) => piece.ids[0].startsWith('preset.');
const history = (piece: MessagePiece) => piece.ids[0].startsWith('history.');
const clean = (value: string) => value.replace(/\n{3,}/g, '\n\n').trim();
const literal = (value: string) => value.replace(/<(?=\/?Participant_input\b|\|命定_)/gi, '&lt;');

// V4.3.3 的角色生成条目把两栏篇幅写死，尚未读取 Prime 的外貌档位。
// 在本轮预设宏写完后，只调整新角色面板的两行指引，保留原卡年龄限制和其它字段。
export function primeAppearance(source: string, vars: Record<string, string>, explicit: boolean) {
  const tier = vars.角色外貌档位;
  if (!['详细', '标准', '简略'].includes(tier))
    throw new Error('角色面板外貌档位无效，请检查预设条目');
  const panel =
    /(^<char_info>\n[\s\S]*?\n)外貌特质: \|\n  \((80~150token，[^\n]*)\)\n衣物装饰: \|\n  \((80~150token，[^\n]*)\)/m;
  if (!panel.test(source)) throw new Error('原卡角色面板格式已变化 · 827089');
  const body = vars.角色体型池 === '开' ? '未定体型依体型池取定。' : '';
  const age = '外观年龄和实龄均不得低于19，按种族与积累确定实龄。身高、';
  return source.replace(panel, (_match, prefix: string, looks: string, clothes: string) => {
    if (tier === '简略') {
      looks = '20~40字，' + age + '发色、瞳色和最醒目的特征。';
      clothes = '一句话，概括主要衣着与配饰。';
    } else if (tier === '标准') {
      looks = '40~80字，' + age + '发型、五官、体型、种族特征和显眼标记。';
      clothes = '30~60字，概括衣着的款式、材质、颜色及主要饰品。';
    } else if (explicit && vars.角色外貌性征 === '写') {
      looks = looks.replace('80~150token', '80~200字');
      clothes = clothes.replace('80~150token', '80~150字');
    } else {
      looks = '80~200字，' + age + '体型、种族特征和显眼标记，按从头到脚的顺序描述日常外观。';
      clothes = '80~150字，按从头到脚的顺序写明衣饰的款式、材质、颜色与破损程度。';
    }
    return prefix + '外貌特质: |\n  (' + looks + body + ')\n衣物装饰: |\n  (' + clothes + ')';
  });
}

// 只核对最终模板中正文以后的变量槽。说明中的示例、世界书、历史与玩家输入均不作凭据。
function requireVariableTemplate(after: MessagePiece[], id: string) {
  const templates = after.filter((p) => p.ids[0] === 'preset.' + id);
  const block =
    templates.length === 1
      ? /<\/recorder_body>\s*<recorder_after_format>([\s\S]*?)<\/recorder_after_format>\s*<\/recorder_output>/.exec(
          templates[0].content,
        )?.[1]
      : undefined;
  const tags = block?.match(/<\/?(?:UpdateVariable|JSONPatch)>/g);
  if (
    tags?.join('') !== '<UpdateVariable><JSONPatch></JSONPatch></UpdateVariable>' ||
    !/<JSONPatch>\s*[^\s<][\s\S]*?<\/JSONPatch>/.test(block ?? '')
  )
    throw new Error(
      'Prime 最终输出模板缺少完整的 UpdateVariable / JSONPatch，请检查变量条目与顺序 · ' + id,
    );
}

// 边界只来自预设节点。不会在合并后的正文、原卡状态、用户附加设定或历史上重新扫描。
function sectionsOf(pieces: MessagePiece[], discussion: boolean) {
  const sections: MessagePiece[][] = Array.from({ length: 7 }, () => []);
  let section = 0;
  let modeTags = 0;
  for (const p of pieces) {
    if (!fromPreset(p)) {
      if ((history(p) || p.ids[0] === 'input') && (section < 2 || section > 4))
        throw new Error('历史与当前行动必须位于预设历史区内');
      sections[section].push(p);
      continue;
    }
    let offset = 0;
    const append = (end: number) => {
      const content = p.content.slice(offset, end);
      if (content.trim()) sections[section].push({ ...p, content });
    };
    for (const match of p.content.matchAll(/<\|命定_([^|<>\n]+)\|>/gu)) {
      const key = match[1];
      if (destinations.includes(key)) continue;
      if (key === '场外讨论') {
        modeTags++;
        continue;
      }
      if (key === '资料开始' || key === '资料结束') continue;
      if (key !== boundaries[section])
        throw new Error('预设边界重复、顺序异常或不支持该功能 · ' + key);
      append(match.index!);
      section++;
      offset = match.index! + match[0].length;
    }
    append(p.content.length);
  }
  if (section !== boundaries.length) throw new Error('预设缺少边界 · ' + boundaries[section]);
  if (modeTags !== Number(discussion)) throw new Error('预设讨论模式与模型头部不匹配');
  return sections;
}

function slotReader(options: PrimeOptions, trace: PromptTrace, user: string) {
  let seed = trace.seed;
  const cache = new Map<string, string>();
  return (key: string) => {
    if (cache.has(key)) return cache.get(key)!;
    trace.reads.push('preset.' + key);
    let value: string;
    if (Object.prototype.hasOwnProperty.call(options.slots, key)) {
      value = options.slots[key];
    } else if (key === '女性体型池' || key === '男性体型池') {
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        trace.random.push(seed);
        return seed / 4294967296;
      };
      // 旧包和未带助手配置的外部 JSON 仍可用，缺少词库时只提供中性体格。
      if (options.bodyPool) value = drawBodyPool(options.bodyPool, key === '女性体型池', random);
      else {
        const terms = ['修长', '匀称', '健壮', '清瘦', '结实', '纤细'];
        value =
          '[' +
          Array.from({ length: 3 }, () => terms[Math.floor(random() * terms.length)]).join(', ') +
          ']';
      }
    } else {
      throw new Error('未绑定的预设占位符 · ' + key);
    }
    value = literal(value.replace(/<user>|\{\{user\}\}/gi, () => user));
    cache.set(key, value);
    return value;
  };
}

// 深度按原始对话消息计数，先计算再隐去转述过的旧输入。局部行动不计入对话。
function assistantText(value: string, depth: number, options: PrimeOptions) {
  let text = value
    .replace(/<(Disclaimer|appendix|action_options|options)\b[^>]*>[\s\S]*?<\/\1>\s*/gi, '')
    .replace(
      /<\/?(?:recorder_output|recorder_body|recorder_after_format)\b[^>]*>\s*|<recorder_done\s*\/>\s*|\[END THINKING\]\s*/gi,
      '',
    );
  const tp = /<tp\b[^>]*>[\s\S]*?<\/tp>/i.exec(text)?.[0];
  let summary = '';
  // 不将正文内 HTML 的折叠标题视为楼层摘要。
  const split = text.toLowerCase().lastIndexOf('</gametxt>') + '</gametxt>'.length;
  const start = split < '</gametxt>'.length ? 0 : split;
  const tail = text
    .slice(start)
    .replace(/(?<!<details>\s*)<summary>([\s\S]*?)<\/summary>/gi, (_tag, body: string) => {
      summary ||= body.trim();
      return '';
    });
  const compressed = !!(options.summary && depth >= 11 && tp && summary);
  if (compressed) text = tp + '\n<summary>\n' + summary + '\n</summary>';
  else if (depth <= 10 && options.skipRecentSummary !== false) text = text.slice(0, start) + tail;
  for (const word of options.omitWords ?? []) if (word) text = text.split(word).join('');
  return { content: clean(text), compressed };
}

// 合并后的 user 包含角色前缀和结构标记。按最终形式估算，每次裁剪只减掉可移除的历史。
function fit(
  head: MessagePiece[],
  body: MessagePiece[],
  tail: MessagePiece[],
  limit: number,
  trace: PromptTrace,
) {
  const outer = [...head, ...tail].reduce((n, p) => n + estimateTokens(p.content) + 4, 0);
  let chars = body.reduce((n, p) => n + p.content.length + 2, -2);
  const cost = () => outer + estimateTokensFromChars(chars) + 4;
  const full = cost();
  const last = body.reduce((index, p, i) => (history(p) && p.role === 'assistant' ? i : index), -1);
  const kept = body.filter((p, i) => {
    if (!history(p) || last === i || cost() <= limit) return true;
    chars -= p.content.length + 2;
    (trace.omittedHistory ??= []).push(...p.ids);
    trace.omittedMessages++;
    return false;
  });
  if (!Number.isFinite(limit) || cost() > limit)
    throw new Error('上下文不足，正文前估计需要 ' + cost() + ' tokens，可用 ' + limit);
  const message: MessagePiece = {
    role: 'user',
    content: kept.map((p) => p.content).join('\n\n'),
    ids: kept.flatMap((p) => p.ids),
  };
  return { pieces: [...head, message, ...tail], originalTokens: full };
}

export function primeMessages(
  pieces: MessagePiece[],
  options: PrimeOptions,
  trace: PromptTrace,
  user: string,
  limit: number,
) {
  const [head, before, high, mid, low, after, tail] = sectionsOf(pieces, options.discussion);
  if (options.outputTemplateId && !options.discussion)
    requireVariableTemplate(after, options.outputTemplateId);
  const read = slotReader(options, trace, user);
  const slots = new Map<string, MessagePiece[]>();
  const historyPieces: MessagePiece[] = [];
  const report: NonNullable<PromptTrace['prime']> = { summaries: [], filteredInputs: [] };
  trace.prime = report;

  const render = (piece: MessagePiece, region?: 'before' | 'after') => {
    if (!fromPreset(piece)) return { ...piece, content: clean(piece.content) };
    const ids = [...piece.ids];
    const content = piece.content.replace(/<\|([^|<>\n]+)\|>/gu, (_tag, key: string) => {
      if (!key.startsWith('命定_')) return read(key);
      const target = key.slice('命定_'.length);
      if (target === '场外讨论' || target === '资料开始' || target === '资料结束') return '';
      const entries = slots.get(target);
      if (!entries || region !== (target === '运行规则区' ? 'after' : 'before'))
        throw new Error('预设注入槽位重复或位置错误 · ' + target);
      slots.delete(target);
      ids.push(...entries.flatMap((e) => e.ids));
      return entries.map((e) => e.content).join('\n\n');
    });
    return { ...piece, ids, content: clean(content) };
  };
  for (const [index, section] of [high, mid, low].entries()) {
    const system: MessagePiece[] = [];
    for (const piece of section) {
      const output = render(piece);
      if (output.role === 'system') system.push(output);
      else historyPieces.push(output);
    }
    slots.set(destinations[index], system);
  }
  if (historyPieces.filter((p) => p.ids[0] === 'input').length !== 1)
    throw new Error('当前行动在历史区中缺失或重复');
  let depth = 0;
  const turns: MessagePiece[] = [];
  for (let i = historyPieces.length - 1; i >= 0; i--) {
    const p = historyPieces[i];
    const latest = p.ids[0] === 'input';
    let text = p.content;
    if (history(p)) {
      depth++;
      if (p.role === 'user' && options.retell) {
        report.filteredInputs.push(p.ids[0]);
        continue;
      }
      if (p.role === 'assistant') {
        const result = assistantText(text, depth, options);
        if (result.compressed) report.summaries.push(p.ids[0]);
        text = result.content;
      }
    }
    if (!text) continue;
    text = literal(text);
    const content = latest
      ? 'Participant:\n<Participant_input>\n' + text + '\n</Participant_input>'
      : (p.role === 'user' ? 'Participant: ' : 'Recorder: ') + text;
    turns.push({ ...p, content });
  }
  const body = [
    ...before.map((p) => render(p, 'before')),
    ...turns.reverse(),
    ...after.map((p) => render(p, 'after')),
  ].filter((p) => p.content);
  if (slots.size) throw new Error('预设缺少注入槽位 · ' + [...slots.keys()].join('、'));
  const outer = (items: MessagePiece[]) => items.map((p) => render(p)).filter((p) => p.content);
  return fit(outer(head), body, outer(tail), limit, trace);
}
