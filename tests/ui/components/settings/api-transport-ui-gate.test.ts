// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { configureBffRuntime, resetBffRuntimeConfig } from '../../../../src/core/api/bff-base';
import { buildApiEndpoints } from '../../../../src/ui/lib/endpoint-resolver';
import ApiSection from '../../../../src/ui/components/settings/ApiSection.vue';
import ImageConnectionCard from '../../../../src/ui/components/settings/image/ImageConnectionCard.vue';

vi.mock('../../../../src/ui/stores/api-source-store', () => ({
  findApiSourceBindings: () => ({ agentIds: [], retrieval: [] }),
  sourceForStorage: (s: unknown) => s,
  useApiSourceStore: () => ({
    sources: [],
    imageConnections: [],
    invalidSourceIds: [],
    initialize: vi.fn().mockResolvedValue(undefined),
    saveSource: vi.fn(),
    removeSource: vi.fn(),
    saveImageConnection: vi.fn(),
    removeImageConnection: vi.fn(),
    purgeInvalidSources: vi.fn().mockResolvedValue(0),
  }),
}));

describe('前端兜底转发 UI 默认隐藏门控', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    resetBffRuntimeConfig();
    document.body.innerHTML = '';
  });

  it('公网默认态下，ApiSection 与 ImageConnectionCard 完全不渲染传输方式 / 服务端转发选项', async () => {
    configureBffRuntime({
      isWebDeploy: true,
      defaultTransportMode: 'direct',
      proxyFallbackEnabled: false,
      showTransportModeUi: false,
    });

    const imageWrapper = mount(ImageConnectionCard);
    expect(imageWrapper.text()).not.toContain('传输方式');
    expect(imageWrapper.text()).not.toContain('服务端转发');
    imageWrapper.unmount();

    const apiWrapper = mount(ApiSection, {
      global: { stubs: { AppModal: { template: '<div><slot /><slot name="footer" /></div>' } } },
    });
    const advancedBtn = apiWrapper.find('.advanced-toggle');
    await advancedBtn.trigger('click');
    expect(apiWrapper.text()).not.toContain('传输方式');
    expect(apiWrapper.text()).not.toContain('服务端转发');
    apiWrapper.unmount();
  });

  it('显式开启转发开关后，两处组件才会渲染传输方式选项', async () => {
    configureBffRuntime({
      isWebDeploy: true,
      defaultTransportMode: 'auto',
      proxyFallbackEnabled: true,
      showTransportModeUi: true,
    });

    const imageWrapper = mount(ImageConnectionCard);
    expect(imageWrapper.text()).toContain('传输方式');
    expect(imageWrapper.text()).toContain('服务端转发');
    imageWrapper.unmount();

    const apiWrapper = mount(ApiSection, {
      global: { stubs: { AppModal: { template: '<div><slot /><slot name="footer" /></div>' } } },
    });
    const advancedBtn = apiWrapper.find('.advanced-toggle');
    await advancedBtn.trigger('click');
    expect(apiWrapper.text()).toContain('传输方式');
    expect(apiWrapper.text()).toContain('仅服务端转发');
    apiWrapper.unmount();
  });

  it('buildApiEndpoints 从 UI 设置池构建游戏端点时严格保留 transportMode（WEB-01）', () => {
    const [directEp, proxyEp] = buildApiEndpoints([
      {
        id: 'pool-direct',
        name: 'Direct Only',
        kind: 'llm',
        protocol: 'openai-chat',
        baseUrl: 'https://direct-llm.test/v1',
        apiKey: 'sk-direct',
        model: 'gpt-direct',
        models: ['gpt-direct'],
        transportMode: 'direct',
      },
      {
        id: 'pool-proxy',
        name: 'Proxy Only',
        kind: 'llm',
        protocol: 'openai-chat',
        baseUrl: 'https://proxy-llm.test/v1',
        apiKey: 'sk-proxy',
        model: 'gpt-proxy',
        models: ['gpt-proxy'],
        transportMode: 'proxy',
      },
    ]);
    expect(directEp?.transportMode).toBe('direct');
    expect(proxyEp?.transportMode).toBe('proxy');
  });
});
