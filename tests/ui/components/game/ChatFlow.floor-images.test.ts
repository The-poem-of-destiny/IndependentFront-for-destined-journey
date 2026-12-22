/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, reactive } from 'vue';
import { clearAllData } from '@engine/persistence/database';
import ChatFlow from '@ui/components/game/ChatFlow.vue';
import CgGalleryPanel from '@ui/components/game/CgGalleryPanel.vue';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';
import { runFloorImagePrompt } from '@ui/lib/scene-image-seams';
import type { TurnChatBinding } from '@ui/lib/turn-chat';
import { useSceneImageStore } from '@ui/stores/scene-image-store';
import { useSettingsStore } from '@ui/stores/settings-store';

enableAutoUnmount(afterEach);
afterEach(async () => {
  vi.unstubAllGlobals();
  await clearAllData();
});

it('新楼自动配图和手动追加走同一保存队列，读档与打开图鉴不会重复生成', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const settings = useSettingsStore().settings;
  settings.imageGenMode = 'auto';
  settings.stagedNarrative = false;
  const saveId = 'floor-chat-images';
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
  expect(wrapper.get('.si-offer').text()).toContain('历史场景');
  expect(ask).not.toHaveBeenCalled();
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
  await row.trigger('contextmenu');
  await wrapper.get('.ctx-menu .fa-image').trigger('click');
  await vi.waitFor(() =>
    expect(scene.records.filter((record) => record.status === 'done')).toHaveLength(2),
  );
  await scene.whenIdle();
  expect(
    scene.records.some((item) => item.messageId === '1' && item.anchorKind === 'message-end'),
  ).toBe(true);
  expect(wrapper.findAll('.cg-cell')).toHaveLength(2);
  await wrapper.get('.cg-cell').trigger('click');
  expect(wrapper.text()).toContain('跳回那条消息');
  turn.generatedFloorId = undefined;
  await scene.load(saveId);
  turn.history = [...turn.history];
  await flushPromises();
  expect(send).toHaveBeenCalledTimes(2);
  expect(row.findAll('.si-figure')).toHaveLength(2);
  settings.imageGenMode = 'off';
  await flushPromises();
  expect(row.find('.fa-image').exists()).toBe(false);
  const switching = scene.load('other-floor-save');
  expect(scene.byMessage('1')).toHaveLength(0);
  await switching;
});
