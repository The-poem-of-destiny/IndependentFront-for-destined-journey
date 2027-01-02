import { computed, reactive, ref, watch } from 'vue';
import { confirmDialog } from '../lib/confirm-dialog';
import { portraitLibrary, type newPortraitDraft } from '../lib/portrait-draft';
import { useSettingsStore } from '../stores/settings-store';

type Library = ReturnType<typeof portraitLibrary>;

export function usePortraitPrompts(draft: () => ReturnType<typeof newPortraitDraft>) {
  const settings = useSettingsStore();
  const library = computed(() => portraitLibrary(settings.settings));
  const slot = computed(() => draft().slot);
  const current = computed(() => draft().prompts[slot.value]);
  const saved = computed(() => library.value.items.find((item) => item.id === slot.value));
  const isDefault = computed(() => library.value.defaultId === slot.value);
  const dirty = computed(() => {
    const item = saved.value;
    const edit = current.value;
    return (
      !item ||
      item.name !== edit.name.trim() ||
      item.prompt !== edit.prompt ||
      item.negative !== edit.negative
    );
  });
  const error = ref('');
  watch([slot, () => current.value.name, () => draft().editing], () => {
    error.value = '';
  });

  function persist(next: Library) {
    const state = settings.settings;
    const previous = state.portraitPromptLibrary;
    const legacy = state.portraitCustomPrompt;
    state.portraitPromptLibrary = next;
    delete state.portraitCustomPrompt;
    if (!settings.saveNow()) {
      state.portraitPromptLibrary = previous;
      state.portraitCustomPrompt = legacy;
      error.value = '无法更新本机提示词，请检查浏览器存储后重试。';
      return false;
    }
    error.value = '';
    return true;
  }

  function save(asNew = false) {
    const edit = current.value;
    const name = edit.name.trim();
    if (!name) {
      error.value = '请填写提示词名称。';
      return;
    }
    const original = saved.value;
    const target = asNew ? undefined : original;
    const { items, defaultId } = library.value;
    if (
      items.some((item) => item.id !== target?.id && item.name === name) ||
      ['first', 'second', 'custom'].some((id) => draft().prompts[id].label === name)
    ) {
      error.value = '名称已存在，请换一个名称。';
      return;
    }
    const id = target?.id ?? crypto.randomUUID();
    const item = { id, name, prompt: edit.prompt, negative: edit.negative };
    const next = target ? items.map((row) => (row.id === id ? item : row)) : [...items, item];
    if (!persist({ items: next, defaultId: items.length ? defaultId : id })) return;
    const state = draft();
    // 另存后原条目仍显示原内容，空白槽可继续新建。
    if (!original) state.prompts.custom = { label: '自定义', name: '', prompt: '', negative: '' };
    else if (asNew)
      state.prompts[original.id] = {
        label: original.name,
        name: original.name,
        prompt: original.prompt,
        negative: original.negative,
      };
    state.prompts[id] = { ...edit, label: name, name };
    state.slot = id;
  }

  function toggleDefault() {
    if (!saved.value) return;
    persist({
      items: library.value.items,
      defaultId: isDefault.value ? undefined : saved.value.id,
    });
  }

  async function remove() {
    const item = saved.value;
    if (
      !item ||
      !(await confirmDialog({
        title: '删除立绘提示词',
        message: '确定删除「' + item.name + '」？关联的角色模板将不再使用这套提示词。',
        confirmLabel: '删除',
        cancelLabel: '取消',
        danger: true,
      }))
    )
      return;
    if (saved.value?.id !== item.id) return;
    const { items, defaultId } = library.value;
    const nextDefault = isDefault.value ? undefined : defaultId;
    if (!persist({ items: items.filter((row) => row.id !== item.id), defaultId: nextDefault }))
      return;
    draft().slot = nextDefault ?? 'custom';
    delete draft().prompts[item.id];
  }

  return reactive({
    saved,
    dirty,
    isDefault,
    error,
    save,
    toggleDefault,
    remove,
    defaultId: computed(() => library.value.defaultId),
  });
}
