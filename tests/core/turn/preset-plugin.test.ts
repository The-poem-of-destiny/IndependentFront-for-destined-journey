import { describe, it, expect } from 'vitest';
import type { TurnPresetPlugin } from '../../../src/core/types/types-content';
import {
  assemblePluginMessages,
  isPresetPlugin,
  runPresetPlugin,
} from '../../../src/core/turn/preset-plugin';
import type { PromptTrace } from '../../../src/core/turn/prompt/types';

function plugin(body: string): TurnPresetPlugin {
  return {
    apiVersion: 1,
    id: 'sample',
    version: '1',
    modules: ['function presetMain({hook,input,defaults}){' + body + '}'],
    defaults: { label: '样本' },
  };
}
function assembled(change: string) {
  const trace: PromptTrace = {
    seed: 34,
    reads: [],
    writes: [],
    random: [],
    omittedMessages: 0,
    preset: '测试',
    estimatedTokens: 0,
    sources: [],
    active: [],
  };
  const definition = plugin(
    'const reply={pieces:input.pieces,trace:{},originalTokens:1};' + change + ';return reply',
  );
  return assemblePluginMessages(
    { definition, options: {} },
    [{ role: 'user', ids: ['input'], content: '行动' }],
    trace,
    '玩家',
    16000,
    {},
    {},
  );
}

describe('预设插件宿主', () => {
  it('每个钩子使用新的隔离上下文，只传入 JSON 数据', async () => {
    const main = plugin(
      'globalThis.n=(globalThis.n||0)+1;return {hook,n,defaults,input,api:[typeof fetch,typeof require,typeof process,typeof localStorage,typeof document,typeof window,typeof indexedDB]}',
    );
    const input = { note: '");globalThis.n=20;/*', value: [1, 2] };
    for (const hook of ['accepts', 'assemble'] as const) {
      expect(await runPresetPlugin(main, hook, input)).toEqual({
        hook,
        n: 1,
        defaults: main.defaults,
        input,
        api: Array(7).fill('undefined'),
      });
    }
  });
  it('拒绝未知版本、错误来源、空脚本以及超额模块', async () => {
    const valid = plugin('return true');
    for (const patch of [
      { id: '../x' },
      { apiVersion: 2 },
      { modules: [] },
      { modules: Array(9).fill('1') },
      { modules: ['\t'] },
      { modules: ['x'.repeat(524289)] },
      { defaults: [] },
    ]) {
      expect(isPresetPlugin({ ...valid, ...patch })).toBe(false);
    }
    await expect(runPresetPlugin(valid, 'accepts', 'x'.repeat(12 * 1024 * 1024))).rejects.toThrow(
      '输入过大',
    );
    await expect(runPresetPlugin(plugin('return undefined'), 'editor', {})).rejects.toThrow(
      '无法处理',
    );
    await expect(runPresetPlugin(plugin('return ('), 'editor', {})).rejects.toThrow('运行失败');
  });
  it('无限循环只中断对应钩子，下一份请求仍能运行', async () => {
    await expect(runPresetPlugin(plugin('for(;;){}'), 'validate', {})).rejects.toThrow('运行失败');
    expect(await runPresetPlugin(plugin('return true'), 'validate', {})).toBe(true);
  }, 10000);
  it('只允许有效角色、输入来源、工具声明和有界追踪数据', async () => {
    expect((await assembled('')).pieces).toEqual([
      { role: 'user', ids: ['input'], content: '行动' },
    ]);
    for (const change of [
      "reply.pieces[0].role='tool'",
      "reply.pieces[0].ids=['private']",
      'reply.pieces=[]',
      'reply.originalTokens=-1',
      "reply.trace.random=['invalid']",
      "reply.trace.reads=['x'.repeat(513)]",
      "reply.outputTool={name:'action',field:'x',description:'a',fieldDescription:'s',url:'invalid'}",
      "reply.outputTool={name:'action',field:'constructor',description:'a',fieldDescription:'s'}",
    ])
      await expect(assembled(change)).rejects.toThrow(/工具|追踪|随机|消息/);
  });
});
