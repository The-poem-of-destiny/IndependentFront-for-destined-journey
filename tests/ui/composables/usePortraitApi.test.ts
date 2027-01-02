/** @vitest-environment jsdom */
import { beforeEach, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { mount } from '@vue/test-utils';
import type { ImageApiConnection } from '@engine/types/types-api';
import type { UiSettings } from '@ui/stores/settings-types';
import { newPortraitDraft } from '@ui/lib/portrait-draft';
import { usePortraitApi } from '@ui/composables/usePortraitApi';
import PortraitConnectionFields from '@ui/components/settings/image/PortraitConnectionFields.vue';

const settings = reactive({
  portraitDefaults: undefined as UiSettings['portraitDefaults'],
  imageNovelai: { endpointId: '', model: 'nai' },
});
const imageConnections = reactive<ImageApiConnection[]>([]);
const saveImageConnection = vi.fn(async (item: ImageApiConnection) => {
  imageConnections.push(item);
  return item;
});
vi.mock('@ui/stores/settings-store', () => ({
  useSettingsStore: () => ({ settings, saveNow: () => true }),
}));
vi.mock('@ui/stores/api-source-store', () => ({
  useApiSourceStore: () => ({ imageConnections, saveImageConnection }),
}));
vi.mock('@engine/api/bff-base', () => ({ isProxyFallbackEnabled: () => true }));

function start(settingsMode = false) {
  const draft = reactive(newPortraitDraft());
  return usePortraitApi(() => draft, settingsMode);
}

beforeEach(() => {
  settings.portraitDefaults = undefined;
  settings.imageNovelai.endpointId = '';
  imageConnections.splice(0);
  saveImageConnection.mockClear();
});

it('设置一次后新档自动使用生图和独立修图连接，密钥不回填到草稿、偏好或输入框', async () => {
  const setup = start(true);
  setup.provider = 'openai';
  setup.input.apiKey = 'private-gen';
  setup.input.baseUrl = 'https://art.example.org';
  setup.input.model = 'model-g';
  await setup.save();
  setup.draft.editing = true;
  setup.separateEditor = true;
  setup.input.apiKey = 'private-edit';
  setup.input.baseUrl = 'https://edit.example.org/v2';
  await setup.save();
  const next = start();
  expect(next.provider).toBe('openai');
  expect(next.connection).toMatchObject({
    baseUrl: 'https://art.example.org/v1',
    model: 'model-g',
    apiKey: 'private-gen',
  });
  next.draft.editing = true;
  expect(next.connection).toMatchObject({
    baseUrl: 'https://edit.example.org/v2',
    apiKey: 'private-edit',
  });
  expect(JSON.stringify([next.draft, setup.draft, settings])).not.toContain('private-');
  const view = mount(PortraitConnectionFields, { props: { api: next } });
  expect(view.find('input[type=password]').exists()).toBe(false);
  expect(view.html()).not.toContain('private-');
  expect(view.text()).toContain('已保存到本机');
  view.unmount();
});

it('向导临时试用不覆盖下一档默认值，同一个连接重复保存不新增记录', async () => {
  const first = start();
  first.draft.token = 'private-nai';
  expect(saveImageConnection).not.toHaveBeenCalled();
  await first.save();
  const trial = start();
  expect(trial.nai?.apiKey).toBe('private-nai');
  trial.select('');
  expect(trial.draft.token).toBe('');
  trial.draft.token = 'private-nai';
  await trial.save();
  expect(saveImageConnection).toHaveBeenCalledOnce();
  trial.provider = 'openai';
  trial.separateEditor = true;
  trial.input.apiKey = 'private-temp';
  const next = start();
  expect(next.provider).toBe('novelai');
  expect(next.separateEditor).toBe(false);
  expect(next.nai?.apiKey).toBe('private-nai');
  expect(next.draft.openai.apiKey).toBe('');
  expect(JSON.stringify(settings)).not.toContain('private-');
});

it('失效或错配的引用不能使用其他供应商的密钥，切换到自填地址时没有旧密钥', async () => {
  const api = start();
  api.provider = 'openai';
  api.input.apiKey = 'private-gen';
  await api.save();
  const id = api.id;
  api.select('');
  expect(api.input.apiKey).toBe('');
  expect(api.configured).toBe(false);
  settings.portraitDefaults = { novelai: id, openai: 'missing' };
  const next = start();
  expect(next.nai).toBeUndefined();
  expect(next.configured).toBe(false);
  next.provider = 'openai';
  expect(next.configured).toBe(false);
  expect(next.connection.apiKey).toBe('');
});

it('自填地址校验及本地存储失败不改默认连接、不回显异常里的私密内容', async () => {
  const api = start();
  api.provider = 'openai';
  api.input.baseUrl = 'https://example.org?token=private';
  api.input.apiKey = 'private-key';
  await api.save();
  expect(saveImageConnection).not.toHaveBeenCalled();
  api.input.baseUrl = 'https://example.org';
  saveImageConnection.mockRejectedValueOnce(new Error('private-key'));
  await api.save();
  expect(api.error).toContain('保存失败');
  expect(api.error).not.toContain('private');
  expect(api.input.apiKey).toBe('private-key');
  expect(settings.portraitDefaults).toBeUndefined();
});
