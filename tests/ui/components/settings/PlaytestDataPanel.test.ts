// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { clearAllData } from '../../../../src/core/persistence/database';
import { listAllPlaytest } from '../../../../src/core/persistence/playtest-records';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  sessionRef: null as {
    value: { user: { id: string }; serverUrl?: string; access?: { eligible: boolean } } | null;
  } | null,
}));

async function installFreshDiscordAuthMock() {
  const { shallowRef } = await import('vue');
  const sessionRef = shallowRef<{
    user: { id: string };
    serverUrl?: string;
    access?: { eligible: boolean };
  } | null>({ user: { id: '123' }, access: { eligible: true } });
  const revisionRef = shallowRef(0);
  mocks.sessionRef = sessionRef;
  vi.doMock('../../../../src/ui/lib/discord-auth-client', () => ({
    authenticatedPackRequest: (...args: unknown[]) => mocks.request(...args),
    discordSession: sessionRef,
    discordAuthRevision: revisionRef,
    effectivePackNow: () => Date.now(),
    PackApiError: class extends Error {
      constructor(
        public readonly status: number,
        public readonly code: string,
        message: string,
        public readonly retryAfterMs = 0,
      ) {
        super(message);
      }
    },
  }));
}

describe('PlaytestDataPanel 历史批次管理与撤回冲突提示（PT-01 / PT-05）', () => {
  beforeEach(async () => {
    await clearAllData();
    localStorage.clear();
    mocks.request.mockReset();
    vi.resetModules();
    await installFreshDiscordAuthMock();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('首页同意卡与设置页都在参与前说明模型信息和数据关联范围', async () => {
    const client = await import('../../../../src/ui/lib/playtest-client');
    const { default: PlaytestConsentCard } =
      await import('../../../../src/ui/components/home/PlaytestConsentCard.vue');
    const { default: PlaytestDataPanel } =
      await import('../../../../src/ui/components/settings/PlaytestDataPanel.vue');
    client.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'alpha',
      endsAt: null,
    };
    for (const wrapper of [mount(PlaytestConsentCard), mount(PlaytestDataPanel)]) {
      const text = wrapper.text();
      expect(text).toContain('模型名称、接口协议、请求轮数');
      expect(text).toContain('应用与内容包版本');
      expect(text).toContain('会话标识');
      expect(text).toContain('存档编号的哈希值');
      expect(text).toContain('自动收集不含 API Key');
      wrapper.unmount();
    }
  });

  it('当前批次无记录且测试关闭时，只要本人有历史批次数据或联系授权冲突仍渲染面板并支持导出/清空/重新撤回', async () => {
    const client = await import('../../../../src/ui/lib/playtest-client');
    const { default: PlaytestDataPanel } =
      await import('../../../../src/ui/components/settings/PlaytestDataPanel.vue');

    // 账号 A 在批次 alpha-1 留下反馈，并触发一次联系授权撤回冲突
    client.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'alpha-1',
      endsAt: null,
    };
    mocks.request.mockResolvedValueOnce({ ok: true, contactable: true });
    client.setPlaytestConsent(true, true);
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));

    await client.submitPlaytestReport({
      category: 'narrative',
      severity: 'major',
      text: 'PANEL_A_COHORT_1',
    });

    const newerConsentAt = Date.now() + 3_000;
    mocks.request.mockResolvedValueOnce({
      ok: true,
      serverTime: Date.now(),
      contactable: true,
      conflict: true,
      consentAt: newerConsentAt,
    });
    client.setPlaytestConsent(false, false);
    await vi.waitFor(() => expect(client.playtestContactConflict.value).not.toBeNull());

    // 账号 B 在批次 alpha-1 也留一条反馈
    mocks.sessionRef!.value = { user: { id: '456' }, access: { eligible: true } };
    client.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'alpha-1',
      endsAt: null,
    };
    await client.submitPlaytestReport({
      category: 'ui',
      severity: 'minor',
      text: 'PANEL_B_COHORT_1',
    });

    // 切回账号 A，中心服已切到批次 alpha-2 且当前无新记录、测试暂停
    mocks.sessionRef!.value = { user: { id: '123' }, access: { eligible: true } };
    client.playtestServerConfig.value = {
      enabled: false,
      canUpload: false,
      cohort: 'alpha-2',
      endsAt: null,
    };
    await client.refreshPlaytestCounts();

    const wrapper = mount(PlaytestDataPanel, {
      global: {
        stubs: {
          AppModal: {
            props: ['open', 'title'],
            template:
              '<div v-if="open" data-testid="modal"><h3>{{ title }}</h3><slot /><slot name="footer" /></div>',
          },
        },
      },
    });
    await flushPromises();

    // 1) 面板展示冲突警告，点击「重新撤回联系授权」后发送更新时间戳并消除冲突
    expect(wrapper.find('[data-testid="playtest-contact-conflict"]').exists()).toBe(true);
    mocks.request.mockResolvedValueOnce({
      ok: true,
      serverTime: Date.now(),
      contactable: false,
      consentAt: newerConsentAt + 1,
    });
    await wrapper.get('[data-testid="playtest-retry-revoke"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="playtest-contact-conflict"]').exists()).toBe(false);

    // 2) 历史批次区展示 A 的 alpha-1（不含 B），可导出与确认清空
    const historyBox = wrapper.get('[data-testid="playtest-history-cohorts"]');
    expect(historyBox.text()).toContain('alpha-1');
    expect(historyBox.text()).toContain('1 条反馈');

    const blobs: Blob[] = [];
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    const origClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = vi.fn((b: Blob) => {
      blobs.push(b);
      return 'blob:panel-history';
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
    HTMLAnchorElement.prototype.click = vi.fn();
    try {
      await wrapper.get('[data-testid="playtest-history-export"]').trigger('click');
      await flushPromises();
    } finally {
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
      HTMLAnchorElement.prototype.click = origClick;
    }
    const exportedText = await blobs[0]!.text();
    expect(exportedText).toContain('PANEL_A_COHORT_1');
    expect(exportedText).not.toContain('PANEL_B_COHORT_1');

    // 点击历史批次「清空」→ 弹确认窗 → 点「确认清空」
    await wrapper.get('[data-testid="playtest-history-clear"]').trigger('click');
    await flushPromises();
    // 确认期间切到同样拥有 alpha-1 的 B，不能把 A 的确认应用到 B。
    mocks.sessionRef!.value = { user: { id: '456' }, access: { eligible: true } };
    client.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'alpha-2',
      endsAt: null,
    };
    await client.refreshPlaytestCounts();
    await flushPromises();
    expect(wrapper.find('[data-testid="modal"]').exists()).toBe(false);
    mocks.sessionRef!.value = { user: { id: '123' }, access: { eligible: true } };
    client.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'alpha-2',
      endsAt: null,
    };
    await client.refreshPlaytestCounts();
    await flushPromises();
    expect(wrapper.find('[data-testid="modal"]').exists()).toBe(false);
    await wrapper.get('[data-testid="playtest-history-clear"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="modal"]').exists()).toBe(true);
    client.playtestServerConfig.value = {
      enabled: true,
      canUpload: true,
      cohort: 'alpha-3',
      endsAt: null,
    };
    await client.refreshPlaytestCounts();
    await flushPromises();
    expect(wrapper.find('[data-testid="modal"]').exists()).toBe(false);
    await wrapper.get('[data-testid="playtest-history-clear"]').trigger('click');
    await flushPromises();
    const modal = wrapper.get('[data-testid="modal"]');
    expect(modal.text()).toContain('alpha-1');
    const confirmBtn = modal.findAll('button').find((b) => b.text().trim() === '确认清空')!;
    await confirmBtn.trigger('click');
    await flushPromises();

    // A 的 alpha-1 已清空，B 的 alpha-1 完好保留
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="playtest-history-cohorts"]').exists()).toBe(false);
    });
    expect(
      (await listAllPlaytest({ ownerKey: 'user:123', cohort: 'alpha-1' })).reports,
    ).toHaveLength(0);
    expect(
      (await listAllPlaytest({ ownerKey: 'user:456', cohort: 'alpha-1' })).reports,
    ).toHaveLength(1);
    wrapper.unmount();
  });
});
