/** @vitest-environment jsdom */
import { webcrypto } from 'node:crypto';
import { createPinia, disposePinia, getActivePinia, setActivePinia } from 'pinia';
import { effectScope, reactive } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BeautifierRule, WorkshopProject } from '@engine/types/types';
import { workshopBookId, workshopRuleId } from '@engine/workshop/workshop-types';
import { useWorkshopStore } from '@ui/stores/workshop-store';
import { useWorldBookStore } from '@ui/stores/worldbook-store';
import { useBeautifierStore } from '@ui/stores/beautifier-store';
import { useSettingsStore } from '@ui/stores/settings-store';
import type { FloorUI } from '@ui/lib/floor-ui';
import {
  activeConfirm,
  confirmDialog,
  registerConfirmHost,
  settleConfirm,
} from '@ui/lib/confirm-dialog';
import { createWorkshopCards, workshopStat } from '@ui/lib/workshop-cards';
import { clearWorkshopPrompts, selectedWorkshopPrompts } from '@ui/lib/workshop-prompts';
import { forgetWorkshopCardAccess } from '@ui/lib/workshop-card-permissions';
import {
  type WorkshopCardPermissions,
  workshopScripts,
  workshopScriptHash,
  useWorkshopCardAccessStore,
} from '@ui/stores/workshop-card-access-store';

const id = workshopRuleId('map', 'panel');
const entries = [{ uid: workshopBookId('map'), name: '星图', keys: [], order: 0 }];
const all = { scripts: true, read: true, images: true };
const off = { scripts: false, read: false, images: false };
function makeRule(project = 'map'): BeautifierRule {
  return {
    id: workshopRuleId(project, 'panel'),
    name: '星图',
    scope: 'maintext',
    autoEnable: { worldBookIds: [workshopBookId(project)] },
    pattern: '\\[(.+)\\]',
    flags: 'g',
    order: 1,
    enabled: true,
    isBuiltin: false,
    replacement:
      '<button>$1</button><img src="https://example.org/map.png"><script>showMap()</script>',
  };
}

let scope: ReturnType<typeof effectScope>;
let stopConfirm: () => void;
function setup() {
  const workshop = useWorkshopStore();
  workshop.projects = ['map', 'moon'].map(
    (id) => ({ id, name: id, installedVersion: '1', installState: 'installed' }) as WorkshopProject,
  );
  const beauty = useBeautifierStore();
  beauty.userRules = [
    makeRule(),
    makeRule('moon'),
    makeRule('missing'),
    { ...makeRule(), id: 'local' },
    { ...makeRule(), id: workshopRuleId('map', 'wrong'), autoEnable: undefined },
    { ...makeRule(), id: workshopRuleId('map', 'off'), enabled: false },
    { ...makeRule(), id: workshopRuleId('map', 'builtin'), isBuiltin: true },
    { ...makeRule(), id: workshopRuleId('map', 'plain'), replacement: '<p>$1</p>' },
  ];
  const settings = useSettingsStore().settings;
  settings.beautifierEnabled = true;
  settings.remoteAssetsEnabled = true;
  const floor = reactive({
    saveId: '存档甲',
    active: { id: '楼层甲' } as { id: string } | undefined,
    blocked: false,
    gift: false,
    notes: { workshopEntries: entries, workshopEntriesVersion: 2 },
    stat: { 主角: { 背包: { 地图: 1 } }, 命运点数: 0, 世界: '其他数据' },
    fill: vi.fn(),
  });
  const session = scope.run(() =>
    createWorkshopCards(floor as unknown as FloorUI, () => floor.gift),
  )!;
  const access = useWorkshopCardAccessStore();
  const authorize = (permissions: WorkshopCardPermissions = all) =>
    access.authorize(session.projects.value[0], permissions);
  const card = () => session.cards.value.get(id)!;
  return { session, floor, settings, workshop, beauty, authorize, card };
}

describe('楼层工坊卡片授权', () => {
  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    setActivePinia(createPinia());
    scope = effectScope();
    stopConfirm = registerConfirmHost();
  });
  afterEach(() => {
    stopConfirm();
    scope.stop();
    disposePinia(getActivePinia()!);
    for (const name of ['map', 'moon'])
      localStorage.removeItem('poem_workshop_card_access_v1:' + name);
    vi.unstubAllGlobals();
  });
  it('加载扩展读取旧楼须另行授权，同作品的静态范围变化和撤权均立即生效', async () => {
    const { beauty, authorize, card, floor, session } = setup();
    const ext = {
      ...makeRule(),
      pattern: "\\.load\\('([^']+)'\\)",
      replacement: ".load('$1', function(){repaint()})",
    };
    const sibling = {
      ...makeRule(),
      order: 3,
      id: workshopRuleId('map', 'publication'),
      pattern: '\\[([^\\]]+)\\]',
      replacement: '<p>$1</p>',
    };
    beauty.userRules = [
      ext,
      sibling,
      { ...sibling, id: workshopRuleId('map', 'wrong'), pattern: '无关', autoEnable: undefined },
    ];
    Object.assign(floor, {
      view: { history: [{ id: 'a', kind: 'story', data: { text: '无关[甲]' } }] },
    });
    await authorize({ ...all, write: true, inventory: true });
    expect(card().records).toBeUndefined();
    const store = useWorkshopCardAccessStore();
    expect(store.grants.get('map')?.permissions.section).toBeUndefined();
    await authorize({ ...all, resources: true, records: true, section: true });
    expect(store.grants.get('map')?.permissions).toMatchObject({ records: true, resources: true });
    expect(store.grants.get('map')?.permissions.section).toBeUndefined();
    const linked = card();
    expect(linked.records?.('a')).toEqual([{ messageId: 0, source: '[甲]', html: '<p>甲</p>' }]);
    beauty.userRules[1].enabled = false;
    expect(linked.records?.('a')).toEqual([]);
    beauty.userRules[1].enabled = true;
    expect(linked.records?.('a')).toHaveLength(1);
    beauty.userRules[1].pattern = '(无关)';
    expect(session.interactive.value.has(id)).toBe(false);
    expect(linked.records?.('a')).toEqual([]);
    await authorize({ ...all, write: true, records: true, section: true });
    expect(store.grants.get('map')?.permissions.section).toBe(true);
    const renewed = card();
    expect(renewed.records?.('a')?.map((r) => r.source)).toEqual(['无关']);
    await authorize(off);
    expect(renewed.records?.('a')).toEqual([]);
  });
  it('玩家称呼随当前楼层更新，脚本未获得读取权时不提供真实名字', async () => {
    const { session, floor, authorize } = setup();
    Object.assign(floor.stat.主角, { 姓名: '渡客' });
    expect(session.workshopUser(id)).toBe('渡客');
    await authorize({ ...all, read: false });
    expect(session.workshopUser(id)).toBe('玩家');
    await authorize();
    expect(session.workshopUser(id)).toBe('渡客');
    Object.assign(floor.stat.主角, { 姓名: '归客' });
    expect(session.workshopUser(id)).toBe('归客');
  });
  it('楼层缺少姓名时仅在允许读取的投影里补建档称呼，不写进变量或存档', async () => {
    const { session, floor, authorize, card } = setup();
    Object.assign(floor, { creation: { name: '旅人' } });
    expect(session.workshopUser(id)).toBe('旅人');
    await authorize({ ...all, read: false });
    expect(card().stat).toBeUndefined();
    expect(session.workshopUser(id)).toBe('玩家');
    await authorize();
    expect(JSON.parse(card().stat!()).主角.姓名).toBe('旅人');
    expect(card().variables!()).not.toContain('旅人');
    expect(floor.stat.主角).not.toHaveProperty('姓名');
    Object.assign(floor.stat.主角, { 姓名: '行者' });
    expect(JSON.parse(card().stat!()).主角.姓名).toBe('行者');
  });
  it('固定脚本按换行与替换串规则去重，字符串内捕获转换为固定的数据读取', async () => {
    const code = 'const price = "$";\nshow()';
    const scripts = workshopScripts(
      [
        '<script>const price = "$$";\r\nshow()</script>',
        '<script data-v="2">const price = "$$";\nshow()</script>',
        '<script src="other.js">外部</script>',
        '<script> </script>',
        '<script>show("$1")</script>',
        '<script>show("$<name>")</script>',
        '<script>show("$01")</script>',
        '<script>show("$\'")</script>',
        '<script>show("$&")</script>',
      ].join(''),
    );
    expect(scripts[0]).toBe(code);
    expect(scripts).toHaveLength(6);
    expect(scripts.filter((s) => s.includes('__workshopCapture('))).toHaveLength(4);
    expect(scripts).not.toContain('外部');
    expect(scripts).toContain('show("$\'")');
    expect(await workshopScriptHash('abc')).toBe('ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=');
  });
  it('只允许本档已启用、已安装并绑定对应项目的正文规则，初次点击只打开授权', () => {
    const { session, card, floor, workshop } = setup();
    expect([...session.cards.value.keys()]).toEqual([id]);
    expect(session.projects.value[0]).toMatchObject({
      hosts: ['example.org'],
      imageCount: 1,
      version: '1',
    });
    expect(card().hashes).toEqual([]);
    expect(card().stat ?? card().draft ?? card().images).toBeUndefined();
    floor.blocked = true;
    card().configure!();
    expect(session.editing.value).toBeUndefined();
    floor.blocked = false;
    card().configure!();
    expect(session.editing.value).toBe('map');
    expect(useWorkshopCardAccessStore().grants.size).toBe(0);
    workshop.projects[0].installState = 'broken';
    expect(session.projects.value).toHaveLength(0);
    expect(session.editing.value).toBeUndefined();
  });
  it('读取与脚本分开，远程素材总开关优先，禁用脚本时不能读取或写草稿', async () => {
    const { session, settings, authorize, card } = setup();
    await authorize({ ...all, read: false });
    expect(card().stat).toBeUndefined();
    expect(card().hashes).toEqual([await workshopScriptHash('showMap()')]);
    expect(session.interactive.value.has(id)).toBe(true);
    expect(card().images).toBeTypeOf('function');
    await authorize({ ...all, scripts: false });
    expect(useWorkshopCardAccessStore().grants.get('map')?.permissions).toEqual({
      ...off,
      images: true,
    });
    expect(card().stat ?? card().draft).toBeUndefined();
    card().configure!();
    expect(session.editing.value).toBe('map');
    settings.remoteAssetsEnabled = false;
    await authorize();
    expect(card().images).toBeUndefined();
    expect(card().stat).toBeTypeOf('function');
    await authorize(off);
    expect(useWorkshopCardAccessStore().grants.size).toBe(0);
    expect(card().configure).toBeTypeOf('function');
  });
  it('无关笔记和其他项目授权不会重建未授权的历史卡片', async () => {
    const { floor, session, card } = setup();
    const first = card();
    floor.notes = { ...floor.notes };
    expect(card()).toBe(first);
    floor.notes.workshopEntries = [...entries, { ...entries[0], uid: workshopBookId('moon') }];
    await useWorkshopCardAccessStore().authorize(session.projects.value[1], all);
    expect(card()).toBe(first);
    expect(session.interactive.value.has(id)).toBe(false);
  });
  it('后台重读世界书不应中断正在校验的全局授权', async () => {
    const { authorize, card, session } = setup();
    const project = session.projects.value[0];
    await Promise.all([authorize(), useWorldBookStore().hydrate()]);
    expect(session.projects.value[0] === project).toBe(true);
    expect(card().draft).toBeTypeOf('function');
  });
  it('每次仅给最新主角和点数，保留零和缺省差异，过滤文本并限制快照', async () => {
    const { floor, authorize, card } = setup();
    await authorize();
    const stat = card().stat!;
    expect(JSON.parse(stat())).toEqual({ 主角: { 背包: { 地图: 1 } }, 命运点数: 0 });
    floor.stat.命运点数 = 37;
    expect(JSON.parse(stat()).命运点数).toBe(37);
    expect(workshopStat({ 主角: { 名字: '待过滤' } }, (s) => s.replace('待过滤', '已过滤'))).toBe(
      '{"主角":{"名字":"已过滤"}}',
    );
    expect(workshopStat({ 主角: 'a'.repeat(262144) }, (s) => s)).toBe('{}');
  });
  it('只读卡片按层过滤隐藏对象、数组成员和非公开键，不因建档称呼补回隐藏主角', async () => {
    const { session, floor, authorize, card } = setup();
    await authorize();
    const hidden = { _隐藏: true, 描述: '未解锁' };
    const hero = {
      背包: { 木片: { 数量: 1, _备注: '私有' }, 暗格: hidden, 秘密钥匙: { 数量: 2 } },
      装备: { _隐藏: true, 头冠: { 描述: '未解锁' } },
      传记: [hidden, { 公开: true, $内部: 42 }, null, 0, false],
    };
    const filter = (text: string) => text.replace('秘密', '');
    expect(JSON.parse(workshopStat({ 主角: hero }, filter, '旅人'))).toEqual({
      主角: { 姓名: '旅人', 背包: { 木片: { 数量: 1 } }, 传记: [{ 公开: true }, null, 0, false] },
    });
    Object.assign(floor.stat.主角, { _隐藏: true, 姓名: '未解锁' });
    expect(JSON.parse(card().stat!())).toEqual({ 命运点数: 0 });
    expect(session.workshopUser(id)).toBe('玩家');
    expect(workshopStat({ 主角: hidden }, filter, '旅人')).toBe('{}');
  });
  it('关闭单条美化只停用该条渲染，交互权限保留且始终可撤回', async () => {
    const { beauty, authorize, session, card } = setup();
    const access = useWorkshopCardAccessStore();
    await authorize();
    const grant = access.grants.get('map');
    beauty.userRules[0].enabled = false;
    expect(card()).toBeUndefined();
    expect(session.installed.value.some((p) => p.projectId === 'map')).toBe(true);
    expect(access.grants.get('map')).toBe(grant);
    await authorize(off);
    beauty.userRules[0].enabled = true;
    expect(card().hashes).toHaveLength(0);
  });
  it('本机授权跨存档复用，旧窗口和未启用的存档拿不到新状态', async () => {
    const { floor, settings, session, card, authorize } = setup();
    await authorize();
    const old = card();
    floor.saveId = '存档乙';
    floor.stat.命运点数 = 123;
    expect(card()).not.toBe(old);
    expect(old.stat!()).toBe('{}');
    expect(JSON.parse(card().stat!()).命运点数).toBe(123);
    old.draft!('旧指令');
    expect(floor.fill).not.toHaveBeenCalled();
    expect(activeConfirm.value).toBeNull();
    floor.notes.workshopEntries = [];
    expect(session.cards.value.size).toBe(0);
    floor.notes.workshopEntries = entries;
    expect(card().hashes.length).toBe(1);
    settings.beautifierEnabled = false;
    expect(session.cards.value.size).toBe(0);
    settings.beautifierEnabled = true;
    expect(card().hashes.length).toBe(1);
    const held = card();
    scope.stop();
    expect(held.stat!()).toBe('{}');
    expect(useWorkshopCardAccessStore().grants.size).toBe(1);
  });
  it('重启后从本机恢复，存储中没有角色、存档、脚本或图片地址，手动撤权后重启仍关闭', async () => {
    await setup().authorize();
    const key = 'poem_workshop_card_access_v1:map';
    const stored = localStorage.getItem(key)!;
    expect(JSON.parse(stored)).toMatchObject({ version: '1', permissions: all });
    expect(stored).not.toMatch(/主角|命运点数|存档甲|showMap|https:|地图/);
    const restart = () => {
      scope.stop();
      disposePinia(getActivePinia()!);
      setActivePinia(createPinia());
      scope = effectScope();
      return setup();
    };
    const resumed = restart();
    await vi.waitFor(() => expect(resumed.card().hashes).toHaveLength(1));
    await resumed.authorize(off);
    expect(localStorage.getItem(key)).toBeNull();
    const reopened = restart();
    expect(reopened.card().hashes).toHaveLength(0);
    localStorage.setItem(key, '{');
    expect(restart().card().hashes).toHaveLength(0);
  });
  it('模板没变但图片识别范围扩大时，不把新增地址算进旧的图片权限', async () => {
    const { beauty, authorize, card } = setup();
    const key = 'poem_workshop_card_access_v1:map';
    const access = useWorkshopCardAccessStore();
    const restore = async (badDigest?: string) => {
      const stored = JSON.parse(localStorage.getItem(key)!);
      expect(stored.imageFingerprint).toBeTruthy();
      stored.imageFingerprint = badDigest;
      localStorage.setItem(key, JSON.stringify(stored));
      const old = access.grants.get('map');
      window.dispatchEvent(new StorageEvent('storage', { key }));
      await vi.waitFor(() => expect(access.grants.get('map')).toBeTruthy());
      expect(access.grants.get('map')).not.toBe(old);
    };
    await authorize();
    await restore();
    expect(card().images).toBeDefined();
    beauty.userRules[0].replacement += '<img src="https://second.example.org/new.avif">';
    await authorize();
    expect(card().imageUrls).toHaveLength(2);
    await restore();
    expect(card().images).toBeUndefined();
    expect(card().hashes.length).toBe(1);
    expect(access.issues.get('map')).toContain('图片清单');
    await authorize();
    expect(card().images).toBeDefined();
    expect(access.issues.get('map')).toBeUndefined();
    expect(localStorage.getItem(key)).not.toContain('second.example.org');
    await restore('invalid');
    expect(card().images).toBeUndefined();
    expect(card().stat).toBeDefined();
  });
  it('同一批规则在刷新后改为主键顺序时仍能复用原授权，脚本摘要不串位', async () => {
    const { beauty, authorize, session, card } = setup();
    const second = {
      ...makeRule(),
      id: workshopRuleId('map', 'aaa'),
      replacement: '<script>second()</script>',
    };
    beauty.userRules = [beauty.userRules[0], second];
    await authorize();
    const project = session.projects.value[0];
    expect(card().hashes).toEqual([await workshopScriptHash('showMap()')]);
    beauty.userRules = [...beauty.userRules].reverse();
    expect(session.projects.value[0]).toBe(project);
    window.dispatchEvent(new StorageEvent('storage', { key: 'poem_workshop_card_access_v1:map' }));
    await vi.waitFor(() => expect(card().hashes).toHaveLength(1));
    expect(card().hashes).toEqual([await workshopScriptHash('showMap()')]);
    expect(session.cards.value.get(second.id)?.hashes).toEqual([
      await workshopScriptHash('second()'),
    ]);
  });
  it('版本、重装或固定模板改变需重新授权，校验期间撤回优先', async () => {
    const { workshop, beauty, authorize, card } = setup();
    const access = useWorkshopCardAccessStore();
    for (const change of [
      () => {
        beauty.userRules[0].replacement += '<script>v2()</script>';
      },
      () => {
        workshop.projects[0].installedVersion = '2';
      },
      () => {
        workshop.projects[0].installedAt = 923;
      },
    ]) {
      await authorize();
      expect(card().hashes.length).toBeGreaterThan(0);
      change();
      await vi.waitFor(() => expect(access.pending.size).toBe(0));
      expect(card().hashes.length).toBe(0);
      expect(access.grants.size).toBe(0);
    }
    const pending = authorize();
    await authorize(off);
    await pending;
    expect(access.grants.size).toBe(0);
  });
  it('同一窗口重装未改动的作品也撤销内存与在途授权，清空时覆盖全部作品', async () => {
    const { authorize, card, floor, session } = setup();
    const access = useWorkshopCardAccessStore();
    await authorize();
    const other = session.installed.value.find((entry) => entry.projectId === 'moon')!;
    await access.authorize(other, all);
    const old = card();
    access.editing = 'map';
    const saving = authorize();
    forgetWorkshopCardAccess('map');
    expect(await saving).toBe(false);
    expect(access.grants.has('moon')).toBe(true);
    expect(access.grants.has('map')).toBe(false);
    expect(access.editing).toBeUndefined();
    expect(localStorage.getItem('poem_workshop_card_access_v1:map')).toBeNull();
    expect(card().hashes).toEqual([]);
    old.draft?.('旧文档');
    expect(floor.fill).not.toHaveBeenCalled();
    forgetWorkshopCardAccess(null);
    expect(access.grants.size).toBe(0);
  });
  it('其他窗口撤回授权会立即停用静态页面以外的能力', async () => {
    const { authorize, card } = setup();
    await authorize();
    const key = 'poem_workshop_card_access_v1:map';
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent('storage', { key }));
    expect(card().hashes).toHaveLength(0);
    expect(card().draft ?? card().images ?? card().stat).toBeUndefined();
  });
  it('授权后点击即回填一次，不弹确认框，不修改楼层状态', async () => {
    const { floor, authorize, card } = setup();
    await authorize();
    const before = JSON.stringify(floor.stat);
    card().draft!('打开星图');
    expect(floor.fill).toHaveBeenCalledExactlyOnceWith('打开星图');
    expect(activeConfirm.value).toBeNull();
    expect(JSON.stringify(floor.stat)).toBe(before);
  });
  it('无当前楼层、忙碌、赠礼、其他确认框、失效授权及空白或超长指令都不会回填', async () => {
    const { floor, authorize, card } = setup();
    await authorize();
    const draft = card().draft!;
    draft('  ');
    draft('x'.repeat(4097));
    const previous = floor.active;
    floor.active = undefined;
    draft('无楼层');
    floor.active = previous;
    floor.blocked = true;
    draft('忙碌');
    floor.blocked = false;
    floor.gift = true;
    draft('赠礼中');
    floor.gift = false;
    const pending = confirmDialog({ title: '切换存档？', message: '未发送的草稿会被清空。' });
    draft('其他确认中');
    settleConfirm(false);
    await pending;
    await authorize(off);
    draft('已撤权');
    expect(floor.fill).not.toHaveBeenCalled();
    expect(activeConfirm.value).toBeNull();
  });
  it.each(['回退', '平行分支'])(
    '%s 时销毁同一正文上的旧卡片和背景，原请求仍可复核授权',
    async (mode) => {
      const { floor, card, authorize, beauty } = setup();
      beauty.userRules[0].replacement = '<script>setExtensionPrompt("天气","晴")</script>';
      const story = { id: '正文', kind: 'story' };
      const a = { id: '本地甲', kind: 'local' };
      const b = { id: '本地乙', kind: 'local' };
      const state = Object.assign(floor, {
        view: { history: [story] },
        floorId: story.id,
      });
      await authorize({ ...all, prompts: true });
      const owner = Symbol();
      const current = (checks?: (() => boolean)[]) =>
        selectedWorkshopPrompts(
          state.saveId,
          state.view.history,
          new Set([workshopBookId('map')]),
          checks,
        );
      const original = card();
      try {
        state.view = { history: [story, a] };
        state.floorId = a.id;
        expect(card()).toBe(original);
        original.prompt!(owner, story.id, '天气', '晴', 1);
        const checks: (() => boolean)[] = [];
        expect(current(checks)).toEqual([{ projectId: 'map', text: '晴', depth: 1 }]);
        state.view = { history: mode === '回退' ? [story] : [story, b] };
        state.floorId = mode === '回退' ? story.id : b.id;
        expect(card()).not.toBe(original);
        expect(current()).toEqual([]);
        expect(original.stat!()).toBe('{}');
        expect(original.draft!('过期行动')).toBe(false);
        original.prompt!(owner, story.id, '天气', '旧分支', 1);
        expect(current()).toEqual([]);
        expect(checks[0]()).toBe(true);
        card().prompt!(owner, story.id, '天气', '新分支', 1);
        expect(current()[0].text).toBe('新分支');
        await authorize(off);
        expect(checks[0]()).toBe(false);
        expect(current()).toEqual([]);
      } finally {
        clearWorkshopPrompts(owner);
      }
    },
  );
  it('保存成功产生本地楼并卸载原卡，确认时包含的行动仍在原会话追加一次', async () => {
    const { floor, authorize, card } = setup();
    let current = true;
    const state = Object.assign(floor, {
      meta: {},
      floorId: '楼层甲',
      active: { id: '楼层甲', saveId: floor.saveId },
      view: { head: { headId: '楼层甲', revision: 2 }, history: [{ id: '楼层甲', kind: 'story' }] },
      async edit(_label: string, change: (draft: unknown) => void) {
        change(this);
        this.view.history.push({ kind: 'local', id: '新楼' });
        this.floorId = '新楼';
        this.view.head = { headId: '新楼', revision: 3 };
        this.active = { id: '新楼', saveId: floor.saveId };
        current = false;
      },
    });
    state.stat.命运点数 = 12;
    await authorize({ ...all, write: true });
    const prior = card().variables!();
    const next = JSON.parse(prior);
    next.message.stat_data.命运点数 = 5;
    const save = card().commit!('楼层甲', prior, JSON.stringify(next), () => current, '出发');
    expect(floor.fill).not.toHaveBeenCalled();
    settleConfirm(true);
    await save;
    expect(current).toBe(false);
    expect(floor.stat.命运点数).toBe(5);
    expect(floor.fill).toHaveBeenCalledExactlyOnceWith('出发');
  });
  it('清单按作品授权，改其他开关、整行替换和修改读权均不会偷偷接收新文件', async () => {
    const { beauty, authorize, card, session } = setup();
    const fetch = vi.fn(async () => new Response('globalThis.marker = 1;'));
    vi.stubGlobal('fetch', (url: string) =>
      url.startsWith('/data/') ? Promise.resolve(new Response('{}')) : fetch(),
    );
    beauty.userRules[0].replacement =
      '<script type="module">await import("https://assets.example.org/main.js")</script>';
    const access = useWorkshopCardAccessStore();
    const project = session.projects.value[0];
    expect(project.dependencies).toHaveLength(1);
    await authorize(all);
    expect(fetch).not.toHaveBeenCalled();
    await authorize({ ...all, resources: true });
    const old = card();
    expect(old.resources?.[0].source).toContain('marker = 1');
    expect(
      JSON.parse(localStorage.getItem('poem_workshop_card_access_v1:map')!).dependencies,
    ).toHaveLength(1);
    expect(localStorage.getItem('poem_workshop_card_access_v1:map')).not.toContain('https://');
    beauty.userRules[0] = { ...beauty.userRules[0], enabled: false };
    expect(card()).toBeUndefined();
    beauty.userRules[0] = { ...beauty.userRules[0], enabled: true };
    await vi.waitFor(() => expect(card().resources?.length).toBe(1));
    const resumed = card();
    const count = fetch.mock.calls.length;
    beauty.userRules[3] = { ...beauty.userRules[3], replacement: '<span>无关编辑</span>' };
    expect(card()).toBe(resumed);
    expect(session.projects.value[0]).toBe(project);
    expect(fetch).toHaveBeenCalledTimes(count);
    fetch.mockImplementation(async () => new Response('globalThis.marker = 2;'));
    await expect(authorize({ ...all, read: false, resources: true })).rejects.toThrow('已变更');
    expect(card()).toBe(resumed);
    const key = 'poem_workshop_card_access_v1:map';
    window.dispatchEvent(new StorageEvent('storage', { key }));
    await vi.waitFor(() => expect(access.pending.size).toBe(0));
    expect(card().resources).toEqual([]);
    expect(access.issues.get('map')).toContain('已变更');
    await authorize({ ...all, resources: true });
    expect(card().resources?.[0].source).toContain('marker = 2');
  });
  it('关闭远程素材时修改读权不丢失已核验的清单，可撤回但不能新增外部授权', async () => {
    const { beauty, settings, authorize, card } = setup();
    beauty.userRules[0].replacement =
      '<script>import("https://assets.example.org/main.js")</script>';
    const fetch = vi.fn(async () => new Response('globalThis.marker = 1'));
    vi.stubGlobal('fetch', (url: string) =>
      url.startsWith('/data/') ? Promise.resolve(new Response('{}')) : fetch(),
    );
    const access = useWorkshopCardAccessStore();
    const saved = () => JSON.parse(localStorage.getItem('poem_workshop_card_access_v1:map')!);
    const toggle = async (on: boolean) => {
      settings.remoteAssetsEnabled = on;
      await vi.waitFor(() => expect(access.pending.size).toBe(0));
    };
    await authorize({ ...all, resources: true });
    const { dependencies } = saved();
    await toggle(false);
    await authorize({ ...all, resources: true, read: false });
    expect(saved().permissions).toMatchObject({ resources: true, read: false });
    expect(saved().dependencies).toEqual(dependencies);
    expect(fetch).toHaveBeenCalledOnce();
    expect(card().resources).toEqual([]);
    await toggle(true);
    expect(card().resources).toHaveLength(1);
    await toggle(false);
    await authorize(all);
    expect(saved().dependencies).toBeUndefined();
    await authorize({ ...all, resources: true });
    expect(saved().permissions.resources).toBeUndefined();
    await toggle(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('仅恢复全局授权不访问已停用的作品，切回或撤回时复核未完成的下载', async () => {
    const { floor, beauty, session, authorize, card } = setup();
    beauty.userRules[0].replacement =
      '<script>import("https://assets.example.org/main.js")</script>';
    const fetch = vi.fn(async (_url: string) => new Response('globalThis.started = 1'));
    vi.stubGlobal('fetch', (url: string) =>
      url.startsWith('/data/') ? Promise.resolve(new Response('{}')) : fetch(url),
    );
    const access = useWorkshopCardAccessStore();
    await authorize({ ...all, resources: true });
    floor.notes.workshopEntries = [];
    await vi.waitFor(() => expect(access.pending.size).toBe(0));
    const key = 'poem_workshop_card_access_v1:map';
    window.dispatchEvent(new StorageEvent('storage', { key }));
    await vi.waitFor(() => expect(access.pending.size).toBe(0));
    expect([...new Set(fetch.mock.calls.map(([url]) => String(url).split('?')[0]))]).toEqual([
      'https://assets.example.org/main.js',
    ]);
    expect(fetch.mock.calls).toHaveLength(1);
    expect(access.grants.get('map')?.permissions.resources).toBe(true);
    expect(access.grants.get('map')?.resources.flat()).toEqual([]);
    expect(session.cards.value.size).toBe(0);
    const deferred = vi.fn(
      (_url: string, { signal }: { signal: AbortSignal }) =>
        new Promise<Response>((_, reject) => {
          signal.addEventListener('abort', () => reject(new DOMException('中止', 'AbortError')), {
            once: true,
          });
        }),
    );
    vi.stubGlobal('fetch', (url: string, options: { signal: AbortSignal }) =>
      url.startsWith('/data/') ? Promise.resolve(new Response('{}')) : deferred(url, options),
    );
    floor.notes.workshopEntries = entries;
    await vi.waitFor(() => expect(deferred).toHaveBeenCalledOnce());
    const signal = deferred.mock.calls[0][1].signal;
    await authorize(off);
    expect(signal.aborted).toBe(true);
    expect(localStorage.getItem(key)).toBeNull();
    expect(card().hashes).toEqual([]);
  });
});
