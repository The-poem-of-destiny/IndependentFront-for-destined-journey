/**
 * entity-gen-parse.test.ts — 状态解析的层数 / 上限非有限回落
 *
 * 2026-11-27（L5）：`stacks` / `maxStacks` 解析不出数值时不得产出 NaN，
 * 写法与同函数 `remainingTime` 一致（非有限回落、显式 0 保留）。
 */

import { describe, it, expect } from 'vitest';
import {
  parseEntityGenOutput,
  parseStatusEffectsXML,
  parseStatusesXML,
} from '../../../src/core/agents/entity-gen-parse';

const effect = (attrs: string) =>
  `<effect owner="理查德" name="中毒" category="减益" ${attrs} timeUnit="回合">毒素侵蚀</effect>`;

describe('parseStatusEffectsXML 层数回落', () => {
  it('stacks 解析不出数值回落 1，maxStacks 跟随回落', () => {
    const [e] = parseStatusEffectsXML(effect('stacks="三层"'));
    expect(e.stacks).toBe(1);
    expect(e.maxStacks).toBe(1);
  });

  it('maxStacks 解析不出数值回落已解析的 stacks', () => {
    const [e] = parseStatusEffectsXML(effect('stacks="3" maxStacks="x"'));
    expect(e.stacks).toBe(3);
    expect(e.maxStacks).toBe(3);
  });

  it('maxStacks 回落时至少为 1（stacks 显式 0 保留）', () => {
    const [e] = parseStatusEffectsXML(effect('stacks="0" maxStacks="x"'));
    expect(e.stacks).toBe(0);
    expect(e.maxStacks).toBe(1);
  });

  it('两者都解析不出时都回落 1', () => {
    const [e] = parseStatusEffectsXML(effect('stacks="三层" maxStacks="满"'));
    expect([e.stacks, e.maxStacks]).toEqual([1, 1]);
  });

  it('合法数值与缺省行为不变', () => {
    const out = parseStatusEffectsXML(
      effect('stacks="2" maxStacks="5"') + effect('stacks="4"') + effect(''),
    );
    expect(out.map((e) => [e.stacks, e.maxStacks])).toEqual([
      [2, 5],
      [4, 4],
      [1, 1],
    ]);
  });

  it('任何输入都不产出 NaN', () => {
    const out = parseStatusEffectsXML(
      effect('stacks="三层"') + effect('maxStacks="x"') + effect('stacks="?" maxStacks="?"'),
    );
    for (const e of out) {
      expect(Number.isFinite(e.stacks)).toBe(true);
      expect(Number.isFinite(e.maxStacks)).toBe(true);
    }
  });
});

describe('parseStatusesXML 层数回落', () => {
  it('stacks / maxStacks 解析不出数值时回落 1，不产出 NaN', () => {
    const out = parseStatusesXML(
      '<status name="中毒" category="减益" stacks="三层" maxStacks="x">毒素侵蚀</status>' +
        '<status name="祝福" category="增益" stacks="2" maxStacks="5">庇佑</status>',
    );
    expect(out.map((s) => [s.name, s.stacks, s.maxStacks])).toEqual([
      ['中毒', 1, 1],
      ['祝福', 2, 5],
    ]);
  });

  it('P2-35: remainingTime 显式 0 保留，非数字回退 60', () => {
    const out = parseStatusesXML(
      '<status name="瞬息" category="特殊" remainingTime="0" timeUnit="回合">当回合</status>' +
        '<status name="永恒" category="增益" remainingTime="永久" timeUnit="分钟">持续</status>',
    );
    expect(out[0].remainingTime).toBe(0);
    expect(out[1].remainingTime).toBe(60);
  });
});

describe('P2-34 / P2-35: 登神神国属性解析与技能/装备数值防 NaN', () => {
  it('P2-34: parseAscensionXML 兼容属性式、自闭合与子标签式 <kingdom>', () => {
    const attrPaired = parseEntityGenOutput(
      '<entity_result><ascension enabled="true" path="星穹" description="星辰之道">' +
        '<kingdom_info name="干扰" description="干扰" />' +
        '<kingdom name="星界神国" description="无垠星海"></kingdom>' +
        '</ascension></entity_result>',
    );
    expect(attrPaired.ascension?.divineKingdom).toEqual({
      name: '星界神国',
      description: '无垠星海',
    });

    const selfClosing = parseEntityGenOutput(
      '<entity_result><ascension enabled="true" path="星穹" description="星辰之道">' +
        '<kingdom name="暮光圣域" description="永夜微光" />' +
        '</ascension></entity_result>',
    );
    expect(selfClosing.ascension?.divineKingdom).toEqual({
      name: '暮光圣域',
      description: '永夜微光',
    });

    const nestedTags = parseEntityGenOutput(
      '<entity_result><ascension enabled="true" path="星穹" description="星辰之道">' +
        '<kingdom><name>辉耀天国</name><description>白昼永恒</description></kingdom>' +
        '</ascension></entity_result>',
    );
    expect(nestedTags.ascension?.divineKingdom).toEqual({
      name: '辉耀天国',
      description: '白昼永恒',
    });
  });

  it('P2-35: 技能 cost_amount/cooldown 与装备 durability 遇非数字不写入 NaN，显式 0 保留', () => {
    const parsed = parseEntityGenOutput(
      '<entity_result>' +
        '<skills>' +
        '<skill name="乱码技" type="active" cost_type="MP" cost_amount="无" cooldown="无">测试</skill>' +
        '<skill name="瞬发技" type="active" cost_type="MP" cost_amount="0" cooldown="0">测试</skill>' +
        '</skills>' +
        '<equipment>' +
        '<equip slot="武器" name="永固剑" durability="无限">剑</equip>' +
        '<equip slot="护甲" name="破损甲" durability="0">甲</equip>' +
        '</equipment>' +
        '</entity_result>',
    );
    expect(parsed.skills[0].cost).toEqual({ type: 'MP', amount: 0 });
    expect(parsed.skills[0].cooldown).toBeUndefined();
    expect(parsed.skills[1].cost).toEqual({ type: 'MP', amount: 0 });
    expect(parsed.skills[1].cooldown).toBe(0);
    expect(parsed.equipment[0].durability).toBeUndefined();
    expect(parsed.equipment[1].durability).toBe(0);
  });
});
