import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { compareLocal, compareNative } from './compare.mjs';
import { resolve } from 'node:path';

export async function verify({ openReference, replay, assemblePrompt }, rules, save) {
  const { base, patched, data } = openReference(rules);
  const op = (...items) =>
    '离线核对<UpdateVariable><JSONPatch>' + JSON.stringify(items) + '</JSONPatch></UpdateVariable>';
  const step = (floor, ...items) => replay(rules, floor, '核对', op(...items), rules.plan.seed);
  assert.equal(data.operations.length, 19);
  assert.equal(data.stat.主角.生命值.当前, 525);
  assert.equal(data.stat.主角.生命值.上限._基础, 525);
  assert.ok(data.stat.关系列表.弗洛洛);
  assert.equal(Object.hasOwn(patched.主角, '身份'), false);
  assert.deepEqual(data.stat.主角.身份, []);
  const ready = step(data, { op: 'insert', path: '/主角/背包/银戒指', value: { 数量: 1 } });
  const transfer = { op: 'move', from: '/主角/背包/银戒指', to: '/关系列表/弗洛洛/背包/银戒指' };
  const accept = step(ready, transfer);
  const reject = step(ready);
  assert.equal(accept.stat.关系列表.弗洛洛.背包.银戒指.数量, 1);
  assert.equal(accept.stat.主角.背包.银戒指, undefined);
  assert.equal(reject.stat.主角.背包.银戒指.数量, 1);
  assert.equal(reject.stat.关系列表.弗洛洛.背包.银戒指, undefined);
  const again = step(
    accept,
    transfer,
    { op: 'replace', path: '/主角/背包', value: '非法' },
    { op: 'replace', path: '/主角/金钱', value: 8 },
  );
  assert.equal(again.stat.关系列表.弗洛洛.背包.银戒指.数量, 1);
  assert.equal(again.stat.主角.背包.银戒指, undefined);
  assert.equal(again.stat.主角.金钱, 8);
  assert.ok(again.runtime.warnings.some((message) => message.includes('移动来源不存在')));
  assert.ok(again.runtime.warnings.some((message) => message.includes('原卡字段校验')));
  assert.equal(
    again.runtime.warnings.some((message) => message.includes('金钱')),
    false,
  );
  const level = step(ready, { op: 'delta', path: '/主角/累计经验值', value: 120 });
  assert.equal(level.stat.主角.等级, 2);
  assert.ok(level.runtime.prompts.some((p) => p.id === '等级提升'));
  assert.ok(!step(level).runtime.prompts.some((p) => p.id === '等级提升'));
  const event = step(
    ready,
    { op: 'replace', path: '/事件/标题', value: '试炼' },
    { op: 'replace', path: '/事件/结束', value: true },
  );
  assert.equal(event.stat.事件.结束, false);
  assert.equal(event.stat.事件.已完成事件.length, 1);
  assert.equal(step(event).stat.事件.已完成事件.length, 1);
  assert.deepEqual(openReference(rules).data, data);
  const run = (floor, input, raw) => replay(rules, floor, input, raw, rules.plan.seed);
  const stages = { initial: rules.initial, base, patched, data, plan: rules.plan };
  const assemble = (parent, input, referenceYaml) =>
    assemblePrompt(rules, parent, [{ kind: 'opening', data }], input, {
      seed: rules.plan.seed,
      referenceYaml,
    });
  await compareLocal(ready, assemble);
  if (process.env.POD_NATIVE_CAPTURE)
    await compareNative(process.env.POD_NATIVE_CAPTURE, stages, ready, run, assemble);
  if (process.env.POD_NATIVE_EXTRA)
    await compareNative(process.env.POD_NATIVE_EXTRA, stages, ready, run, assemble, true);
  console.log(
    '离线开场与分支验证通过',
    rules.plan.version,
    data.operations.length,
    data.runtime.warnings,
  );
  if (save) {
    const dir = resolve(process.env.POD_EXPORT_DIR || '../scratch/turn-reference', rules.contentId);
    mkdirSync(dir, { recursive: true });
    for (const [name, value] of Object.entries({
      manifest: rules.plan,
      initial: rules.initial,
      base,
      patched,
      opening: data,
      ready,
      accept,
      reject,
      level,
      event,
    })) {
      const path = resolve(dir, name + '.json');
      const json = JSON.stringify(value, null, 2) + '\n';
      if (existsSync(path))
        assert.equal(readFileSync(path, 'utf8'), json, '已有快照不一致，拒绝覆盖 ' + name);
      else writeFileSync(path, json, { flag: 'wx' });
    }
    console.log('本地引擎快照（非酒馆采样）', dir);
  }
}
