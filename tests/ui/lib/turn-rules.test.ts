// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { openReference, replay } from '@engine/turn/replay';
import { settle } from '@engine/turn/settle';
import type { ContentPack, TurnPresetCatalog } from '@engine/types/types-content';
import { loadReferenceRules } from '@ui/lib/turn-rules';

function pack(runtime?: TurnPresetCatalog['runtime']): ContentPack {
  return {
    packId: 'test',
    worldBooks: [
      {
        partition: 'variable',
        entries: [
          {
            uid: 'sample:variable/view',
            key: [],
            keysecondary: [],
            enabled: true,
            content: '测试展示',
            extra: { turn: { projection: true } },
          },
        ],
      },
    ],
    turnPresets: { items: [], defaultId: 'test', runtime },
  } as unknown as ContentPack;
}

afterEach(() => installRuntimePack(undefined, false));

describe('正式原卡入口', () => {
  it('区分未安装、受保护包已锁定与已安装旧包，不从本机回退', async () => {
    installRuntimePack(undefined, false);
    await expect(loadReferenceRules()).rejects.toThrow('安装');
    installRuntimePack(undefined, true);
    await expect(loadReferenceRules()).rejects.toThrow('解锁');
    installRuntimePack(pack(), false);
    await expect(loadReferenceRules()).rejects.toThrow('更新内容包');
  });

  it('校验整份原卡资料后才允许执行规则', async () => {
    installRuntimePack(
      pack({ apiVersion: 1, sample: '{}', module: 'throw new Error("禁止求值");' }),
      true,
    );
    await expect(loadReferenceRules()).rejects.toThrow('不匹配');
  });

  // 私有运行资料在本地按需提供，公开仓不携带真实样本或正文。
  const path = process.env.POD_CARD_RUNTIME;
  it.skipIf(!path)('真实规则逐项校验，原卡自动化决定最终保存的字段', async () => {
    installRuntimePack(pack(JSON.parse(readFileSync(path!, 'utf8'))), true);
    const rules = await loadReferenceRules();
    const opening = openReference(rules).data;
    const operations = [
      { op: 'insert', path: '/主角/背包/测试铁', value: { 数量: 2 } },
      { op: 'replace', path: '/主角/背包', value: '格式错误' },
      { op: 'replace', path: '/主角/金钱', value: 8 },
      {
        op: 'insert',
        path: '/关系列表/同伴乙',
        value: { 在场: false, 背包: { 测试物: { 数量: 1 } } },
      },
      { op: 'move', from: '/主角/背包/测试铁', to: '/关系列表/同伴乙/背包/新名' },
      { op: 'replace', path: '/扩展/数值', value: 10 },
      { op: 'delta', path: '/扩展/数值', value: 5 },
      { op: 'replace', path: '/事件/信号', value: ['测试'] },
      { op: 'replace', path: '/主角/属性', value: { 力量: 4 } },
    ];
    const raw =
      '核对<UpdateVariable><JSONPatch>' +
      JSON.stringify(operations) +
      '</JSONPatch></UpdateVariable>';
    const patched = settle(opening.stat, raw, rules.normalize);
    expect(patched.stat.扩展).toEqual({ 数值: 15 });
    const floor = replay(rules, opening, '核对', raw, 2);
    expect(floor.runtime.warnings).toContainEqual(
      expect.stringMatching(/操作 2 .*原卡字段校验.*跳过/),
    );
    expect(floor.stat).not.toHaveProperty('扩展');
    expect(floor.stat).not.toHaveProperty('主角.背包.测试铁');
    expect(floor.stat).toMatchObject({
      主角: { 金钱: 8, 属性: { 力量: 4 } },
      关系列表: { 同伴乙: { 背包: { 测试物: { 数量: 1 }, 新名: { 数量: 2 } } } },
      事件: { 信号: ['测试'] },
    });
    expect(opening.stat).not.toHaveProperty('关系列表.同伴乙');
    installRuntimePack(undefined, true);
    expect(() => settle(opening.stat, raw, rules.normalize)).toThrow('锁定');
  });

  it.skipIf(!path)('已核验的规则可还原开场，切换或锁定使旧引用失效', async () => {
    const runtime = JSON.parse(readFileSync(path!, 'utf8'));
    const source = pack(runtime);
    installRuntimePack(source, true);
    const [one, two] = await Promise.all([loadReferenceRules(), loadReferenceRules()]);
    expect(one).toBe(two);
    const opening = openReference(one).data;
    expect(opening.operations.length).toBeGreaterThan(0);
    expect(opening.contentId).toBe(one.contentId);
    const next = replay(
      one,
      opening,
      '观察',
      '停留<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>',
      125,
    );
    expect(next.text).toBe('停留');
    installRuntimePack(undefined, true);
    expect(() => one.normalize(opening.stat)).toThrow('锁定');
    installRuntimePack(source, false);
    const other = await loadReferenceRules();
    expect(other).not.toBe(one);
    // 两次开场的内容应相同，保护标记则必须跟随各自的包。
    expect(opening.runtime.protectedContent).toBe(true);
    const unprotected = openReference(other).data;
    expect(unprotected.runtime).not.toHaveProperty('protectedContent');
    expect({
      ...unprotected,
      runtime: { ...unprotected.runtime, protectedContent: true },
    }).toEqual(opening);
    installRuntimePack(pack({ ...runtime, sample: runtime.sample + ' ' }), false);
    expect(() => other.normalize(opening.stat)).toThrow('切换');
    await expect(loadReferenceRules()).rejects.toThrow('不匹配');
  });
});
