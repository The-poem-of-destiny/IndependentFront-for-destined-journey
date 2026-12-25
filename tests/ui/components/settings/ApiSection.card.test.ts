/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import ApiSection from '@ui/components/settings/ApiSection.vue';
import { cardSettingsKey } from '@ui/components/settings/card-settings';

const state = vi.hoisted(() => ({
  toast: vi.fn(),
  saveSource: vi.fn(),
  source: {
    kind: 'llm',
    id: 'saved',
    revision: 3,
    name: '本地对话',
    protocol: 'openai-chat',
    model: 'gemini-3.8-flash',
    baseUrl: 'https://saved.test/v1',
    apiKey: 'old-test-value',
    defaultParameters: { temperature: 1.7, maxTokens: 333 },
    bodyOverrides: { top_p: 0.9, custom: true },
    bodyOmitPaths: ['/max_tokens'],
    headerOverrides: { 'x-tenant': 'abc' },
    timeoutMs: 5000,
    contextWindowTokens: 8000,
  },
}));
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({
    settings: {
      apiPool: [
        {
          kind: 'embedding',
          id: 'e',
          name: '向量源',
          baseUrl: 'https://embedding.test',
          apiKey: 'e',
        },
        state.source,
        { kind: 'reranker', id: 'r', name: '重排源', baseUrl: 'https://rerank.test', apiKey: 'r' },
      ],
    },
    apiRpmPolicies: [],
  }),
}));
vi.mock('@ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({
    sources: [state.source],
    initialize: vi.fn(),
    invalidSourceIds: ['bad'],
    imageConnections: [{ name: '出图源' }],
    saveSource: state.saveSource,
  }),
}));
vi.mock('@ui/stores/ui-store', () => ({ useUIStore: () => ({ toast: state.toast }) }));
vi.mock('@engine/api/api-rpm-limiter', () => ({
  credentialIdFor: async () => 'credential',
  scheduleApiRequest: (_entry: unknown, _signal: unknown, run: () => unknown) => run(),
}));
enableAutoUnmount(afterEach);
const request = vi.fn();
const model = 'gemini-3.8-flash';
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', request);
});
afterEach(() => vi.unstubAllGlobals());

async function setup(retrieval = false) {
  const wrapper = mount(ApiSection, {
    props: { retrieval },
    global: {
      provide: { [cardSettingsKey]: ref(true) },
      stubs: {
        AppModal: {
          props: ['open'],
          template: '<div v-if="open"><slot/><slot name="footer"/></div>',
        },
      },
    },
  });
  await flushPromises();
  const click = async (label: string) => {
    const button = wrapper.findAll('button').find((el) => el.text().includes(label));
    expect(button, label).toBeDefined();
    await button!.trigger('click');
    await flushPromises();
  };
  return { wrapper, click };
}

describe('原卡对话连接', () => {
  it('编辑已有连接后再新建，对话请求超时恢复为十分钟', async () => {
    const { wrapper, click } = await setup();
    await click('编辑');
    await click('取消');
    await click('添加 API');
    await click('高级设置');
    const timeout = wrapper.findAll('label').find((el) => el.text().includes('请求超时'));
    expect(timeout!.get<HTMLInputElement>('input').element.value).toBe('600000');
  });

  it('记忆设置复用连接编辑器，只允许添加检索源', async () => {
    const { wrapper, click } = await setup(true);
    expect(wrapper.text()).toContain('向量源');
    expect(wrapper.text()).toContain('重排源');
    expect(wrapper.text()).not.toContain('本地对话');
    await click('添加 API');
    const kind = wrapper.get<HTMLSelectElement>('select');
    expect(kind.element.value).toBe('embedding');
    expect(kind.text()).not.toContain('LLM');
    await kind.setValue('reranker');
    expect(wrapper.findAll('select')[1].text()).toContain('Rerank');
    expect(wrapper.get('.api-form').text()).not.toMatch(/默认采样|对话模型|世界书/);
  });

  it('按用途过滤列表和限流设置，隐藏旧版操作，编辑时保留旧档的隐藏参数', async () => {
    const { wrapper, click } = await setup();
    expect(wrapper.findAll('.api-card-body')).toHaveLength(1);
    expect(wrapper.text()).toContain('本地对话');
    expect(wrapper.text()).not.toMatch(/模型推荐|旧版本|Embedding|Reranker|全局 RPM/u);
    await click('请求限速');
    expect(wrapper.get('.rpm-list').text()).toContain('本地对话');
    expect(wrapper.text()).not.toMatch(/向量源|重排源|出图源/u);
    await click('编辑');
    await click('高级设置');
    expect(wrapper.get('.api-form').text()).not.toMatch(
      /用途|模板|Agent|世界书|温度|默认采样|Temperature|Top P|请求体参数|省略字段/u,
    );
    expect(wrapper.findAll('select')).toHaveLength(1);
    expect(wrapper.get('.api-form').text()).toContain('自定义请求头');
    expect(wrapper.get<HTMLInputElement>('input[type="password"]').element.value).not.toBe(
      state.source.apiKey,
    );
    await wrapper.get('input[placeholder="连接名称"]').setValue('新名称');
    await click('保存修改');
    const { model: previous, ...saved } = state.source;
    expect(state.saveSource).toHaveBeenCalledWith(
      expect.objectContaining({ ...saved, name: '新名称', defaultModel: previous }),
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('测试只发一次当前草稿的对话请求，不带旧参数、不拉列表，保留替换后的密钥', async () => {
    request.mockResolvedValueOnce(
      Response.json({
        choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
      }),
    );
    const { wrapper, click } = await setup();
    await click('编辑');
    await wrapper
      .get('input[placeholder="服务商提供的基础地址"]')
      .setValue('https://draft.test/v1/');
    await wrapper.get('input[type="password"]').setValue('new-test-value');
    await click('测试连接');
    expect(request).toHaveBeenCalledOnce();
    const [url, init] = request.mock.calls[0];
    expect(url).toBe('/api/llm/openai-chat/generate');
    expect(init.headers).toMatchObject({
      'X-Target-Base-URL': 'https://draft.test/v1',
      'X-Model-ID': model,
      Authorization: 'Bearer new-test-value',
    });
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model, max_tokens: 128, stream: false });
    expect(body.messages).toHaveLength(1);
    // 协议适配器自带默认值，连接里保存的旧值和附加字段不能混入探测。
    expect(body.temperature).not.toBe(state.source.defaultParameters.temperature);
    expect(body.top_p).not.toBe(state.source.bodyOverrides.top_p);
    expect(body).not.toHaveProperty('custom');
    expect(state.toast).toHaveBeenCalledWith('连接测试通过', 'success');
    expect(state.saveSource).not.toHaveBeenCalled();
    await click('保存修改');
    expect(state.saveSource).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'new-test-value' }),
    );
  });

  it('修改草稿时结束旧探测，迟到的响应不能把新密钥改回旧值', async () => {
    let finish!: (value: Response) => void;
    request.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    const { wrapper, click } = await setup();
    await click('编辑');
    await click('测试连接');
    await wrapper.get('input[type="password"]').setValue('updated-during-test');
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    finish(Response.json({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }));
    await flushPromises();
    expect(state.toast).not.toHaveBeenCalled();
    await click('保存修改');
    expect(state.saveSource).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'updated-during-test' }),
    );
  });

  it('新连接可以先获取列表，未保存的模型也能测试，异常响应不能显示成功', async () => {
    request.mockResolvedValueOnce(Response.json({ data: [{ id: model }] }));
    request.mockResolvedValueOnce(Response.json({ choices: [] }));
    const { wrapper, click } = await setup();
    await click('添加 API');
    await wrapper
      .get('input[placeholder="服务商提供的基础地址"]')
      .setValue('https://draft.test/v1');
    await click('获取模型');
    expect(request.mock.calls[0][0]).toBe('/api/llm/openai-chat/models');
    await wrapper.get('.model-combo input').trigger('focus');
    await wrapper.get('.model-option').trigger('mousedown');
    await click('测试连接');
    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.parse(request.mock.calls[1][1].body).model).toBe(model);
    expect(state.toast).toHaveBeenLastCalledWith(expect.stringContaining('连接测试失败'), 'error');
    expect(state.saveSource).not.toHaveBeenCalled();
  });
});
