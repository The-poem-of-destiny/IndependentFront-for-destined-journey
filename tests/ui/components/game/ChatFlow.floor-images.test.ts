/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, reactive } from 'vue';
import { clearAllData, saveSceneImage } from '@engine/persistence/database';
import ChatFlow from '@ui/components/game/ChatFlow.vue';
import CgGalleryPanel from '@ui/components/game/CgGalleryPanel.vue';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';
import { runFloorImagePrompt } from '@ui/lib/scene-image-seams';
import type { TurnChatBinding } from '@ui/lib/turn-chat';
import { useSceneImageStore } from '@ui/stores/scene-image-store';
import { useSettingsStore } from '@ui/stores/settings-store';

const route = vi.hoisted(() => ({ floor: false }));
vi.mock('@ui/lib/turn-route', async (original) => ({
  ...(await original<typeof import('@ui/lib/turn-route')>()),
  get turnCardEnabled() {
    return route.floor;
  },
}));

enableAutoUnmount(afterEach);
afterEach(async () => {
  route.floor = false;
  vi.unstubAllGlobals();
  await clearAllData();
});

const saveId = 'floor-chat-images';

async function mountGallery() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const settings = useSettingsStore().settings;
  settings.imageGenMode = 'auto';
  const scene = useSceneImageStore();
  await scene.load(saveId);
  const ask = vi.fn().mockResolvedValue('<image_prompt>garden, trees</image_prompt>');
  const send = vi.fn(async () => ({
    ok: true as const,
    blob: new Blob(['test'], { type: 'image/png' }),
    mime: 'image/png',
    bytes: 4,
    positive: 'garden',
    negative: '',
    params: {},
    model: '测试',
  }));
  scene.setSeams({ runPromptAgent: (req, signal) => runFloorImagePrompt(ask, req, signal), send });
  class TestURL extends URL {
    static override createObjectURL() {
      return 'blob:test';
    }
    static override revokeObjectURL() {}
  }
  vi.stubGlobal('URL', TestURL);
  const turn = reactive<TurnChatBinding>({
    input: '',
    hint: '',
    canCancel: false,
    blocked: false,
    canSend: false,
    revising: false,
    history: [
      {
        saveId,
        id: '0',
        parentId: null,
        kind: 'opening',
        data: {
          text: '旧楼<scene_image>历史场景</scene_image>',
          raw: '私有',
          input: '',
          contentId: 'a',
        },
      },
    ],
  });
  const wrapper = mount(
    defineComponent({
      setup() {
        provideFloorUI({ saveId, floorId: '1' } as FloorUI);
        return () => h('div', [h(ChatFlow, { turn }), h(CgGalleryPanel)]);
      },
    }),
    { global: { plugins: [pinia], stubs: { teleport: true } } },
  );
  await flushPromises();
  function nextStory() {
    turn.history = [
      ...turn.history,
      {
        saveId,
        id: '1',
        parentId: '0',
        kind: 'story',
        data: {
          text: '有人走来。<think><scene_image>内部</scene_image></think><scene_image title="前庭">花园</scene_image>',
          raw: '私有回复',
          input: '前进',
          contentId: 'a',
        },
      },
    ];
    turn.generatedFloorId = '1';
  }
  return { settings, scene, ask, send, turn, wrapper, nextStory };
}

it('楼层暂停配图时保留原档位、图片和导出，不调用自动、手动和重画链路', async () => {
  route.floor = true;
  const old = {
    id: 'old',
    saveId,
    messageId: '0',
    turn: 0,
    anchorKind: 'marker',
    occurrence: 0,
    take: 0,
    status: 'done',
    source: 'manual',
    title: '旧图',
    intent: '旧图',
    description: '',
    scenePrompt: '',
    sceneNegative: '',
    characters: [] as string[],
    rating: 'general',
    positive: '',
    negative: '',
    model: '测试',
    params: {},
    bytes: 4,
    mime: 'image/png',
    createdAt: 1,
  } as const;
  await saveSceneImage(old, new Blob(['test'], { type: 'image/png' }));
  const { settings, scene, ask, send, wrapper, nextStory } = await mountGallery();
  const generate = vi.spyOn(scene, 'generate');
  nextStory();
  await flushPromises();
  const offer = wrapper.get<HTMLButtonElement>('.si-offer');
  expect(offer.element.disabled).toBe(true);
  offer.element.click();
  expect(wrapper.get('.si-figure').text()).toContain('旧图');
  await wrapper.get('.cg-cell').trigger('click');
  const button = (name: string) =>
    wrapper.findAll('button').find((b) => b.text() === name)!.element;
  await vi.waitFor(() => expect(button('导出').disabled).toBe(false));
  for (const label of ['重画', '保存并重画']) {
    expect(button(label).disabled).toBe(true);
    button(label).click();
  }
  expect(generate).not.toHaveBeenCalled();
  expect(await scene.generate({ ...old, redrawFrom: 'old' })).toMatchObject({
    ok: false,
    reason: 'aborted',
  });
  await scene.whenIdle();
  expect(scene.records).toHaveLength(1);
  expect(settings.imageGenMode).toBe('auto');
  expect(ask).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('允许配图的环境保留自动配图和图鉴，读档不重复生成', async () => {
  const { settings, scene, ask, send, turn, wrapper, nextStory } = await mountGallery();
  expect(wrapper.get('.si-offer').text()).toContain('历史场景');
  expect(ask).not.toHaveBeenCalled();
  nextStory();
  await vi.waitFor(() => expect(scene.records[0]?.status).toBe('done'));
  expect(scene.records[0]).toMatchObject({
    messageId: '1',
    anchorKind: 'marker',
    occurrence: 0,
    intent: '花园',
  });
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask.mock.calls[0][1]).not.toMatch(/私有|内部|历史场景/);
  const row = wrapper.get('[data-floor="1"]');
  expect(row.find('.si-figure').exists()).toBe(true);
  const action = row.get('.turn-actions .fa-image').element.closest('button')!;
  expect(action.disabled).toBe(true);
  action.click();
  await row.trigger('contextmenu');
  const menu = wrapper.get('.ctx-menu .fa-image').element.closest('button')!;
  expect(menu.disabled).toBe(true);
  menu.click();
  await scene.whenIdle();
  expect(ask).toHaveBeenCalledTimes(1);
  expect(scene.records).toHaveLength(1);
  expect(wrapper.findAll('.cg-cell')).toHaveLength(1);
  await wrapper.get('.cg-cell').trigger('click');
  expect(wrapper.text()).toContain('跳回那条消息');
  turn.generatedFloorId = undefined;
  await scene.load(saveId);
  turn.history = [...turn.history];
  await flushPromises();
  expect(send).toHaveBeenCalledTimes(1);
  expect(row.findAll('.si-figure')).toHaveLength(1);
  settings.imageGenMode = 'off';
  await flushPromises();
  expect(row.find('.fa-image').exists()).toBe(false);
  const switching = scene.load('other-floor-save');
  expect(scene.byMessage('1')).toHaveLength(0);
  await switching;
});
