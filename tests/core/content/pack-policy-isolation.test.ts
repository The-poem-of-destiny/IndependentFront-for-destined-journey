/**
 * pack-policy-isolation.test.ts — P1-6 / P1-7 / P2-10 双块物理隔离与保留 ID 回归测试
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  hasOfficialWorldBookUid,
  isProtectedFixedLoreKey,
  isReservedOfficialBeautifierRuleId,
  stripProtectedFixedLore,
  validateWorkshopSubmissionPayload,
  validateWorkshopSubmissionRegex,
} from '../../../src/core/content/pack-policy-runtime';
import {
  installRuntimePack,
  isProtectedPackBeautifierRuleId,
} from '../../../src/core/content/pack-runtime';
import type { ContentPack } from '../../../src/core/types/types-content';

afterEach(() => {
  installRuntimePack(undefined, false);
});

describe('P1-7: 内置与受保护内容包美化规则保留 ID（含锁包态）', () => {
  it('拦截核心内置规则 ID 及 builtin-* / builtin:* 前缀', () => {
    expect(isReservedOfficialBeautifierRuleId('builtin-dialogue-card')).toBe(true);
    expect(isReservedOfficialBeautifierRuleId('builtin-kill-proliferation')).toBe(true);
    expect(isReservedOfficialBeautifierRuleId('builtin-any-new')).toBe(true);
    expect(isReservedOfficialBeautifierRuleId('builtin:item_info')).toBe(true);
    expect(isReservedOfficialBeautifierRuleId('builtin:task_info')).toBe(true);
    expect(isReservedOfficialBeautifierRuleId('user-custom-rule')).toBe(false);
  });

  it('受保护包锁定态下仍可凭借 ownedBeautifierRuleIds 识别包内规则 ID', () => {
    installRuntimePack(undefined, true, {
      bookIds: ['world_setting'],
      presetIds: ['official-preset'],
      beautifierRuleIds: ['pack-secret-card'],
    });
    expect(isProtectedPackBeautifierRuleId('pack-secret-card')).toBe(true);
    expect(isReservedOfficialBeautifierRuleId('pack-secret-card')).toBe(true);
    expect(isReservedOfficialBeautifierRuleId('user-custom-card')).toBe(false);
  });

  it('从解锁态切回锁定态（payload=undefined, protected=true）保留已记录的规则 ID', () => {
    const pack: ContentPack = {
      formatVersion: 1,
      packId: 'official-test',
      packVersion: '1.0.0',
      beautifierRules: {
        version: 1,
        rules: [
          {
            id: 'pack-unlocked-rule',
            name: '受保护规则',
            scope: 'maintext',
            pattern: 'x',
            flags: 'g',
            replacement: 'y',
            enabled: true,
            order: 0,
            isBuiltin: true,
          },
        ],
      },
    };
    installRuntimePack(pack, true);
    expect(isReservedOfficialBeautifierRuleId('pack-unlocked-rule')).toBe(true);

    // 模拟租约过期锁包：未传 beautifierRuleIds 时保留先前已识别集合
    installRuntimePack(undefined, true);
    expect(isReservedOfficialBeautifierRuleId('pack-unlocked-rule')).toBe(true);
  });
});

describe('P1-6: 工坊投稿校验与 sourceUid 洗白拦截', () => {
  it('hasOfficialWorldBookUid 同时检测 uid、sourceUid 与 extra.workshop.sourceUid', () => {
    expect(
      hasOfficialWorldBookUid([
        { uid: 'workshop.p1:creative_workshop/x', sourceUid: 'fated:dlc/1' },
      ]),
    ).toBe(true);
    expect(
      hasOfficialWorldBookUid({
        entries: [
          {
            uid: 'workshop.p1:creative_workshop/x',
            extra: { workshop: { sourceUid: 'placeholder:world_setting/intro' } },
          },
        ],
      }),
    ).toBe(true);
    expect(hasOfficialWorldBookUid([{ uid: 0, comment: '纯自制', content: '自定义内容' }])).toBe(
      false,
    );
  });

  it('validateWorkshopSubmissionPayload 拦截整包、信封、builtIn、保留书 ID 与官方 UID', () => {
    expect(validateWorkshopSubmissionPayload({ ciphertextB64: 'abc' }).ok).toBe(false);
    expect(validateWorkshopSubmissionPayload({ packId: 'p', worldBooks: [] }).ok).toBe(false);
    expect(validateWorkshopSubmissionPayload({ builtIn: true, entries: [] }).ok).toBe(false);
    expect(validateWorkshopSubmissionPayload({ id: 'system_core', entries: [] }).ok).toBe(false);
    expect(
      validateWorkshopSubmissionPayload([{ uid: 'fated:system_core/dalian', content: 'secret' }])
        .ok,
    ).toBe(false);
    expect(
      validateWorkshopSubmissionPayload([{ uid: 1, comment: '正常条目', content: 'ok' }]).ok,
    ).toBe(true);
  });

  it('validateWorkshopSubmissionRegex 拦截官方保留美化规则 ID 与 isBuiltin: true', () => {
    expect(
      validateWorkshopSubmissionRegex([{ id: 'builtin-dialogue-card', findRegex: 'x' }]).ok,
    ).toBe(false);
    expect(validateWorkshopSubmissionRegex([{ id: 'my-rule', isBuiltin: true }]).ok).toBe(false);
    expect(
      validateWorkshopSubmissionRegex({ rules: [{ id: 'builtin:item_info', pattern: 'x' }] }).ok,
    ).toBe(false);
    expect(validateWorkshopSubmissionRegex([{ id: 'user-rule-1', findRegex: '/a/g' }]).ok).toBe(
      true,
    );
  });
});

describe('P2-10: isProtectedFixedLoreKey 正确识别非 fated: 命名空间受保护条目', () => {
  it('按受保护包条目 UID / 命名空间剥离，不再把命名空间前缀误当 book.id', () => {
    const pack: ContentPack = {
      formatVersion: 1,
      packId: 'dlc-pack',
      packVersion: '1.0.0',
      worldBooks: [
        {
          id: 'dlc_book_id',
          name: '扩展包书',
          partition: 'dlc',
          builtIn: true,
          entries: [
            {
              uid: 'dlcpack:dlc/secret_intro',
              name: '机密设定',
              content: '机密正文',
              enabled: true,
              key: [],
              keysecondary: [],
              selectiveLogic: 0,
              order: 1,
              position: 0,
            },
          ],
        },
      ],
    };
    installRuntimePack(pack, true);

    expect(isProtectedFixedLoreKey('dlcpack:dlc/secret_intro')).toBe(true);
    expect(isProtectedFixedLoreKey('dlcpack:dlc/another')).toBe(true);
    expect(isProtectedFixedLoreKey('fated:world_setting/intro')).toBe(true);
    expect(isProtectedFixedLoreKey('user:world_setting/my_note')).toBe(false);
    // 受保护内容包模式下，创意工坊条目同样纳入 fixedLore 剥离保护
    expect(isProtectedFixedLoreKey('workshop.p1:creative_workshop/item')).toBe(true);

    const stripped = stripProtectedFixedLore({
      'dlcpack:dlc/secret_intro': {
        text: '机密正文',
        sourceHash: 'h1',
        definitionSources: {},
      },
      'workshop.p1:creative_workshop/item': {
        text: '工坊受保护设定',
        sourceHash: 'h3',
        definitionSources: {},
      },
      'user:world_setting/my_note': {
        text: '玩家自建',
        sourceHash: 'h2',
        definitionSources: {},
      },
    });
    expect(stripped).toEqual({
      'user:world_setting/my_note': {
        text: '玩家自建',
        sourceHash: 'h2',
        definitionSources: {},
      },
    });

    // 纯本地非受保护且非严格模式下，工坊条目不被误当成受保护键
    installRuntimePack(undefined, false);
    expect(isProtectedFixedLoreKey('workshop.p1:creative_workshop/item')).toBe(false);
  });
});
