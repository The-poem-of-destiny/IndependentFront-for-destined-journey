// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { installRuntimePack } from '@engine/content/pack-runtime';
import { openReference, replay } from '@engine/turn/replay';
import type { ContentPack, TurnPresetCatalog } from '@engine/types/types-content';
import { loadReferenceRules } from '@ui/lib/turn-rules';

function pack(runtime?: TurnPresetCatalog['runtime']): ContentPack {
  return {
    packId: 'test',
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
    expect(openReference(other).data).toEqual(opening);
    installRuntimePack(pack({ ...runtime, sample: runtime.sample + ' ' }), false);
    expect(() => other.normalize(opening.stat)).toThrow('切换');
    await expect(loadReferenceRules()).rejects.toThrow('不匹配');
  });
});
