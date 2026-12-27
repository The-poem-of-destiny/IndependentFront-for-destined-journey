import type { CardPrompt, PromptTrace } from './types';

// 只解释固定预设用到的宏。读出的变量、历史和玩家输入永不再作为宏源码求值。
export function createMacros(card: CardPrompt, vars: Record<string, string>, trace: PromptTrace) {
  let seed = trace.seed;
  function pick(n: number) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const value = Math.floor((seed / 4294967296) * n);
    trace.random.push(value);
    return value;
  }
  function read(key: string) {
    trace.reads.push('chat.' + key);
    const overrides = card.plugin?.variables;
    if (overrides && Object.prototype.hasOwnProperty.call(overrides, key)) return overrides[key];
    const value = Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : '';
    if (typeof value !== 'string' || value.includes('<%'))
      throw new Error('模板变量不能携带代码 ' + key);
    return value;
  }
  function set(key: string, value: string) {
    if (!key || ['__proto__', 'prototype', 'constructor'].includes(key))
      throw new Error('不支持的模板变量 ' + key);
    trace.writes.push('chat.' + key);
    vars[key] = value;
  }
  function inline(value: string) {
    const [name, key, ...rest] = value.split('::');
    if (name === 'user') return card.user;
    if (name === 'char') return card.character;
    const macros = card.plugin?.macros;
    if (macros && Object.prototype.hasOwnProperty.call(macros, name)) return macros[name];
    if (name.startsWith('//') || name === 'trim') return '';
    if (name === 'getvar') return read(key);
    if (name === 'setvar' || name === 'addvar') {
      set(key, (name === 'addvar' ? read(key) : '') + rest.join('::').trim());
      return '';
    }
    if (name === 'random') {
      const pool = value
        .slice(8)
        .split(',')
        .map((s) => s.trim());
      return pool[pick(pool.length)];
    }
    // 事件扩展也使用带固定加值的单骰表达式。
    const die = /^roll 1d(\d+)(?:\+(\d+))?$/.exec(name);
    if (die && +die[1] > 0) return String(1 + pick(+die[1]) + Number(die[2] ?? 0));
    throw new Error('不支持的宏 ' + name.slice(0, 50));
  }
  return (source: string, text: string) => {
    text = text.replace(/<user>/gi, () => card.user).replace(/<char>/gi, () => card.character);
    if (!text.includes('{{')) return text;
    const content = text.replace(/\n*\{\{trim\}\}\n*/g, '');
    const re = /\{\{(#?if\s+\{\{getvar::[^}]+\}\}|[\s\S]*?)\}\}/g;
    let offset = 0;
    function block(enabled: boolean, end?: string): { text: string; stop: string } {
      let result = '';
      let match;
      while ((match = re.exec(content))) {
        if (enabled) result += content.slice(offset, match.index);
        offset = re.lastIndex;
        const tag = match[1];
        if (tag.startsWith('//')) continue;
        if (tag === 'else' || tag.startsWith('/')) {
          if (!end || (tag !== end && (tag !== 'else' || end !== '/if')))
            throw new Error('意外的宏结束标志 ' + tag);
          return { text: result, stop: tag };
        }
        if (/^#?setvar /.test(tag)) {
          const nested = block(enabled, '/setvar');
          if (enabled)
            set(
              tag.slice(tag.indexOf(' ')).trim(),
              tag.startsWith('#') ? nested.text : nested.text.trim(),
            );
          continue;
        }
        const condition = /^#?if\s+\{\{getvar::(.+)\}\}$/.exec(tag);
        if (condition) {
          const yes = enabled && !/^(?:|false|0|no|off)$/i.test(read(condition[1]).trim());
          const branch = block(yes, '/if');
          const other = branch.stop === 'else' ? block(enabled && !yes, '/if').text : '';
          const chosen = branch.text + other;
          result += tag.startsWith('#') ? chosen : chosen.trim();
          continue;
        }
        if (enabled) result += inline(tag);
      }
      if (end) throw new Error('缺少宏结束标志 ' + end);
      return { text: result + content.slice(offset), stop: '' };
    }
    try {
      return block(true).text;
    } catch (err) {
      throw new Error(source + ' · ' + (err as Error).message);
    }
  };
}
