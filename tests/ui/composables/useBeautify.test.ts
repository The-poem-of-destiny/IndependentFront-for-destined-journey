import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BeautifierRule } from '@engine/types/types';
import { useBeautify } from '../../../src/ui/composables/useBeautify';

const stores = vi.hoisted(() => ({
  settings: { settings: { beautifierEnabled: true } },
  game: { activeSave: null as any },
  beautifier: { presetRules: [] as BeautifierRule[], userRules: [] as BeautifierRule[] },
  workshop: { projects: [] as any[] },
  worldbooks: { books: [] as any[] },
}));

vi.mock('../../../src/ui/stores/settings-store', () => ({
  useSettingsStore: () => stores.settings,
}));
vi.mock('../../../src/ui/stores/game-store', () => ({ useGameStore: () => stores.game }));
vi.mock('../../../src/ui/stores/beautifier-store', () => ({
  useBeautifierStore: () => stores.beautifier,
}));
vi.mock('../../../src/ui/stores/workshop-store', () => ({
  useWorkshopStore: () => stores.workshop,
}));
vi.mock('../../../src/ui/stores/worldbook-store', () => ({
  useWorldBookStore: () => stores.worldbooks,
}));

function rule(over: Partial<BeautifierRule> = {}): BeautifierRule {
  return {
    id: 'rule',
    name: 'rule',
    scope: 'maintext',
    pattern: 'x',
    flags: 'g',
    replacement: '<script>legacy()</script><style>.x{color:red}</style>',
    enabled: true,
    order: 1,
    isBuiltin: false,
    ...over,
  };
}

describe('useBeautify rule resolution', () => {
  beforeEach(() => {
    stores.settings.settings.beautifierEnabled = true;
    stores.game.activeSave = null;
    stores.beautifier.presetRules = [];
    stores.beautifier.userRules = [];
    stores.workshop.projects = [];
    stores.worldbooks.books = [];
  });

  it('returns legacy replacement markup unchanged for the isolated renderer', () => {
    stores.beautifier.userRules = [rule()];
    const { getBeautifierRules } = useBeautify();

    expect(getBeautifierRules()[0].replacement).toBe(
      '<script>legacy()</script><style>.x{color:red}</style>',
    );
  });

  it('auto-enables a preset bound to the active save entry', () => {
    stores.game.activeSave = {
      metadata: { enabledWorldBookEntries: ['fated:system_core/core'] },
    };
    stores.beautifier.presetRules = [
      rule({
        id: 'preset',
        enabled: false,
        isBuiltin: true,
        autoEnable: { worldBookEntryUids: ['fated:system_core/core'] },
      }),
    ];

    const [resolved] = useBeautify().getBeautifierRules();
    expect(resolved).toMatchObject({ id: 'preset', enabled: true, locked: true });
  });

  it('exposes the global switch without changing the rule catalog', () => {
    stores.settings.settings.beautifierEnabled = false;
    stores.beautifier.userRules = [rule()];
    const beautify = useBeautify();

    expect(beautify.isBeautifierEnabled()).toBe(false);
    expect(beautify.getBeautifierRules()).toHaveLength(1);
  });

  it('楼层美化只激活当前选中的核心、角色和附加条目，不读旧存档或禁用角色', () => {
    const ids = [
      'fated:system_core/core',
      'fated:character/active',
      'fated:character/extra',
      'fated:character/disabled',
    ];
    stores.game.activeSave = { metadata: { enabledWorldBookEntries: [ids[3]] } };
    stores.beautifier.presetRules = ids.map((uid) =>
      rule({
        id: uid,
        enabled: false,
        isBuiltin: true,
        autoEnable: { worldBookEntryUids: [uid] },
      }),
    );
    const [core, active, extra, disabled] = ids.map((uid) => ({
      uid,
      name: uid,
      keys: [],
      order: 0,
    }));
    const rules = useBeautify({
      notes: {},
      creation: {
        persona: '',
        name: '主角',
        openingPrompt: '开场',
        core,
        characters: [active],
        extraEntries: [extra],
        disabledCharacters: [disabled],
      },
    }).getBeautifierRules();
    expect(rules.map((item) => item.enabled)).toEqual([true, true, true, false]);
  });

  it('gates installed workshop regexes by the current save project selection', () => {
    stores.beautifier.userRules = [
      rule({
        id: 'workshop-rule:p1:r1',
        autoEnable: { worldBookIds: ['workshop:p1'] },
      }),
    ];
    stores.workshop.projects = [
      {
        id: 'p1',
        name: 'P1',
        description: '',
        authorName: '',
        version: '1',
        installedVersion: '1',
        tags: [],
      },
    ];
    stores.worldbooks.books = [
      {
        id: 'workshop:p1',
        partition: 'creative_workshop',
        entries: [
          { uid: 'workshop.p1:creative_workshop/first' },
          { uid: 'workshop.p1:creative_workshop/second' },
        ],
      },
    ];
    stores.game.activeSave = {
      metadata: { enabledWorldBookEntries: ['workshop.p1:creative_workshop/first'] },
    };

    expect(useBeautify().getBeautifierRules()[0].enabled).toBe(false);

    stores.game.activeSave.metadata.enabledWorldBookEntries.push(
      'workshop.p1:creative_workshop/second',
    );
    expect(useBeautify().getBeautifierRules()[0].enabled).toBe(true);
    const entries = stores.game.activeSave.metadata.enabledWorldBookEntries.map((uid: string) => ({
      uid,
      name: uid,
      keys: [],
      order: 0,
    }));
    const notes = { workshopEntries: entries.slice(0, 1) };
    const floor = useBeautify({
      creation: {
        name: '甲',
        persona: '',
        openingPrompt: '开始',
        characters: [],
        disabledCharacters: [],
        extraEntries: entries,
      },
      notes,
    });
    expect(floor.getBeautifierRules()[0].enabled).toBe(false);
    notes.workshopEntries = entries;
    expect(floor.getBeautifierRules()[0].enabled).toBe(true);
    notes.workshopEntries = [];
    expect(floor.getBeautifierRules()[0].enabled).toBe(false);
  });

  it('同 ID 用户规则在渲染路径上替换预设（F15 用户优先契约）', () => {
    stores.beautifier.presetRules = [rule({ id: 'dup', pattern: 'preset', isBuiltin: true })];
    stores.beautifier.userRules = [rule({ id: 'dup', pattern: 'user', isBuiltin: false })];

    const rules = useBeautify().getBeautifierRules();

    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ id: 'dup', pattern: 'user', isBuiltin: false });
  });

  it('用户覆盖留在原槽位，保留未覆盖的字段和后续用户规则顺序', () => {
    stores.beautifier.presetRules = [
      rule({ id: '1', name: '预设', minDepth: 2 }),
      rule({ id: '2', name: '锁定', locked: true }),
    ];
    stores.beautifier.userRules = [
      rule({ id: '3', name: '甲' }),
      rule({ id: '1', name: '覆盖' }),
      rule({ id: '2', name: '忽略' }),
      rule({ id: '4', name: '乙' }),
    ];
    const rules = useBeautify().getBeautifierRules();
    expect(rules.map((item) => item.name)).toEqual(['覆盖', '锁定', '甲', '乙']);
    expect(rules[0].minDepth).toBe(2);
    expect(stores.beautifier.presetRules[0].name).toBe('预设');
  });

  it('locked 预设不可被同 ID 用户规则替换（F15 受保护）', () => {
    stores.beautifier.presetRules = [
      rule({ id: 'sys', pattern: 'preset', isBuiltin: true, locked: true }),
    ];
    stores.beautifier.userRules = [rule({ id: 'sys', pattern: 'user', isBuiltin: false })];

    const rules = useBeautify().getBeautifierRules();

    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ id: 'sys', pattern: 'preset', locked: true });
  });
});
