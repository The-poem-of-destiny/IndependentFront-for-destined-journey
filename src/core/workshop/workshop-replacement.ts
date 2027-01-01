/** 模板检查、正文与发送共用工坊占位符语义。普通 JS 美化规则不使用酒馆宏。 */
export function hasWorkshopValue(template: string): boolean {
  return /\$(?:[0-9&]|<)|\{\{(?:match|user)\}\}|<user>/i.test(template);
}

/** 只认完整的整段引用。$01 是第一个捕获，$$0 表示字面量。 */
export function wholeMatchEdge(template: string, edge: 'start' | 'end'): string {
  if (edge === 'start') return /^(?:\$&|\$0(?!\d)|\{\{match\}\})/i.exec(template)?.[0] ?? '';
  return /(?:^|[^$])(?:\$\$)*(\$&|\$0|\{\{match\}\})$/i.exec(template)?.[1] ?? '';
}

export function isWorkshopText(template: string): boolean {
  return !/<[a-z!/]/i.test(template.replace(/\$<[^>]*>|<user>/gi, ''));
}

/** 旧加载器补丁本身是脚本片段，即便没有 script 标签也不能进入提示词或作为正文展开。 */
export function isWorkshopLoadExtension(pattern: string, template: string) {
  return pattern.includes('.load') && /^\s*(?:\.load\s*\(|(?:\$(?:\d{1,2}|&))+\s*;)/.test(template);
}

/**
 * 把工坊扩展转换为原生替换串。先识别完整的 $$、$01、$<user>，避免误认转义和具名组。
 * 只扫描作者的模板。玩家名中的美元符号按字面量插入，消息里的宏不再递归展开。
 */
export function workshopReplacement(template: string, user = '玩家'): string {
  return template.replace(/\$(?:\$|\d{1,2}|<[^>]*>)|\{\{(?:match|user)\}\}|<user>/gi, (token) => {
    if (token === '$0' || token.toLowerCase() === '{{match}}') return '$&';
    if (token.startsWith('$')) return token;
    return user.replace(/\$/g, () => '$$');
  });
}

export function replaceWorkshopText(
  input: string,
  pattern: RegExp,
  replacement: string,
  user?: string,
): string {
  return input.replace(pattern, workshopReplacement(replacement, user));
}
