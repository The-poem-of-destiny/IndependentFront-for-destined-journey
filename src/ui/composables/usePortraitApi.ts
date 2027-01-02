import { computed, reactive, ref, watch } from 'vue';
import { isProxyFallbackEnabled } from '@engine/api/bff-base';
import { NAI_IMAGE_API_BASE } from '../lib/image-client';
import { imageBase } from '../lib/portrait-openai';
import type { newPortraitDraft } from '../lib/portrait-draft';
import { confirmDialog } from '../lib/confirm-dialog';
import { useApiSourceStore } from '../stores/api-source-store';
import { useSettingsStore } from '../stores/settings-store';

type Draft = ReturnType<typeof newPortraitDraft>;

// 编辑的是临时输入。已保存的密钥只在发请求时读取，不回填到输入框或建档数据。
export function usePortraitApi(draft: () => Draft, settingsMode = false) {
  const sources = useApiSourceStore();
  const settings = useSettingsStore();
  const defaults = computed(() => settings.settings.portraitDefaults);
  const pending = ref(false);
  const error = ref('');
  const provider = computed({
    get: () => draft().provider ?? (defaults.value?.provider === 'openai' ? 'openai' : 'novelai'),
    set(value: 'novelai' | 'openai') {
      draft().provider = value;
      if (settingsMode) settings.settings.portraitDefaults = { ...defaults.value, provider: value };
    },
  });
  const separateEditor = computed({
    get: () => draft().separateEditor ?? defaults.value?.separateEditor === true,
    set(value: boolean) {
      draft().separateEditor = value;
      if (settingsMode)
        settings.settings.portraitDefaults = { ...defaults.value, separateEditor: value };
    },
  });
  const kind = computed(() =>
    draft().editing ? (separateEditor.value ? 'editor' : 'openai') : provider.value,
  );
  const useNai = computed(() => kind.value === 'novelai');
  const available = computed(() => !useNai.value || isProxyFallbackEnabled());
  const options = computed(() =>
    sources.imageConnections.filter(
      (item) => item.provider === (useNai.value ? 'novelai' : 'openai-images'),
    ),
  );
  const defaultId = computed(
    () =>
      defaults.value?.[kind.value] ??
      (useNai.value ? settings.settings.imageNovelai.endpointId : '') ??
      '',
  );
  // 临时输入只覆盖当时那条连接。若在设置页换了默认连接，返回向导后显示新选择。
  const id = computed(() =>
    draft().temporary[kind.value] === defaultId.value ? '' : defaultId.value,
  );
  const saved = computed(() => options.value.find((item) => item.id === id.value));
  const input = computed(() => (kind.value === 'editor' ? draft().editor : draft().openai));
  const nai = computed(() => (id.value ? saved.value : { apiKey: draft().token, name: 'NovelAI' }));
  const connection = computed(() => {
    if (!id.value) return input.value;
    const item = saved.value;
    return { apiKey: item?.apiKey ?? '', model: item?.model ?? '', baseUrl: item?.baseUrl ?? '' };
  });
  const configured = computed(
    () =>
      available.value &&
      (useNai.value
        ? !!nai.value?.apiKey.trim()
        : !!(
            connection.value.apiKey.trim() &&
            connection.value.model.trim() &&
            connection.value.baseUrl.trim()
          )),
  );
  const host = computed(() => {
    if (useNai.value || !configured.value) return '';
    try {
      return new URL(connection.value.baseUrl).host;
    } catch {
      return '';
    }
  });
  watch([kind, draft], () => {
    error.value = '';
  });

  function select(value: string) {
    error.value = '';
    if (!value) {
      draft().temporary[kind.value] = defaultId.value;
      return;
    }
    delete draft().temporary[kind.value];
    const preference = draft().editing
      ? { separateEditor: separateEditor.value }
      : { provider: provider.value };
    settings.settings.portraitDefaults = { ...defaults.value, ...preference, [kind.value]: value };
    if (useNai.value) draft().token = '';
    else input.value.apiKey = '';
    if (!settings.saveNow()) error.value = '连接可用，但未能保存默认选择。';
  }

  async function save() {
    if (!configured.value || id.value || pending.value) return;
    const target = draft();
    const slot = kind.value;
    let baseUrl: string;
    try {
      baseUrl = useNai.value ? NAI_IMAGE_API_BASE : imageBase(input.value.baseUrl);
    } catch {
      error.value = '请填写 HTTPS 图像 API 基址，本机回环地址也可用 HTTP。';
      return;
    }
    pending.value = true;
    try {
      const apiKey = (useNai.value ? target.token : input.value.apiKey).trim();
      const model = useNai.value ? undefined : input.value.model.trim();
      const existing = options.value.find(
        (item) => item.apiKey === apiKey && item.baseUrl === baseUrl && item.model === model,
      );
      const uuid = crypto.randomUUID();
      const item =
        existing ??
        (await sources.saveImageConnection({
          id: uuid,
          name:
            (model ? new URL(baseUrl).host + ' · ' + model : 'NovelAI') + ' · ' + uuid.slice(0, 4),
          baseUrl,
          apiKey,
          model,
          provider: useNai.value ? 'novelai' : 'openai-images',
          timeoutMs: 120000,
        }));
      if (draft() === target && slot === kind.value) select(item.id);
    } catch {
      error.value = '连接保存失败，请检查本机存储后重试。';
    } finally {
      pending.value = false;
    }
  }

  async function remove() {
    const item = saved.value;
    if (!item || pending.value) return;
    pending.value = true;
    try {
      if (
        !(await confirmDialog({
          title: '删除图像连接',
          message: '从本机删除「' + item.name + '」？所有使用此连接的生图和修图设置都将失效。',
          confirmLabel: '删除',
          cancelLabel: '取消',
          danger: true,
        }))
      )
        return;
      await sources.removeImageConnection(item.id);
      error.value = '';
    } catch {
      error.value = '删除连接失败，请重试。';
    } finally {
      pending.value = false;
    }
  }
  return reactive({
    draft: computed(draft),
    provider,
    separateEditor,
    useNai,
    available,
    options,
    id,
    saved,
    input,
    nai,
    connection,
    configured,
    host,
    pending,
    error,
    select,
    save,
    remove,
  });
}
