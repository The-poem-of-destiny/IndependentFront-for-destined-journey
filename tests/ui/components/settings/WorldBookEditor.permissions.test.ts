/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import WorldBookEditor from '../../../../src/ui/components/settings/WorldBookEditor.vue';
import type { WorldBook, WorldBookEntry } from '@engine/types/types';
import { getEntriesForAgent } from '@engine/content/worldbook-loader';
import { ref } from 'vue';
import { cardSettingsKey } from '@ui/components/settings/card-settings';
import { setEngineSettingsProvider } from '@engine/runtime/engine-settings';
import { userLore } from '@engine/turn/prompt/user-lore';

const wrappers: VueWrapper[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));
function book(patch: Partial<WorldBook> = {}): WorldBook {
  const entry: WorldBookEntry = {
    uid: 'user:world_setting/agreement_abc',
    name: '约定',
    content: '原始正文',
    enabled: true,
    key: [],
    keysecondary: [],
    selectiveLogic: 0,
    order: 1,
    position: 0,
    extra: { lore: { audiences: ['char_gen'], summary: '保留的摘要' } },
  };
  return {
    id: 'user',
    name: '自建书',
    partition: 'world_setting',
    builtIn: false,
    lore: { category: '设定' },
    entries: [entry],
    ...patch,
  };
}
function editor(source = book(), readonly = false, card = false) {
  const wrapper = mount(WorldBookEditor, {
    props: { book: source, readonly },
    global: { provide: { [cardSettingsKey as symbol]: ref(card) } },
  });
  wrappers.push(wrapper);
  return wrapper;
}

describe('原卡独立世界书', () => {
  it.each(['system_core', 'character'] as const)(
    '内置 %s 按档选择，自建同分区仍可单独启用',
    (partition) => {
      const builtIn = editor(book({ builtIn: true, partition }), false, true);
      expect(builtIn.text()).toContain('创建角色时选择');
      expect(builtIn.text()).toContain('按纯文本读取');
      expect(builtIn.find('.batch-btn').exists()).toBe(false);
      expect(builtIn.find('input[aria-label="启用 约定"]').exists()).toBe(false);
      const custom = editor(book({ partition }), false, true);
      expect(custom.text()).toContain('不执行 EJS 模板或宏');
      expect(custom.find('input[aria-label="本书参与正文"]').exists()).toBe(true);
      expect(custom.find('input[aria-label="启用 约定"]').exists()).toBe(true);
    },
  );
  it.each([true, false])('正文与条目名按当前开关过滤且保留源书，开启状态 %s', (enabled) => {
    const source = book();
    const entry = source.entries[0];
    entry.extra = { lore: { audiences: ['story'] } };
    entry.name = '书名<nsfw>私密名字</nsfw>';
    entry.content = '<nsfw>私密文本</nsfw><sfw>公开文本</sfw>';
    const before = structuredClone(source);
    setEngineSettingsProvider(() => ({ nsfwContent: enabled }));
    try {
      const lines = lore(source);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(enabled ? '私密文本' : '公开文本');
      expect(lines[0]).not.toContain(enabled ? '公开文本' : '私密文本');
      expect(lines[0].includes('私密名字')).toBe(enabled);
      expect(source).toEqual(before);
      entry.content = enabled ? '<sfw>公开</sfw>' : '<nsfw>私密</nsfw>';
      expect(lore(source)).toEqual([]);
    } finally {
      setEngineSettingsProvider(undefined);
    }
  });

  function lore(saved: WorldBook, recentText = '') {
    return userLore(
      [saved],
      [],
      {
        user: '旅人',
        character: '角色',
        preset: '测试',
        context: 4096,
        sampling: {},
        blocks: [],
        lore: [],
        regex: [],
        projection: 1,
      },
      { recentText, location: '' },
      new Set(),
    ).lore;
  }
  it('指南中的常驻资料和关键词资料按条件加入，模板保留为文本', () => {
    const source = book();
    const entry = source.entries[0];
    entry.extra = { lore: { audiences: ['story'] } };
    entry.name = '港口历法';
    entry.content = '每月初一，港口所有渡船停航一天。';
    source.entries.push({
      ...entry,
      uid: 'user:world_setting/port',
      name: '雾灯港',
      key: ['雾灯港'],
      content: '蓝色引航灯 <%= 1 + 1 %>',
      order: 2,
    });
    expect(lore(source, '我在城中散步')).toEqual([expect.stringContaining('停航一天')]);
    const lines = lore(source, '我准备从雾灯港乘船');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]).资料).toBe('蓝色引航灯 <%= 1 + 1 %>');
  });
  it('整书参与正文按条保留原读取范围，关闭和重新开启均改变实际提示', async () => {
    const source = book();
    source.entries.push({
      ...structuredClone(source.entries[0]),
      uid: 'user:world_setting/second',
      name: '佣兵',
      content: '新的约定',
      extra: { lore: { audiences: ['direct_cached', 'entity_gen'] } },
    });
    const wrapper = editor(source, false, true);
    expect(wrapper.text()).not.toMatch(/Agent|大纲生成|直出主生成/);
    expect(lore(source)).toHaveLength(1);
    const toggle = wrapper.get('input[aria-label="本书参与正文"]');
    expect((toggle.element as HTMLInputElement).indeterminate).toBe(true);
    const saved = () => wrapper.emitted('update')!.slice(-1)[0][0] as WorldBook;
    await toggle.setValue(true);
    expect(lore(saved())).toHaveLength(2);
    expect(saved().entries[1].extra?.lore?.audiences).toEqual(['direct_cached', 'entity_gen']);
    await toggle.setValue(false);
    expect(lore(saved())).toEqual([]);
    expect(saved().entries.map((e) => e.extra?.lore?.audiences)).toEqual([
      ['char_gen'],
      ['entity_gen'],
    ]);
    expect(saved().entries[0].extra?.lore?.summary).toBe('保留的摘要');
    await toggle.setValue(true);
    expect(lore(saved())).toHaveLength(2);
    expect(source.entries[0].extra?.lore?.audiences).toEqual(['char_gen']);
  });
  it.each(['story', 'direct_main', 'direct_cached'])(
    '条目兼容 %s，编辑正文不改读取范围，取消勾选后重开不再注入',
    async (route) => {
      const source = book();
      source.entries[0].extra!.lore!.audiences = [route, 'char_gen'];
      const wrapper = editor(source, false, true);
      await wrapper.get('button[aria-label="编辑 约定"]').trigger('click');
      const saved = () => wrapper.emitted('update')!.slice(-1)[0][0] as WorldBook;
      const choice = 'input[aria-label="本条参与正文"]';
      expect((wrapper.get(choice).element as HTMLInputElement).checked).toBe(true);
      await wrapper.get('#edit-content').setValue('更新的正文');
      await wrapper.get('button.btn-primary').trigger('click');
      expect(saved().entries[0].extra?.lore?.audiences).toEqual([route, 'char_gen']);
      expect(lore(saved()).join('')).toContain('更新的正文');
      await wrapper.get('button[aria-label="编辑 约定"]').trigger('click');
      await wrapper.get(choice).setValue(false);
      await wrapper.get('button.btn-primary').trigger('click');
      expect(lore(saved())).toEqual([]);
      expect(saved().entries[0].extra?.lore?.audiences).toEqual(['char_gen']);
      const reopened = editor(saved(), false, true);
      await reopened.get('button[aria-label="编辑 约定"]').trigger('click');
      expect((reopened.get(choice).element as HTMLInputElement).checked).toBe(false);
    },
  );

  it('P2-8: 原卡「参与正文」开启时同步补齐 direct_main，角色分区同步补齐 entity_gen', async () => {
    const worldBook = book({ partition: 'world_setting' });
    worldBook.entries[0].extra!.lore!.audiences = [];
    const w1 = editor(worldBook, false, true);
    await w1.get('input[aria-label="本书参与正文"]').setValue(true);
    const saved1 = w1.emitted('update')!.slice(-1)[0][0] as WorldBook;
    expect(saved1.entries[0].extra?.lore?.audiences).toEqual(['story', 'direct_main']);
    expect(getEntriesForAgent('direct_main', [saved1])).toHaveLength(1);

    const charBook = book({ partition: 'character' });
    charBook.entries[0].extra!.lore!.audiences = [];
    const w2 = editor(charBook, false, true);
    await w2.get('input[aria-label="本书参与正文"]').setValue(true);
    const saved2 = w2.emitted('update')!.slice(-1)[0][0] as WorldBook;
    expect(saved2.entries[0].extra?.lore?.audiences).toEqual([
      'story',
      'direct_main',
      'entity_gen',
    ]);
    expect(getEntriesForAgent('entity_gen', [saved2])).toHaveLength(1);
  });
});

describe('WorldBookEditor 读取范围权限（长期回归）', () => {
  it('直出读取范围只使用实际执行身份，所选条目能被主生成读取', async () => {
    const source = book();
    source.entries[0].extra!.lore!.audiences = [];
    const wrapper = editor(source);
    const choices = wrapper.findAll('input[aria-label^="允许直出主生成"]');
    for (const choice of choices) {
      await choice.setValue(true);
      const updates = wrapper.emitted('update')!;
      const saved = updates[updates.length - 1][0] as WorldBook;
      expect(getEntriesForAgent('direct_main', [saved]).map((entry) => entry.uid)).toEqual([
        source.entries[0].uid,
      ]);
      await choice.setValue(false);
    }
    expect(choices).toHaveLength(1);
  });

  it.each(['本书', '本条'] as const)('%s 可显示并撤销此前保存的缓存直出读取范围', async (scope) => {
    const source = book();
    source.entries[0].extra!.lore!.audiences = ['direct_cached'];
    const wrapper = editor(source);
    if (scope === '本条') await wrapper.get('button[aria-label="编辑 约定"]').trigger('click');
    expect(wrapper.find('input[aria-label*="缓存优化"]').exists()).toBe(false);
    const choice = wrapper.get(`input[aria-label="允许直出主生成读取${scope}"]`);
    expect((choice.element as HTMLInputElement).checked).toBe(true);
    await choice.setValue(false);
    if (scope === '本条') await wrapper.get('button.btn-primary').trigger('click');
    const updates = wrapper.emitted('update')!;
    const saved = updates[updates.length - 1][0] as WorldBook;
    expect(saved.entries[0].extra?.lore?.audiences).toEqual([]);
    expect(getEntriesForAgent('direct_main', [saved])).toEqual([]);
    expect(getEntriesForAgent('story', [saved])).toEqual([]);
    expect(source.entries[0].extra?.lore?.audiences).toEqual(['direct_cached']);
    if (scope === '本条') {
      await wrapper.get('button[aria-label="编辑 约定"]').trigger('click');
      await wrapper.get(`input[aria-label="允许直出主生成读取${scope}"]`).setValue(true);
      await wrapper.get('button.btn-primary').trigger('click');
    } else await choice.setValue(true);
    const latest = updates[updates.length - 1][0] as WorldBook;
    expect(latest.entries[0].extra?.lore?.audiences).toEqual(['direct_main']);
    expect(getEntriesForAgent('direct_main', [latest])).toHaveLength(1);
  });

  it('同次打开连续多选和取消时以当前条目为准，重新打开保留全部选择', async () => {
    const source = book();
    source.entries.push({
      ...structuredClone(source.entries[0]),
      uid: 'user:world_setting/second',
    });
    const before = structuredClone(source);
    const wrapper = editor(source);
    const audience = (name: string) => wrapper.get(`input[aria-label="允许${name}读取本书"]`);

    // 父组件保存后不回传新 props，模拟实际 WorldBookSection 的行为。
    await audience('资料选择').setValue(true);
    await audience('正文生成').setValue(true);
    await audience('大纲生成').setValue(true);
    await audience('资料选择').setValue(false);
    await audience('实体生成').setValue(true);

    const updates = wrapper.emitted('update')!;
    const saved = JSON.parse(JSON.stringify(updates[updates.length - 1][0])) as WorldBook;
    for (const entry of saved.entries) {
      expect(entry.extra?.lore?.audiences).toEqual([
        'char_gen',
        'story',
        'plot_outline',
        'entity_gen',
      ]);
      expect(entry.extra?.lore?.summary).toBe('保留的摘要');
      expect(entry.content).toBe('原始正文');
    }
    for (const name of ['正文生成', '大纲生成', '实体生成']) {
      expect((audience(name).element as HTMLInputElement).checked).toBe(true);
    }
    expect((audience('资料选择').element as HTMLInputElement).checked).toBe(false);
    expect(source).toEqual(before);

    const reopened = editor(saved);
    for (const name of ['正文生成', '大纲生成', '实体生成']) {
      expect(
        (reopened.get(`input[aria-label="允许${name}读取本书"]`).element as HTMLInputElement)
          .checked,
      ).toBe(true);
    }
    await audience('正文生成').setValue(false);
    expect(saved.entries[0].extra?.lore?.audiences).toContain('story');
  });

  it('修改读取范围写入每个条目，保留其他元数据与正文，不修改传入对象', async () => {
    const source = book();
    const before = structuredClone(source);
    const wrapper = editor(source);
    await wrapper.get('input[aria-label="允许资料选择读取本书"]').setValue(true);
    const out = wrapper.emitted('update')![0][0] as WorldBook;
    expect(out.lore).toEqual({ category: '设定' });
    expect(out.entries[0].extra?.lore?.audiences).toEqual(['char_gen', 'lore_select']);
    expect(out.entries[0].extra?.lore?.summary).toBe('保留的摘要');
    expect(out.entries[0].uid).toBe(source.entries[0].uid);
    expect(out.entries[0].content).toBe('原始正文');
    expect(source).toEqual(before);
  });

  it.each(['builtin', 'workshop', 'readonly'] as const)(
    '%s 不显示权限编辑控件，不发修改事件',
    (kind) => {
      const wrapper = editor(
        book(
          kind === 'builtin'
            ? { builtIn: true }
            : kind === 'workshop'
              ? { partition: 'creative_workshop' }
              : {},
        ),
        kind === 'readonly',
      );
      expect(wrapper.findAll('.audience-panel input')).toHaveLength(0);
      expect(wrapper.get('.audience-panel').text()).toContain('由内容声明');
      expect(wrapper.emitted('update')).toBeUndefined();
    },
  );

  it('取消最后一个授权写出显式空数组，不能恢复为未声明默认范围', async () => {
    const wrapper = editor(
      book({
        entries: [
          {
            uid: 'user:world_setting/agreement_abc',
            name: '约定',
            content: 'x',
            enabled: true,
            key: [],
            keysecondary: [],
            selectiveLogic: 0,
            order: 1,
            position: 0,
            extra: { lore: { audiences: ['story'] } },
          },
        ],
      }),
    );
    await wrapper.get('input[aria-label="允许正文生成读取本书"]').setValue(false);
    const out = wrapper.emitted('update')![0][0] as WorldBook;
    expect(out.entries[0].extra?.lore?.audiences).toEqual([]);
  });

  it('同书保存回流保留当前权限与条目编辑，切换书时重置', async () => {
    const source = book();
    const wrapper = editor(source);
    await wrapper.get('input[aria-label="启用 约定"]').setValue(false);
    await wrapper.get('input[aria-label="允许资料选择读取本书"]').setValue(true);
    const updates = wrapper.emitted('update')!;
    const updated = updates[updates.length - 1][0] as WorldBook;
    await wrapper.setProps({ book: JSON.parse(JSON.stringify(updated)) as WorldBook });
    expect(
      (wrapper.get('input[aria-label="允许资料选择读取本书"]').element as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (wrapper.get('input[aria-label="允许正文生成读取本书"]').element as HTMLInputElement).checked,
    ).toBe(false);
    expect((wrapper.get('input[aria-label="启用 约定"]').element as HTMLInputElement).checked).toBe(
      false,
    );
    await wrapper.setProps({ book: book({ id: 'other' }) });
    expect(
      (wrapper.get('input[aria-label="允许资料选择读取本书"]').element as HTMLInputElement).checked,
    ).toBe(false);
    expect((wrapper.get('input[aria-label="启用 约定"]').element as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it('条目编辑弹窗可单独调整该条目的声明范围，不影响其他条目', async () => {
    const entryOf = (index: number, name: string, audiences: string[]): WorldBookEntry => ({
      uid: `user:world_setting/entry_${index}`,
      name,
      content: `正文${index}`,
      enabled: true,
      key: [],
      keysecondary: [],
      selectiveLogic: 0,
      order: index,
      position: 0,
      extra: { lore: { audiences } },
    });
    const wrapper = editor(
      book({ entries: [entryOf(1, 'A', ['story']), entryOf(2, 'B', ['char_gen'])] }),
    );

    await wrapper.get('button[aria-label="编辑 A"]').trigger('click');
    await wrapper.get('input[aria-label="允许资料选择读取本条"]').setValue(true);
    await wrapper.get('button.btn-primary').trigger('click');

    const out = wrapper.emitted('update')![0][0] as WorldBook;
    expect(out.entries[0].extra?.lore?.audiences).toEqual(['story', 'lore_select']);
    expect(out.entries[1].extra?.lore?.audiences).toEqual(['char_gen']);
    expect(
      (wrapper.get('input[aria-label="允许资料选择读取本书"]').element as HTMLInputElement).checked,
    ).toBe(true);
    await wrapper.get('input[aria-label="允许大纲生成读取本书"]').setValue(true);
    const updates = wrapper.emitted('update')!;
    const latest = updates[updates.length - 1][0] as WorldBook;
    for (const entry of latest.entries) {
      expect(entry.extra?.lore?.audiences).toEqual([
        'story',
        'lore_select',
        'char_gen',
        'plot_outline',
      ]);
    }
  });
});
