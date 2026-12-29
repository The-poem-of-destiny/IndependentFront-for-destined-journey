import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { computed, effectScope, nextTick, ref, watch } from 'vue';
import { useWizardDraft, WIZARD_DRAFT_KEY, type WizardDraft } from '@ui/stores/wizard-draft';

const storage = {
  getItem: vi.fn<Storage['getItem']>(),
  setItem: vi.fn<Storage['setItem']>(),
  removeItem: vi.fn<Storage['removeItem']>(),
};
let scope: ReturnType<typeof effectScope>;

beforeEach(() => {
  scope = effectScope();
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', storage);
});
afterEach(() => {
  scope.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function start() {
  const name = ref('');
  const snapshot = computed<WizardDraft>(() => ({
    version: 1,
    draftId: '测试',
    savedAt: 0,
    currentStep: 1,
    generationMode: '',
    difficultyId: null,
    character: { name: name.value },
    equipments: [],
    items: [],
    skills: [],
    background: null,
    customBackgroundText: '',
    destinyCoreId: null,
    systemCoreEntryUid: null,
    workshopCoreProjectId: null,
    enabledWorkshopProjectIds: [],
    enabledCharacterEntryUids: [],
    enabledCharacterDefinitionIds: [],
    plot: {},
    outline: null,
  }));
  return scope.run(() => {
    const draft = useWizardDraft(
      snapshot,
      computed(() => Boolean(name.value)),
    );
    watch(snapshot, draft.scheduleDraftSave);
    return { name, ...draft };
  })!;
}

it('直接存盘覆盖未执行的定时器和侦听器，每份快照只写一次', async () => {
  const draft = start();
  draft.name.value = '甲';
  await nextTick();
  draft.name.value = '乙';
  draft.autoSaveDraft();
  await nextTick();
  vi.advanceTimersByTime(400);
  expect(storage.setItem).toHaveBeenCalledTimes(1);
  expect(storage.setItem).toHaveBeenCalledWith(WIZARD_DRAFT_KEY, expect.stringContaining('"乙"'));
});

it('浏览器拒绝存储时仍可创建和清空，恢复存储后仍可继续写入', async () => {
  const denied = () => {
    throw new Error('禁止本地存储');
  };
  storage.removeItem.mockImplementation(denied);
  storage.getItem.mockImplementation(denied);
  storage.setItem.mockImplementationOnce(denied);
  const draft = start();
  expect(draft.readDraft()).toBeUndefined();
  draft.name.value = '甲';
  draft.autoSaveDraft();
  draft.clearDraft();
  draft.name.value = '乙';
  await nextTick();
  vi.advanceTimersByTime(400);
  expect(storage.setItem).toHaveBeenLastCalledWith(
    WIZARD_DRAFT_KEY,
    expect.stringContaining('"乙"'),
  );
});
