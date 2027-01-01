/** @vitest-environment jsdom */
import { webcrypto } from 'node:crypto';
import { createPinia, disposePinia, getActivePinia, setActivePinia } from 'pinia';
import { afterEach, expect, it, vi } from 'vitest';
import { defineComponent, h, reactive } from 'vue';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { BeautifierRule, WorkshopProject } from '@engine/types/types';
import { workshopBookId, workshopRuleId } from '@engine/workshop/workshop-types';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';
import { provideWorkshopCards, type WorkshopCard } from '@ui/lib/workshop-cards';
import { clearWorkshopPrompts, selectedWorkshopPrompts } from '@ui/lib/workshop-prompts';
import type { TurnChatBinding } from '@ui/lib/turn-chat';
import { useBeautifierStore } from '@ui/stores/beautifier-store';
import { useSettingsStore } from '@ui/stores/settings-store';
import { useWorkshopCardAccessStore } from '@ui/stores/workshop-card-access-store';
import { useWorkshopStore } from '@ui/stores/workshop-store';
import ChatFlow from '@ui/components/game/ChatFlow.vue';

enableAutoUnmount(afterEach);
afterEach(() => {
  disposePinia(getActivePinia()!);
  vi.unstubAllGlobals();
  localStorage.clear();
});

const frame = {
  name: 'BeautifierFrame',
  props: {
    markup: String,
    ruleName: String,
    messageId: String,
    user: Boolean,
    scripts: String,
    hardened: Boolean,
    workshop: Object,
    match: Object,
  },
  template: '<span class="frame" :data-name="ruleName" :data-floor-id="messageId"></span>',
};

const rule = (name: string, fields: Partial<BeautifierRule>): BeautifierRule => ({
  id: workshopRuleId('test', name),
  name,
  scope: 'maintext',
  pattern: '灯',
  flags: 'g',
  replacement: '<p>灯</p>',
  enabled: true,
  order: 1,
  isBuiltin: false,
  autoEnable: { worldBookIds: [workshopBookId('test')] },
  ...fields,
});

function fixture(rules: BeautifierRule[]) {
  vi.stubGlobal('crypto', webcrypto);
  const pinia = createPinia();
  setActivePinia(pinia);
  useWorkshopStore().projects = [
    {
      id: 'test',
      name: '样例',
      installedVersion: '1',
      installState: 'installed',
    } as WorkshopProject,
  ];
  useBeautifierStore().userRules = rules;
  useSettingsStore().settings.beautifierEnabled = true;
  const turn = reactive<TurnChatBinding>({
    input: '未发送的草稿',
    hint: '',
    canCancel: false,
    blocked: false,
    canSend: false,
    revising: false,
    history: ['前回合', '本回合'].map((id, i) => ({
      saveId: '样例档',
      id,
      parentId: i ? '前回合' : null,
      kind: 'story',
      data: {
        text: '灯火',
        raw: '原文',
        input: '灯火\n<img src="x"><item_info>标签</item_info>',
        contentId: '卡',
      },
    })),
  });
  const floor = reactive({
    saveId: '样例档',
    floorId: '本回合',
    view: { history: [...turn.history] },
    notes: {
      workshopEntriesVersion: 2,
      workshopEntries: [{ uid: workshopBookId('test'), name: '样例', keys: [], order: 0 }],
    },
    stat: {},
    meta: {},
    blocked: false,
  });
  const wrapper = mount(
    defineComponent({
      setup() {
        provideFloorUI(floor as unknown as FloorUI);
        provideWorkshopCards(floor as unknown as FloorUI, () => false);
        return () => h(ChatFlow, { turn });
      },
    }),
    { global: { plugins: [pinia], stubs: { BeautifierFrame: frame, teleport: true } } },
  );
  return { wrapper, floor, turn, access: useWorkshopCardAccessStore() };
}

it('输入和助手规则互不串位，双向共用会话深度，提示词目标不产生窗口', async () => {
  const { wrapper, turn, floor } = fixture([
    rule('仅用户', { workshopTarget: 'user' }),
    rule('双向', { workshopTarget: 'both', pattern: '火', maxDepth: 1 }),
    rule('仅助手', {}),
    rule('只给提示词', { workshopTarget: 'prompt', pattern: '$', replacement: '不要显示' }),
  ]);
  await flushPromises();
  const users = wrapper.findAll('.bubble-player');
  expect(users).toHaveLength(2);
  expect(users[0].findAll('.frame').map((f) => f.attributes('data-name'))).toEqual(['仅用户']);
  expect(users[1].findAll('.frame').map((f) => f.attributes('data-name'))).toEqual([
    '仅用户',
    '双向',
  ]);
  expect(wrapper.findAll('[data-name="仅助手"]')).toHaveLength(2);
  expect(wrapper.findAll('[data-name="双向"]')).toHaveLength(2);
  expect(wrapper.find('[data-name="只给提示词"]').exists()).toBe(false);
  expect(users[1].find('img').exists()).toBe(false);
  expect(users[1].text()).toContain('<img src="x"><item_info>标签</item_info>');
  expect(turn.history[1].data.input).toContain('灯火');
  floor.notes.workshopEntries = [];
  await flushPromises();
  expect(wrapper.find('.frame').exists()).toBe(false);
  expect(users[1].text()).toContain('灯火');
});

it('用户零宽钩子只挂在最新已接纳输入，授权前与撤权后都不占用气泡空间', async () => {
  const { wrapper, access, floor, turn } = fixture([
    rule('输入钩子', {
      workshopTarget: 'user',
      pattern: '(?![\\s\\S])',
      flags: '',
      maxDepth: 0,
      replacement: '<div style="display:none"><script>window.init()</script></div>',
    }),
  ]);
  const last = turn.history[1].data;
  const original = last.input;
  last.input = '等候灯火';
  await flushPromises();
  expect(wrapper.find('.frame').exists()).toBe(false);
  const project = access.projects[0];
  expect(await access.authorize(project, { scripts: true, images: false, read: false })).toBe(true);
  await flushPromises();
  const frames = wrapper.findAllComponents(frame);
  expect(frames).toHaveLength(1);
  expect(frames[0].props()).toMatchObject({
    messageId: '本回合',
    user: true,
    scripts: 'block',
    hardened: true,
    workshop: { projectId: 'test' },
    match: { source: '', origin: 'rule' },
  });
  expect(frames[0].attributes('loading')).toBe('eager');
  expect(frames[0].element.parentElement?.hidden).toBe(true);
  expect(frames[0].element.closest('.bubble-player')?.textContent).toContain('灯火');
  last.input = original;
  await flushPromises();
  expect(wrapper.findAllComponents(frame)).toHaveLength(1);
  expect(wrapper.findAll('.bubble-player')[1].text()).toContain('<item_info>标签</item_info>');
  floor.view.history = floor.view.history.slice(0, 1);
  await flushPromises();
  expect(wrapper.find('.frame').exists()).toBe(false);
  floor.view.history = [...turn.history];
  await flushPromises();
  expect(wrapper.find('.frame').exists()).toBe(true);
  await access.authorize(project, { scripts: false, images: false, read: false });
  await flushPromises();
  expect(wrapper.find('.frame').exists()).toBe(false);
});

it('输入钩子只有另行授权后才能提供下一轮背景，旧楼和撤权前的回调均失效', async () => {
  const { wrapper, access, floor, turn } = fixture([
    rule('输入钩子', {
      workshopTarget: 'user',
      pattern: '$',
      flags: '',
      maxDepth: 0,
      replacement: '<script>setExtensionPrompt("夜间","北风",1,2)</script>',
    }),
  ]);
  const read = () =>
    selectedWorkshopPrompts(floor.saveId, floor.view.history, new Set([workshopBookId('test')]));
  const card = () => wrapper.getComponent(frame).props('workshop') as WorkshopCard;
  const project = access.projects[0];
  const scripts = { scripts: true, images: false, read: false };
  expect(await access.authorize(project, scripts)).toBe(true);
  await flushPromises();
  expect(card().prompt).toBeUndefined();
  expect(await access.authorize(project, { ...scripts, prompts: true })).toBe(true);
  await flushPromises();
  const approved = card().prompt!;
  const owner = Symbol();
  try {
    approved(owner, '前回合', '夜间', '旧值', 2);
    expect(read()).toEqual([]);
    approved(owner, '本回合', '夜间', '北风', 2);
    expect(read()).toEqual([{ projectId: 'test', text: '北风', depth: 2 }]);
    expect(turn.input).toBe('未发送的草稿');
    clearWorkshopPrompts(owner);
    expect(await access.authorize(project, scripts)).toBe(true);
    await flushPromises();
    expect(card().prompt).toBeUndefined();
    approved(owner, '本回合', '夜间', '南风', 2);
    expect(read()).toEqual([]);
  } finally {
    clearWorkshopPrompts(owner);
  }
});
