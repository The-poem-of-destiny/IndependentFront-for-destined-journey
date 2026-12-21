import _ from 'lodash';
import { normalize } from 'virtual:turn-reference';
import { apply } from './rule-engine.mjs';

// 该文件只在隔离规则模块内打包。输入只允许 JSON 值，QuickJS 未提供 structuredClone。
globalThis.structuredClone = _.cloneDeep;
export default function runRule(operation, json) {
  const args = JSON.parse(json);
  if (operation === 'normalize') return JSON.stringify(normalize(args[0]));
  if (operation === 'apply') return JSON.stringify(apply(...args));
  throw new Error('未声明的规则操作');
}
