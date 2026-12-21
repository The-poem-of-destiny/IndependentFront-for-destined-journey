import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { parse, stringify } from 'yaml';

// 清单由采样端记录。旧版原生请求没有版本证据，不能拿本轮清单替它补签。
function requireCaptureVersion(dir, plan) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8'));
  } catch {
    throw new Error(
      '缺少可读的原生采样 manifest.json。旧版采样仅供历史复核，请使用新版预设重新采样',
    );
  }
  for (const key of ['presetId', 'model', 'seed'])
    if (manifest?.[key] !== plan[key]) throw new Error('原生采样配置不匹配 · ' + key);
  for (const [key, hash] of Object.entries(plan.hashes))
    if (manifest.hashes?.[key] !== hash) throw new Error('原生采样版本不匹配 · ' + key);
}

const referenceYaml = (value) => stringify(value, { blockQuote: 'literal' });
function statusOf(text) {
  const parts = [
    ...text.matchAll(/<status_current_variables>\s*([世{][\s\S]*?)<\/status_current_variables>/g),
  ];
  assert.equal(parts.length, 1, '需要唯一的当前变量展示');
  return parts[0];
}

/** 没有原生采样时也要跑过正式预设组装，逐项核对仅序列化格式不同的 A/B 投影。 */
export async function compareLocal(ready, assemble) {
  const action = '离线核对随身物品。';
  const yaml = await assemble(ready, action, referenceYaml);
  const json = await assemble(ready, action);
  const inspect = ({ messages, trace }, decode) => {
    assert.ok(trace.sources.length, '未记录消息来源');
    assert.equal(trace.sources.filter((source) => source.ids.includes('input')).length, 1);
    const text = messages.map((message) => message.content).join('\n');
    assert.equal(text.split(action).length, 2, '当前行动缺失或重复');
    const status = statusOf(text);
    const view = decode(status[1]);
    assert.equal(view.主角.背包.银戒指.数量, 1);
    assert.equal(view.事件, undefined);
    return {
      messages: messages.map(({ role, content }) => ({
        role,
        content: content.replace(status[0], '{status}'),
      })),
      view,
      active: trace.active,
      random: trace.random,
    };
  };
  assert.ok(
    isDeepStrictEqual(inspect(yaml, parse), inspect(json, JSON.parse)),
    '同种子本地 A/B 消息或投影不一致',
  );
  console.log(
    '本地预设 A/B 投影一致',
    json.trace.preset,
    yaml.trace.estimatedTokens,
    json.trace.estimatedTokens,
  );
}

// 日志只定位角色、来源和差异偏移，不输出角色卡和玩家回复。
const maskPools = (s) => s.replace(/<(性格池|命名池)>[\s\S]*?<\/\1>/g, '{$1}');
function comparePrompt({ messages, trace }, reference, ids) {
  assert.deepEqual(
    trace.active.map((a) => a.id),
    ids,
    '世界书激活顺序差异',
  );
  assert.equal(messages.length, reference.length, '请求消息数量差异');
  for (const [i, m] of messages.entries()) {
    assert.equal(m.role, reference[i].role, '消息角色差异 ' + i);
    const a = maskPools(m.content);
    const b = maskPools(reference[i].content);
    if (a !== b) {
      let offset = 0;
      while (offset < a.length && a[offset] === b[offset]) offset++;
      throw new Error(
        '请求差异，消息 ' + i + '，偏移 ' + offset + '，来源 ' + trace.sources[i].ids.join(','),
      );
    }
  }
  assert.equal(trace.sources.filter((s) => s.ids.includes('input')).length, 1, '输入重复');
  console.log('提示逐条对照通过，估计输入 ' + trace.estimatedTokens + ' tokens');
}

// 只读取隔离酒馆导出的测试数据。禁止把私人聊天记录当作测试输入。
export async function compareNative(dir, stages, ready, run, assemble, extra = false) {
  requireCaptureVersion(dir, stages.plan);
  const { initial, base: normalized, patched, data: opening } = stages;
  let reference;
  const referenceMessages = new Map();
  for (const format of ['A', 'B'])
    for (const branch of extra ? ['extra'] : ['accept', 'refuse']) {
      const root = resolve(dir, format + '-' + branch);
      const read = (key) => JSON.parse(readFileSync(resolve(root, key + '.json'), 'utf8'));
      assert.deepEqual(
        readdirSync(root).filter((f) => /^request-/.test(f)),
        ['request-1.json'],
      );
      const active = read('lore').flat();
      for (const id of [482950, 567846, 796045, 827154, 232400])
        assert.ok(active.includes(id), '未激活 ' + id);
      for (const id of [282568, 156640])
        assert.ok(!active.includes(id), '额外模型项被误激活 ' + id);
      const msgs = read('request-1').messages;
      const text = msgs.map((m) => m.content).join('\n');
      const chat = read('result').chat;
      assert.equal(text.split(chat.at(-2).mes).length, 2);
      const status = statusOf(text);
      // EJS 独立随机池不受页面 Math.random 的种子约束。其余消息逐条比较。
      const fixed = msgs.map((m) => ({
        ...m,
        content: m.content
          .replace(status[0], '{status}')
          .replace(/<(性格池|命名池)>[\s\S]*?<\/\1>/g, '{$1}'),
      }));
      if (format === 'A') referenceMessages.set(branch, fixed);
      else
        assert.ok(
          isDeepStrictEqual(fixed, referenceMessages.get(branch)),
          '除状态与两个随机池以外的消息不一致',
        );
      const view = format === 'A' ? parse(status[1]) : JSON.parse(status[1]);
      if (!reference) reference = view;
      assert.ok(isDeepStrictEqual(view, reference), '原生 A/B 组变量投影不一致');
      assert.equal(view.主角.背包.银戒指.数量, 1);
      assert.equal(view.事件, undefined);
      assert.ok(!text.includes('隐藏回归样本'));
      const base = structuredClone(ready);
      if (extra) base.stat.主角.背包.隐藏回归样本 = { ...base.stat.主角.背包.银戒指, _隐藏: true };
      const yaml = format === 'A' ? referenceYaml : undefined;
      comparePrompt(await assemble(base, chat.at(-2).mes, yaml), msgs, active);
      const result = run(base, chat.at(-2).mes, read('reply'));
      const trace = read('opening').trace;
      for (const [event, expected] of [
        ['mag_variable_initialized', initial],
        ['mag_command_parsed', normalized],
        ['mag_variable_update_ended', patched],
        ['mag_variable_update_ended_for_zod', opening.stat],
      ]) {
        const state = trace.find((row) => row[0] === event)[1].stat_data;
        // MVU 在命令处理期间挂载临时 display_data，在最终消息写入前撤掉。
        delete state.$internal;
        assert.ok(isDeepStrictEqual(state, expected), '开场事件不一致 ' + event);
      }
      for (const [name, floor] of [
        ['opening', opening],
        ['prepared', base],
        ['result', result],
      ]) {
        const original = read(name).chat.at(-1);
        const vars = original.variables[original.swipe_id ?? 0];
        assert.ok(isDeepStrictEqual(floor.stat, vars.stat_data), name + ' 游戏变量差异');
        assert.ok(isDeepStrictEqual(floor.runtime.date, vars.date), name + ' 消息变量差异');
      }
      console.log(
        format,
        branch,
        msgs.length +
          ' 条消息，' +
          active.length +
          ' 条激活，状态块 ' +
          status[1].length +
          ' 字符，三阶段快照一致',
      );
    }
}
