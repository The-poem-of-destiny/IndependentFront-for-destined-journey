import { computed, onScopeDispose, reactive, ref } from 'vue';
import {
  getActivePackPayload,
  isProtectedContentInstalled,
  subscribePackRuntime,
} from '@engine/content/pack-runtime';
import { FloorStore } from '@engine/turn/floor-store';
import { useCreateStore, type TurnCreationData } from '../stores/create-store';
import { useContentStore } from '../stores/content-store';
import { useApiSourceStore } from '../stores/api-source-store';
import { useSettingsStore } from '../stores/settings-store';
import { useUIStore } from '../stores/ui-store';
import { buildApiEndpoints } from './endpoint-resolver';
import { createTurnClient } from './turn-client';
import {
  loadNewGamePreset,
  startWithCreationPreset,
  type stageCreationPreset,
} from './turn-presets';
import { loadReferenceRules } from './turn-rules';
import { createStartingFloor } from './turn-creation';
import type { ReadinessIssue } from './journey-readiness';

/** 创建向导只检查原卡、预设和对话连接，不读取旧的代理配置。 */
export function useTurnCreation() {
  const store = useCreateStore();
  const ui = useUIStore();
  const content = useContentStore();
  const sources = useApiSourceStore();
  const settings = useSettingsStore();
  const presetName = ref('');
  let defaultName = '';
  const presetAvailable = ref(false);
  let defaultProgression: boolean | undefined;
  const warnings = ref<string[]>([]);
  const changed = ref(false);
  let pack = getActivePackPayload();
  let protectedPack = isProtectedContentInstalled();
  let disposed = false;
  function samePack() {
    return pack === getActivePackPayload() && protectedPack === isProtectedContentInstalled();
  }
  const unsubscribe = subscribePackRuntime(() => {
    if (!samePack()) changed.value = true;
  });
  onScopeDispose(() => {
    disposed = true;
    unsubscribe();
  });
  const options = computed(() => {
    const endpoints = buildApiEndpoints(settings.settings.apiPool);
    const items = endpoints.map((endpoint) => ({
      value: endpoint.id,
      label: [endpoint.name, endpoint.defaultModel].filter(Boolean).join(' · '),
    }));
    if (ui.creationEndpointId && !items.some((item) => item.value === ui.creationEndpointId))
      items.unshift({ value: ui.creationEndpointId, label: '原连接已失效' });
    return [
      {
        value: '',
        label: endpoints[0] ? '默认 · ' + endpoints[0].defaultModel : '尚未设置对话 API',
      },
      ...items,
    ];
  });
  const connection = computed(() => {
    try {
      const client = createTurnClient(settings.settings.apiPool, ui.creationEndpointId);
      return { model: client.model, id: String(client.sampling.endpointId) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : '对话连接不可用' };
    }
  });
  const issues = computed(() => {
    const list: ReadinessIssue[] = warnings.value.map((message) => ({ message, blocking: false }));
    if (changed.value) list.push({ message: '内容包已切换或锁定，请重新检查。', blocking: true });
    if (connection.value.error)
      list.push({
        message: connection.value.error + '。可以先保存角色，配置连接后再发送开场。',
        section: 'api',
        blocking: false,
      });
    return list;
  });
  function ensureCurrent() {
    if (disposed || changed.value || !samePack())
      throw new Error('内容包已切换或锁定，请重新检查。');
  }
  async function check(resetMode = false) {
    presetAvailable.value = false;
    presetName.value = '';
    warnings.value = [];
    if (!(await content.ensurePackLeaseActive())) throw new Error('请先在设置中解锁内容包。');
    pack = getActivePackPayload();
    protectedPack = isProtectedContentInstalled();
    changed.value = false;
    const [rules] = await Promise.all([
      loadReferenceRules(),
      sources.initialize(),
      store.initContent(true),
      store.loadWorldBookEntries(),
    ]);
    ensureCurrent();
    presetAvailable.value = !!rules.presetFromPack;
    const defaults = rules.presetFromPack ? await loadNewGamePreset() : undefined;
    ensureCurrent();
    defaultName = defaults?.name ?? rules.plan.version;
    presetName.value = defaultName;
    warnings.value = defaults?.warnings ?? [];
    if (store.creationPreset) {
      const staged = await loadNewGamePreset(store.creationPreset);
      ensureCurrent();
      presetName.value = staged.name;
      warnings.value = staged.warnings;
      if (staged.interactiveProgression === undefined || store.interactiveProgression === undefined)
        store.interactiveProgression = staged.interactiveProgression;
    } else if (
      defaults?.interactiveProgression === undefined ||
      store.interactiveProgression === undefined ||
      (resetMode && defaultProgression !== defaults.interactiveProgression)
    )
      store.interactiveProgression = defaults?.interactiveProgression;
    defaultProgression = defaults?.interactiveProgression;
    if (!store.generationMode || resetMode) store.generationMode = defaults?.mode ?? 'direct';
  }
  function stage(result?: Awaited<ReturnType<typeof stageCreationPreset>>) {
    store.creationPreset = result?.preset;
    presetName.value = result?.name ?? defaultName;
    if (result) store.interactiveProgression = result.interactiveProgression;
    else if (defaultProgression === undefined || store.interactiveProgression === undefined)
      store.interactiveProgression = defaultProgression;
  }
  async function save(saveId: string, data: TurnCreationData) {
    ensureCurrent();
    const endpoint = connection.value;
    if (!(await content.ensurePackLeaseActive())) throw new Error('请先在设置中解锁内容包。');
    const rules = await loadReferenceRules();
    const preset = store.creationPreset;
    const defaults = rules.presetFromPack && !preset ? await loadNewGamePreset() : undefined;
    ensureCurrent();
    if (
      !preset &&
      ((defaults && defaults.name !== presetName.value) ||
        (defaults?.interactiveProgression === undefined) !==
          (data.interactiveProgression === undefined))
    )
      throw new Error('默认预设已更改，请重新检查。');
    const floor = createStartingFloor(rules, data, endpoint.id);
    floor.runtime.createdAt = Date.now();
    const floors = new FloorStore();
    try {
      if (preset) {
        await startWithCreationPreset(saveId, preset, data.interactiveProgression, () => {
          ensureCurrent();
          return floors.start(saveId, floor);
        });
      } else await floors.start(saveId, floor);
    } finally {
      floors.close();
    }
  }
  return reactive({ options, connection, presetName, presetAvailable, issues, check, stage, save });
}
