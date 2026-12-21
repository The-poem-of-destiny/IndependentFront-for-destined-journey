// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import type { FloorData } from '@engine/turn/floor-store';
import ScenePanel from '@ui/components/game/ScenePanel.vue';
import StatusHUD from '@ui/components/game/StatusHUD.vue';

// 让误读与误写一样会触发失败，包括缺失值、切换分支及打开详情后的兜底路径。
vi.mock('@ui/stores/game-store', () => ({
  useGameStore: () =>
    new Proxy(
      {},
      {
        get(_, key) {
          throw Error('原卡读取了旧存档 ' + String(key));
        },
        set() {
          throw Error('原卡改写了旧存档');
        },
      },
    ),
}));
vi.mock('@ui/stores/settings-store', () => ({ useSettingsStore: () => ({ settings: {} }) }));
vi.mock('@ui/stores/asset-store', () => ({ useAssetStore: () => ({ assets: [] }) }));

enableAutoUnmount(afterEach);
beforeEach(() => setActivePinia(createPinia()));

function floor(stat: FloorData['stat']): FloorData {
  return { stat, runtime: {}, text: '', input: '', raw: '', operations: [], contentId: 'demo' };
}
const masked = '<sfw>公开</sfw><nsfw>不应展示</nsfw>';
const hidden = { _隐藏: true, 在场: true, 数量: 1 };

describe('原卡快照复用游戏侧栏', () => {
  it('场景沿用时段、地点、在场人物与好感条，分支变化后不残留旧数据', async () => {
    const scene = mount(ScenePanel, {
      props: {
        turnFloor: floor({
          世界: { 时间: '测试纪元488年-3月-5日-星期一-9:03', 地点: '港口-码头', 天气: masked },
          关系列表: {
            行商: { 在场: true, 等级: 3, 好感度: -18, 心里话: masked, 生命层级: '第一层/普通' },
            路人: { 在场: false },
            隐形人: hidden,
            _草稿: { 在场: true },
          },
        }),
      },
    });
    expect(scene.get('.scene-date-line').text()).toContain('三月5日 周一');
    expect(scene.get('.scene-tod-line').text()).toContain('09:03');
    expect(scene.get('.scene-location').text()).toBe('港口 · 码头');
    expect(scene.get('.scene-weather').text()).toBe('公开');
    expect(scene.findAll('.scene-npc-item')).toHaveLength(1);
    expect(scene.get('.npc-name').text()).toBe('行商');
    expect(scene.get('.aff-text').text()).toContain('-18');
    expect(scene.get('.npc-tier').text()).toBe('T1');
    await scene.get('.scene-npc-item').trigger('focus');
    expect(document.querySelector('#npc-thought-pop')?.textContent).toContain('公开');
    expect(document.querySelector('#npc-thought-pop')?.textContent).not.toContain('不应展示');
    await scene.get('.scene-npc-item').trigger('click');
    await scene.get('[aria-label="打开地图"]').trigger('click');
    expect(scene.emitted('toolClick')).toEqual([['characters'], ['map']]);
    await scene.setProps({ turnFloor: floor({ 世界: { 时间: '次日清晨' } }) });
    expect(scene.get('.scene-date-line').text()).toBe('次日清晨');
    expect(scene.find('.scene-npc-item').exists()).toBe(false);
    expect(scene.find('.scene-weather').exists()).toBe(false);
  });

  it('任务使用同一分组，展开世界消息只读快照', async () => {
    const turnFloor = floor({
      任务列表: {
        护送: { 目标: masked, 关注度: '低' },
        侦查: { 关注度: '高' },
        接应: { 状态: '已完成' },
        内部任务: hidden,
      },
      新闻: { 通报: { 近况: masked, _草稿: '内部消息' }, 未解锁: hidden },
    });
    const before = JSON.stringify(turnFloor);
    const scene = mount(ScenePanel, { props: { turnFloor } });
    const tabs = scene.findAll('.tab-item');
    await tabs[1].trigger('click');
    expect(scene.findAll('.quest-name').map((entry) => entry.text())).toEqual([
      '侦查',
      '护送',
      '接应',
    ]);
    expect(scene.get('.quest-obj').text()).toBe('公开');
    expect(scene.find('[aria-label="打开任务面板"]').exists()).toBe(false);
    await tabs[2].trigger('click');
    expect(scene.findAll('.news-item')).toHaveLength(1);
    await scene.get('.news-item').trigger('click');
    expect(scene.get('.news-content').text()).toContain('公开');
    expect(scene.text()).not.toContain('不应展示');
    expect(JSON.stringify(turnFloor)).toBe(before);
  });

  it('角色状态条读取快照上限和经验，指令只交回原卡宿主', async () => {
    const props = {
      turnUser: '旅客',
      turnFloor: floor({
        命运点数: 0,
        主角: {
          生命值: { 当前: 45, 上限: { _基础: 80, 额外: -5 } },
          法力值: { 当前: 0, 上限: { _基础: 0, 额外: 0 } },
          体力值: { 当前: 16, 上限: { _基础: 35, 额外: 9 } },
          累计经验值: 28,
          升级所需经验: 149,
          等级: 1,
          属性点: 3,
          属性: { 力量: 9 },
          金钱: 73,
          种族: masked,
          职业: ['水手'],
          状态效果: { 祝福: { 剩余时间: '下一场雨', 层数: 2 }, 隐藏状态: hidden },
        },
      }),
    };
    const hud = mount(StatusHUD, { props });
    expect(hud.get('.summary-name').text()).toBe('旅客');
    expect(hud.get('.identity-line').text()).toContain('公开');
    expect(hud.get('.identity-line').text()).toContain('水手');
    expect(hud.findAll('.res-values').map((bar) => bar.text())).toEqual([
      '45 / 75',
      '0 / 0',
      '16 / 44',
      '28 / 149',
    ]);
    expect(hud.get('.hold-fp').text()).toBe('0 FP');
    expect(hud.get('.hold-money').text()).toBe('73 G');
    expect(hud.get('.attr-free').text()).toContain('3');
    expect(hud.find('.attr-plus').exists()).toBe(false);
    expect(hud.get('.kv-value').text()).toBe('9');
    expect(hud.findAll('.buff-row')).toHaveLength(1);
    expect(hud.get('.buff-row').text()).toContain('下一场雨');
    await hud.get('.persona-edit-button').trigger('click');
    await hud.get('.hold-open-action').trigger('click');
    expect(hud.emitted('toolClick')).toEqual([['characters'], ['items']]);
    await hud.setProps({ turnFloor: floor({}), turnUser: '{{user}}', turnBusy: true });
    expect(hud.get('.summary-name').text()).toBe('主角');
    expect(hud.get('.hold-fp').text()).toBe('— FP');
    expect(hud.get('.hold-money').text()).toBe('— G');
    expect(hud.find('.exp-max').exists()).toBe(false);
    expect(hud.find('.resource-bar').exists()).toBe(false);
    expect(hud.get('.hold-open-action').attributes('disabled')).toBeDefined();
  });

  it('持有物四个页签共用行模型且过滤隐藏项和标记', async () => {
    const turnFloor = floor({
      主角: {
        装备: { 短刀: { 位置: '武器', 描述: masked, 效果: { 锋利: masked, _暗值: '不应展示' } } },
        背包: { 草药: { 类型: '材料', 数量: 2 }, 药水: { 类型: '消耗品', 数量: 3 }, 暗袋: hidden },
        技能: { 翻滚: { 消耗: '体力 5' }, 暗招: hidden },
      },
    });
    const hud = mount(StatusHUD, { props: { turnFloor } });
    const tabs = hud.findAll('.tab-item');
    expect(hud.get('.item-name').text()).toBe('短刀');
    await hud.get('.item-row').trigger('click');
    expect(hud.get('.det-desc').text()).toBe('公开');
    expect(hud.get('.det-effect').text()).toContain('公开');
    expect(hud.text()).not.toContain('不应展示');
    for (const [i, name] of ['短刀', '草药', '药水', '翻滚'].entries()) {
      await tabs[i].trigger('click');
      expect(hud.findAll('.item-name').map((row) => row.text())).toEqual([name]);
    }
    await hud.get('.item-row').trigger('click');
    expect(hud.get('.det-meta').text()).toContain('体力 5');
  });
});
