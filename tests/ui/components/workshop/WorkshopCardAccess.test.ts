/** @vitest-environment jsdom */
import { webcrypto } from 'node:crypto';
import { createPinia, disposePinia, getActivePinia, setActivePinia } from 'pinia';
import { reactive, nextTick } from 'vue';
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workshopBookId, workshopRuleId } from '@engine/workshop/workshop-types';
import type { BeautifierRule, WorkshopProject } from '@engine/types/types';
import { provideFloorUI, type FloorUI } from '@ui/lib/floor-ui';
import { provideWorkshopCards } from '@ui/lib/workshop-cards';
import { useBeautifierStore } from '@ui/stores/beautifier-store';
import { useWorkshopStore } from '@ui/stores/workshop-store';
import { useSettingsStore } from '@ui/stores/settings-store';
import WorkshopCardAccess from '@ui/components/workshop/WorkshopCardAccess.vue';
import InstalledExtensionList from '@ui/components/workshop/InstalledExtensionList.vue';
import { useWorkshopCardAccessStore } from '@ui/stores/workshop-card-access-store';
import BeautifiedNarrative from '@ui/components/game/BeautifiedNarrative.vue';
import BeautifierFrame from '@ui/components/game/BeautifierFrame.vue';
import GameMenu from '@ui/components/game/GameMenu.vue';

let wrapper: VueWrapper;
function setup() {
  const settings = useSettingsStore().settings;
  settings.beautifierEnabled = true;
  settings.remoteAssetsEnabled = true;
  useWorkshopStore().projects = [
    {
      id: 'map',
      name: '星图',
      installedVersion: '1.2',
      installState: 'installed',
    } as WorkshopProject,
  ];
  const rule: BeautifierRule = {
    id: workshopRuleId('map', 'panel'),
    name: '占星盘',
    enabled: true,
    isBuiltin: false,
    order: 1,
    scope: 'maintext',
    pattern: '\\[地图:(.+?)\\]',
    flags: 'g',
    replacement: '<div>$1</div><img src="https://example.org/map.png"><script>showMap()</script>',
    autoEnable: { worldBookIds: [workshopBookId('map')] },
  };
  useBeautifierStore().userRules = [rule];
  const floor = reactive({
    saveId: '存档甲',
    active: { id: '楼层甲' },
    blocked: false,
    notes: { workshopEntries: [{ uid: workshopBookId('map'), name: '星图', keys: [], order: 0 }] },
    view: { history: [{ id: '楼层甲' }] },
    stat: { 主角: { 背包: {} }, 命运点数: 123 },
  });
  const display = reactive({
    floor: true,
    messageId: '楼层甲',
    text: '[地图:方向“东”]',
    force: false,
    streaming: false,
    rules: undefined as BeautifierRule[] | undefined,
  });
  let session!: ReturnType<typeof provideWorkshopCards>;
  wrapper = mount(
    {
      components: { WorkshopCardAccess, BeautifiedNarrative, GameMenu },
      setup() {
        const ui = floor as unknown as FloorUI;
        provideFloorUI(ui);
        session = provideWorkshopCards(ui, () => false);
        return { display, editing: session.editing };
      },
      template:
        '<GameMenu open turn/><WorkshopCardAccess v-if="editing !== undefined"/><BeautifiedNarrative v-bind="display"/>',
    },
    {
      global: {
        plugins: [getActivePinia()!],
        stubs: { AppModal: { template: '<section><slot/><slot name="footer"/></section>' } },
      },
    },
  );
  const menu = () => wrapper.get('[data-menu="workshop-cards"]');
  const access = () => wrapper.getComponent(WorkshopCardAccess);
  const inputs = () => access().findAll('input');
  const apply = async () => {
    await access().findAll('button')[1].trigger('click');
    await vi.waitFor(() => expect(session.editing.value).toBeUndefined());
    await flushPromises();
  };
  return { settings, floor, display, session, menu, access, inputs, apply, rule };
}

describe('游戏菜单与楼层工坊交互', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.stubGlobal('crypto', webcrypto);
  });
  afterEach(() => {
    wrapper?.unmount();
    disposePinia(getActivePinia()!);
    localStorage.removeItem('poem_workshop_card_access_v1:map');
    vi.unstubAllGlobals();
  });
  it('扩展管理的工坊内容直接按作品设置全局权限，无需打开存档', async () => {
    setup();
    wrapper.unmount();
    wrapper = mount(InstalledExtensionList, {
      global: {
        plugins: [getActivePinia()!],
        stubs: { AppModal: { template: '<section><slot/><slot name="footer"/></section>' } },
      },
    });
    expect(wrapper.get('h4').text()).toBe('工坊内容');
    const entry = wrapper.findAll('button').find((el) => el.text() === '交互权限')!;
    await entry.trigger('click');
    const dialog = wrapper.getComponent(WorkshopCardAccess);
    expect(dialog.text()).toContain('星图');
    await dialog.findAll('input')[0].setValue(true);
    await dialog.findAll('button')[1].trigger('click');
    const access = useWorkshopCardAccessStore();
    await vi.waitFor(() => expect(access.grants.get('map')?.permissions.images).toBe(true));
    expect(access.editing).toBeUndefined();
  });
  it('菜单按实际项目出现，权限默认关闭，取消不生效，保存后可从游戏菜单撤回', async () => {
    const { menu, access, inputs, apply, floor } = setup();
    await menu().trigger('click');
    expect(access().text()).toContain('星图 · 1.2');
    expect(access().text()).toContain('example.org');
    expect(access().text()).toContain('本机所有启用该作品的存档共用');
    expect(inputs().every((input) => !input.element.checked)).toBe(true);
    expect(inputs()[2].element.disabled).toBe(true);
    await inputs()[1].setValue(true);
    expect(inputs()[2].element.disabled).toBe(false);
    await access().findAll('button')[0].trigger('click');
    expect(useWorkshopCardAccessStore().grants.size).toBe(0);
    await menu().trigger('click');
    await inputs()[1].setValue(true);
    await inputs()[2].setValue(true);
    await apply();
    expect(useWorkshopCardAccessStore().grants.get('map')?.permissions).toEqual({
      scripts: true,
      read: true,
      images: false,
    });
    await menu().trigger('click');
    expect(inputs()[2].element.checked).toBe(true);
    await inputs()[1].setValue(false);
    expect(inputs()[2].element.checked).toBe(false);
    await apply();
    expect(useWorkshopCardAccessStore().grants.size).toBe(0);
    floor.notes.workshopEntries = [];
    await nextTick();
    // 即使本档没有勾选作品，也可从全局入口管理和撤权。
    expect(wrapper.find('[data-menu="workshop-cards"]').exists()).toBe(true);
    await menu().trigger('click');
    expect(access().text()).toContain('星图');
    useWorkshopStore().projects = [];
    await nextTick();
    expect(wrapper.find('[data-menu="workshop-cards"]').exists()).toBe(false);
  });
  it('关闭远程素材后禁用图片选项，校验失败时不给权限也不关闭弹窗', async () => {
    const { settings, inputs, access, menu } = setup();
    settings.remoteAssetsEnabled = false;
    await menu().trigger('click');
    expect(inputs()[0].element.disabled).toBe(true);
    await inputs()[1].setValue(true);
    vi.stubGlobal('crypto', {});
    await access().findAll('button')[1].trigger('click');
    await flushPromises();
    expect(useWorkshopCardAccessStore().grants.size).toBe(0);
    expect(access().get('[role="alert"]').text()).toContain('无法保存全局权限');
  });
  it('仅当前分支入档正文获得受限脚本，不传给预览、未采用的尝试、流式草稿或模型卡片', async () => {
    const { session, display, rule } = setup();
    await useWorkshopCardAccessStore().authorize(session.projects.value[0], {
      scripts: true,
      read: true,
      images: false,
    });
    await nextTick();
    const props = () => wrapper.getComponent(BeautifierFrame).props();
    expect(props()).toMatchObject({
      scripts: 'block',
      hardened: true,
      workshop: { projectId: 'map' },
    });
    expect(props().workshop!.stat!()).toContain('123');
    display.messageId = '未采用';
    await nextTick();
    expect(props().workshop).toBeUndefined();
    display.messageId = '楼层甲';
    display.force = true;
    await nextTick();
    expect(props().workshop).toBeUndefined();
    display.force = false;
    display.rules = [rule];
    await nextTick();
    expect(props().workshop).toBeUndefined();
    display.rules = undefined;
    display.streaming = true;
    await nextTick();
    expect(wrapper.findComponent(BeautifierFrame).exists()).toBe(false);
    display.streaming = false;
    display.text = '<item_info><div>地图</div></item_info>';
    await nextTick();
    expect(wrapper.find('.turn-narrative').text()).toContain('地图');
    expect(wrapper.findComponent(BeautifierFrame).exists()).toBe(false);
  });
});
