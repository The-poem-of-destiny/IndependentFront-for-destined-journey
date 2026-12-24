/**
 * 设置页 Agent 子导航 —— 「上次选的那个」要能回得来
 *
 * 修的 bug：主导航里**每一个**按钮（包括「Agent 配置」自己）都无条件
 * `activeAgent = null`。而 `activeSection` 初值是 'api'，想进 Agent 分区必须点那
 * 一下 —— 于是 `s.activeAgent` 变成一个存了却永远读不回来的值，用户每次进来都落在
 * 「← 请从左侧选择一个 Agent」空态。持久化白做，还白搭一次点击。
 *
 * 两层守：
 *   1. 纯函数 `resolveAgentSelection` 的行为（陈旧 id / 空值 / D53 的 image_prompt）
 *   2. 接线本身 —— 源码断言，照本目录既有做法（mount 整个设置页要拖进 API 池 /
 *      世界书 / Agent 一整片启动逻辑）
 */
import { describe, it, expect } from 'vitest';
import source from '@ui/components/settings/SettingsPage.vue?raw';
import agentSectionSource from '@ui/components/settings/agent/AgentSection.vue?raw';
import {
  AGENT_LIST,
  generationSettingsGroups,
  resolveAgentSelection,
} from '@ui/components/settings/agent/agent-list';

describe('resolveAgentSelection', () => {
  it('清单里有的 id 原样放行', () => {
    expect(resolveAgentSelection('story')).toBe('story');
    for (const a of AGENT_LIST) expect(resolveAgentSelection(a.id)).toBe(a.id);
  });

  it('清单里没有的陈旧 id → null（否则页头渲染成空白，子导航无一项高亮）', () => {
    expect(resolveAgentSelection('已经下线的_agent')).toBeNull();
  });

  it('image_prompt → null —— 它按 D53 刻意不在 AGENT_LIST 里', () => {
    expect(AGENT_LIST.some((a) => a.id === 'image_prompt')).toBe(false);
    expect(resolveAgentSelection('image_prompt')).toBeNull();
  });

  it('combat 在清单里 —— 战斗侧链不进主 DAG，但设置页要能选中编辑（接线修复）', () => {
    expect(AGENT_LIST.some((a) => a.id === 'combat')).toBe(true);
    expect(resolveAgentSelection('combat')).toBe('combat');
    const entry = AGENT_LIST.find((a) => a.id === 'combat');
    expect(entry?.name).toBeTruthy();
    expect(entry?.desc).toBeTruthy();
  });

  it('战斗仅保留主持人一个配置 id（C5a 移除 combat_enemy）', () => {
    expect(AGENT_LIST.find((a) => a.id === 'combat')?.name).toBe('战斗主持人');
    expect(AGENT_LIST.some((a) => a.id === 'combat_enemy')).toBe(false);
    expect(resolveAgentSelection('combat_enemy')).toBeNull();
  });

  it('空值一律 null，不抛', () => {
    expect(resolveAgentSelection(null)).toBeNull();
    expect(resolveAgentSelection(undefined)).toBeNull();
    expect(resolveAgentSelection('')).toBeNull();
  });
});

describe('SettingsPage 主导航接线', () => {
  it('导航点击走 selectSection，模板里不再内联置 null', () => {
    // 只看 <template>：bug 本体是那个内联 handler，而 <script> 的注释里正记着
    // 它长什么样 —— 拿整份源码做否定断言会被自己的注释绊倒
    const template = source.slice(source.indexOf('<template>'), source.indexOf('</template>'));
    expect(template).toContain('@click="selectSection(item.key)"');
    expect(template).not.toContain('activeAgent = null');
  });

  it('仅两个直出配置可作为主生成，同时保留两种模式共用的记忆和大纲', () => {
    const groups = generationSettingsGroups(false);
    expect(groups.map((group) => group.key)).toEqual(['direct', 'auxiliary']);
    expect(groups[0].items.map((entry) => entry.id)).toEqual(['direct_main', 'direct_cached']);
    const entries = groups.flatMap((group) => group.items);
    expect(entries.map((entry) => entry.id)).toEqual(
      expect.arrayContaining(['memory_summary', 'memory_recall', 'plot_outline']),
    );
    expect(resolveAgentSelection('story', entries)).toBeNull();
    expect(resolveAgentSelection('direct_cached', entries)).toBe('direct_cached');
  });

  it('加载旧档后能维护旧绑定，记忆配置只出现一次', () => {
    const entries = generationSettingsGroups(true).flatMap((group) => group.items);
    expect(resolveAgentSelection('story', entries)).toBe('story');
    expect(entries.map((entry) => entry.id).sort()).toEqual(
      AGENT_LIST.map((entry) => entry.id).sort(),
    );
  });
});

describe('SettingsPage Agent 子导航分组', () => {
  const template = source.slice(source.indexOf('<template>'), source.indexOf('</template>'));

  it('按当前存档的可见分组渲染，组标题是文字不是按钮，行仍是按钮且点击走 selectAgent', () => {
    expect(template).toContain('v-for="group in visibleGroups"');
    expect(template).toContain('v-for="ag in group.items"');
    expect(template).toMatch(/<h4[^>]*class="sub-nav-group-title"/);
    expect(template).toMatch(/<button\s+v-for="ag in group\.items"/);
    expect(template).toContain('@click="selectAgent(ag.id)"');
  });

  it('每行保留 API 角标，四态由 describeAgentBinding 推导（S-08，行为测试见 SettingsPage.binding-badges）', () => {
    expect(template).toContain(':class="badgeOf(ag.id).cls"');
    expect(template).toContain(':data-binding="agentBindings[ag.id]?.kind"');
    expect(source).toContain('describeAgentBinding(');
  });

  it('「本存档使用」只在有活跃存档时出现', () => {
    expect(template).toContain('saveUsedAgents?.has(ag.id)');
    const start = source.indexOf('const saveUsedAgents');
    const body = source.slice(start, source.indexOf('\n});', start));
    expect(body).toContain('if (!save) return null;');
  });
});

describe('双角色方案定案后的设置面', () => {
  it('不再渲染试运行开关或读取旧配置键', () => {
    expect(agentSectionSource).not.toContain('拆分主持人与敌方决策');
    expect(agentSectionSource).not.toContain('combatAgentSplitEnabled');
  });
});
