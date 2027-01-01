import { parse } from 'acorn';
import { compileBeautifierSegments, type BeautifierMatchSegment } from '@engine/story/beautifier';
import { CUSTOM_START_GREETING } from '@engine/turn/creation';
import type { BeautifierRule } from '@engine/types/types';
import type { TurnView } from '@engine/turn/session';
import type { WorkshopCard } from './workshop-cards';
import { floorDisplayProjector } from './floor-display';
import { isWorkshopLoadExtension } from '@engine/workshop/workshop-replacement';

// 原卡把标记换为加载器，再对加载器做正则替换。这里只解析安装模板，绝不解释聊天中的加载器。
export const statusPageMarker = '<StatusPlaceHolderImpl/>';
const insensitiveStatusMarker = new RegExp(statusPageMarker, 'i');
export const creationPagePattern = '<customized>\\s*([\\s\\S]*?)\\s*</customized>';
const pages = [
  { name: 'status', pattern: statusPageMarker, maxDepth: 2 },
  { name: 'custom_start', pattern: creationPagePattern, maxDepth: 1 },
] as const;

type Input = Pick<BeautifierRule, 'pattern' | 'flags' | 'replacement' | 'workshopTarget'>;
export type WorkshopPage =
  | { kind: 'entry'; pattern: string; maxDepth: number; url: string }
  | { kind: 'host'; extended?: boolean }
  | { kind: 'extension'; template: string; attached?: boolean };

// 在无网址、无用户内容的固定调用上展开，保留 .load 的回调及后继语句。原文只送入隔离帧的模板编译器。
function extension(rule: Input, expression: RegExp): WorkshopPage | undefined {
  const probe = ".load('workshop:status')";
  if (
    !isWorkshopLoadExtension(rule.pattern, rule.replacement) ||
    /<\/?script\b/i.test(rule.replacement)
  )
    return;
  if (expression.exec(probe)?.[0] !== probe) return;
  expression.lastIndex = 0;
  const source = 'root' + probe.replace(expression, rule.replacement);
  const [first, ...rest] = parse(source, { ecmaVersion: 'latest' }).body;
  if (first?.type !== 'ExpressionStatement' || first.expression.type !== 'CallExpression') return;
  const { callee, arguments: args } = first.expression;
  if (
    callee.type !== 'MemberExpression' ||
    callee.computed ||
    callee.object.type !== 'Identifier' ||
    callee.object.name !== 'root' ||
    callee.property.type !== 'Identifier' ||
    callee.property.name !== 'load' ||
    args[0]?.type !== 'Literal' ||
    args[0].value !== 'workshop:status' ||
    args.length > 2
  )
    return;
  const callback = args[1];
  if (
    callback &&
    callback.type !== 'FunctionExpression' &&
    callback.type !== 'ArrowFunctionExpression'
  )
    return;
  if (!callback && !rest.length) return;
  const code = callback
    ? '(' + source.slice(callback.start, callback.end) + ').apply(this,arguments);'
    : '';
  const aliases = [...new Set(source.match(/\b[\w]+-module__\w+--[\w-]+/g))].slice(0, 64);
  const body = code + '\n' + source.slice(first.end);
  return {
    kind: 'extension',
    template:
      '<script>globalThis.__workshopPageReady(function(){\n' +
      body +
      '\n},' +
      JSON.stringify(aliases) +
      ');</script>',
  };
}

export function workshopPage(
  rule: Input,
  dependencies: readonly string[],
): WorkshopPage | undefined {
  if (
    rule.workshopTarget === 'user' ||
    rule.workshopTarget === 'prompt' ||
    rule.pattern.length > 2048 ||
    rule.replacement.length > 2_000_000
  )
    return;
  const html = dependencies.filter((url) => /\.html?$/i.test(url));
  if (rule.pattern === statusPageMarker && html.length) return { kind: 'host' };
  if (!rule.pattern.includes('load')) return;
  try {
    const expression = new RegExp(rule.pattern, rule.flags);
    if (!html.length) return extension(rule, expression);
    for (const url of html) {
      const page = pages.find((p) => new URL(url).pathname.endsWith('/' + p.name + '/index.html'));
      if (!page) continue;
      const loader = "<body>\n<script>\n$('body').load('" + url + "')\n</script>\n</body>";
      expression.lastIndex = 0;
      if (expression.exec(loader)?.[0] === loader)
        return { kind: 'entry', pattern: page.pattern, maxDepth: page.maxDepth, url };
    }
  } catch {
    // 非标准替换仍按普通规则处理，不为它合成页面。
  }
}

// 未安装独立状态页时，保留原页面公开的应用节点及设置区挂载点。每个作品仍有独立的权限和 DOM。
export const localSettingsPage =
  '<style>#app{padding:.6rem;color:inherit}#app button{color:inherit;background:transparent;border:1px solid currentColor;border-radius:.4rem;padding:.35rem .7rem;cursor:pointer}#app [class*="__editSettingBar"]{display:flex;gap:.6em;align-items:center;flex-wrap:wrap;margin:.35rem 0}</style>' +
  '<div id="app"><div class="SettingsTab-module__settingsTab"><strong>工坊设置</strong></div></div>';

/**
 * 网页版已有原生状态栏，已采纳的正文常常不再带旧标记。只在最新对话楼为已批准的旧页
 * 提供独立入口。标记不加入消息，普通正则、聊天复制、分节演出、模型历史都看不到它。
 */
export function currentWorkshopPage(
  history: TurnView['history'],
  rules: readonly BeautifierRule[],
  cards: ReadonlyMap<string, WorkshopCard>,
  filter: (text: string) => string,
  rewrites?: Record<string, string>,
) {
  let index = history.length - 1;
  while (index >= 0 && history[index].kind === 'local') index--;
  const last = history[index];
  if (!last || rewrites?.[last.id]?.trim()) return;
  const { kind, data, id } = last;
  const opening = kind === 'opening' && data.creation && data.raw === CUSTOM_START_GREETING;
  if (!opening && (kind !== 'story' || !data.raw)) return;
  let pages = rules.filter((rule) => {
    if (!rule.enabled || rule.workshopTarget === 'user' || rule.workshopTarget === 'prompt')
      return false;
    const card = cards.get(rule.id),
      page = card?.page;
    if (!page || !card?.hashes.length) return false;
    if (page.kind === 'entry')
      return page.pattern === (opening ? creationPagePattern : statusPageMarker);
    return !opening && (page.kind === 'host' ? page.extended : !page.attached);
  });
  if (!pages.length || !data.text || filter(data.text) !== data.text) return;
  // 只有正文管线实际能匹配的标记才占用入口。注释、摘要、选项里的示例不会生成页面。
  if (!opening) {
    const visible = floorDisplayProjector(pages)?.(data, 0, data.text)?.text ?? data.text;
    if (visible.includes(statusPageMarker)) return;
    // 大小写变体只占用开启 i 的直连主页。精确匹配的独立挂件仍需补入口。
    if (insensitiveStatusMarker.test(visible)) pages = pages.filter((r) => !r.flags.includes('i'));
    if (!pages.length) return;
  }
  const text = opening ? CUSTOM_START_GREETING : statusPageMarker;
  const matches = compileBeautifierSegments(text, 'maintext', pages, {
    depth: 0,
    protectTags: true,
    escapeCaptures: new Set(pages.map((p) => p.id)),
  }).filter(
    (part): part is BeautifierMatchSegment => part.kind === 'match' && part.origin === 'rule',
  );
  if (matches.length) return { id, matches };
}
