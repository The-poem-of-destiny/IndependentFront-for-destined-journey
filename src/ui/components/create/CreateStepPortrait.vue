<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { usePortraitPrompts } from '../../composables/usePortraitPrompts';
import { usePortraitApi } from '../../composables/usePortraitApi';
import PortraitConnectionFields from '../settings/image/PortraitConnectionFields.vue';
import { useAssetImage } from '../../composables/useAssetImage';
import { isAnimatedAsset } from '../../lib/animated-asset';
import { useAssetStore } from '../../stores/asset-store';
import { useCreateStore } from '../../stores/create-store';
import { useSettingsStore } from '../../stores/settings-store';
import { getAgentSettings } from '../../stores/agent-settings';
import { useUIStore } from '../../stores/ui-store';
import { createTurnClient } from '../../lib/turn-client';
import { turnCardEnabled } from '../../lib/turn-route';
import { assistPortrait, decodePortrait, generateNaiPortrait } from '../../lib/portrait-generation';
import { generateOpenAIPortrait } from '../../lib/portrait-openai';
import AppButton from '../shared/AppButton.vue';

const store = useCreateStore();
const settings = useSettingsStore();
const assets = useAssetStore();
const ui = useUIStore();
const draft = computed(() => store.portrait);
const error = ref('');
const suggestion = ref('');
const profile = computed(() =>
  [
    store.gender === '自定义' ? store.customGender : store.gender,
    store.age + ' 岁',
    store.race === '自定义' ? store.customRace : store.race,
    store.identity === '自定义' ? store.customIdentity : store.identity,
  ]
    .filter(Boolean)
    .join(' · '),
);
const description = computed(() =>
  [profile.value, store.persona.trim()].filter(Boolean).join('\n'),
);
const selected = computed(() => draft.value.prompts[draft.value.slot]);
const library = usePortraitPrompts(() => draft.value);
const api = usePortraitApi(() => draft.value);
function layoutFor(slot: string) {
  if (api.useNai || draft.value.editing) return undefined;
  if (slot === 'first' || slot === 'second') return draft.value.openaiLayouts[slot];
}
const layout = computed(() => layoutFor(draft.value.slot));
const prompt = computed({
  get: () => {
    if (draft.value.editing) return draft.value.editPrompt;
    return layout.value ? draft.value.openaiDescription : selected.value.prompt;
  },
  set: (value: string) => {
    if (draft.value.editing) draft.value.editPrompt = value;
    else if (layout.value) draft.value.openaiDescription = value;
    else selected.value.prompt = value;
  },
});
const main = computed(() => {
  try {
    const id = turnCardEnabled
      ? ui.creationEndpointId
      : getAgentSettings(
          settings.settings,
          store.generationMode === 'direct_cached' ? 'direct_cached' : 'direct_main',
          settings.projectAgentDefaults.agents,
        ).model;
    return createTurnClient(settings.settings.apiPool, id);
  } catch {
    return undefined;
  }
});
const showConnection = ref(!api.configured);
const { url: adoptedUrl, row, isVideo } = useAssetImage(() => draft.value.key, '立绘');
const source = computed(
  () => (draft.value.editing && draft.value.reference) || draft.value.candidate,
);
const previewUrl = ref<string | null>(null);
const previewVideo = computed(() => !source.value && isVideo.value);
const preview = ref<HTMLElement>();
watch(
  [source, adoptedUrl],
  ([blob, adopted], _, cleanup) => {
    if (!blob) {
      previewUrl.value = adopted;
      return;
    }
    const url = URL.createObjectURL(blob);
    previewUrl.value = url;
    cleanup(() => URL.revokeObjectURL(url));
  },
  { immediate: true },
);
watch([() => draft.value.editing, () => api.provider, () => api.separateEditor], () => {
  showConnection.value = !api.configured;
});
watch([prompt, selected, () => api.provider, () => draft.value.editing, draft], () => {
  suggestion.value = '';
  error.value = '';
});

let active: AbortController | undefined;
function cancel() {
  active?.abort();
}
onBeforeUnmount(cancel);

async function run(label: string, action: (signal: AbortSignal) => Promise<void>) {
  const state = draft.value;
  if (state.busy) return;
  error.value = '';
  const request = new AbortController();
  active = request;
  state.busy = label;
  try {
    await action(request.signal);
  } catch (e) {
    if (!request.signal.aborted)
      error.value = e instanceof Error ? e.message : label + '失败，请重试。';
  } finally {
    state.busy = '';
    active = undefined;
  }
}

function assist() {
  const client = main.value;
  if (!client) return;
  void run('拟写提示词', async (signal) => {
    const result = await assistPortrait(
      client,
      draft.value.editing ? '' : description.value,
      prompt.value,
      draft.value.editing ? 'edit' : layout.value ? 'character' : api.provider,
      signal,
    );
    if (!signal.aborted) suggestion.value = result;
  });
}

function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  void run('读取参考图', async (signal) => {
    const image = await decodePortrait(file);
    if (!signal.aborted) draft.value.reference = image;
  });
}

function generate() {
  const state = draft.value;
  void run(state.editing ? '修图' : '生成立绘', async (signal) => {
    let image: Blob | undefined;
    if (state.editing) {
      image = source.value || (row.value && (await assets.assetBlob(row.value.id))) || undefined;
      if (!image) throw new Error('请先上传参考图或生成立绘。');
      if (await isAnimatedAsset(image)) throw new Error('修图需要静态图片，请先选择一张参考图。');
    }
    if (api.useNai && !api.nai) throw new Error('请重新选择 NovelAI 连接。');
    const result = api.useNai
      ? await generateNaiPortrait(
          settings.settings,
          api.nai!,
          prompt.value,
          selected.value.negative,
          signal,
        )
      : await generateOpenAIPortrait({
          ...api.connection,
          prompt: [layout.value?.prompt.trim(), prompt.value].filter(Boolean).join('\n'),
          transparent: !!layout.value,
          image,
          signal,
        });
    const decoded = await decodePortrait(result);
    if (signal.aborted) return;
    state.candidate = decoded;
    if (state.editing) state.reference = undefined;
    await nextTick();
    preview.value?.scrollIntoView?.({ block: 'nearest' });
  });
}

function adopt() {
  const state = draft.value;
  const image = state.candidate;
  if (!image) return;
  void run('保存立绘', async () => {
    const key = '主角-' + crypto.randomUUID();
    const file = new File([image], 'portrait.' + image.type.split('/')[1], { type: image.type });
    const result = await assets.importForCharacter(file, key, '立绘');
    if (result.outcome !== 'ok') throw new Error('立绘未保存，请检查素材库和可用空间后重新采用。');
    state.key = key;
    state.candidate = undefined;
    store.autoSaveDraft();
  });
}
</script>

<template>
  <section class="portrait-step">
    <h2 v-if="!turnCardEnabled">主角立绘</h2>
    <div class="studio">
      <div ref="preview" class="preview">
        <div class="frame">
          <video
            v-if="previewUrl && previewVideo"
            :src="previewUrl"
            muted
            playsinline
            autoplay
            loop
            aria-label="主角立绘预览"
          />
          <img v-else-if="previewUrl" :src="previewUrl" alt="主角立绘预览" />
          <template v-else>
            <svg viewBox="0 0 100 120" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="M50 3 93 30v60l-43 27L7 90V30Z" opacity=".35" />
              <circle cx="50" cy="43" r="17" />
              <path d="M19 87c2-15 12-23 20-25m22 0c8 2 18 10 20 25M27 91h46" />
            </svg>
            <em>可跳过此步</em>
          </template>
        </div>
        <template v-if="draft.editing && draft.reference">
          <span>参考图</span>
          <AppButton size="sm" :disabled="!!draft.busy" @click="draft.reference = undefined"
            >移除参考图</AppButton
          >
        </template>
        <template v-else-if="draft.candidate">
          <small>采用后保存到本机素材库</small>
          <AppButton variant="primary" :disabled="!!draft.busy" @click="adopt"
            >采用这张立绘</AppButton
          >
          <AppButton
            size="sm"
            variant="ghost"
            :disabled="!!draft.busy"
            @click="draft.candidate = undefined"
          >
            {{ draft.key ? '保留原图' : '放弃候选图' }}
          </AppButton>
        </template>
        <template v-else-if="draft.key">
          <span role="status">{{ adoptedUrl ? '已采用' : '未读取到立绘' }}</span>
          <AppButton
            size="sm"
            variant="ghost"
            :disabled="!!draft.busy"
            @click="draft.key = undefined"
            >取消采用</AppButton
          >
        </template>
      </div>
      <div class="controls">
        <fieldset :disabled="!!draft.busy || api.pending">
          <div class="tabs" role="group" aria-label="立绘方式">
            <button :aria-pressed="!draft.editing" @click="draft.editing = false">文字生成</button>
            <button :aria-pressed="draft.editing" @click="draft.editing = true">图生图修图</button>
          </div>
          <template v-if="!draft.editing">
            <div class="line">
              <strong>{{ profile }}</strong>
              <AppButton
                size="sm"
                variant="ghost"
                @click="prompt = [prompt, description].filter(Boolean).join('\n')"
                >填入角色资料</AppButton
              >
            </div>
            <div class="pair">
              <label
                >生图 API
                <select v-model="api.provider">
                  <option value="novelai">NovelAI</option>
                  <option value="openai">ChatGPT · OpenAI</option>
                </select>
              </label>
              <label
                >提示词
                <select v-model="draft.slot">
                  <option v-for="(item, id) in draft.prompts" :key="id" :value="id">
                    {{ layoutFor(id)?.label ?? item.label
                    }}{{ id === library.defaultId ? ' · 默认' : '' }}
                  </option>
                </select>
              </label>
            </div>
          </template>
          <template v-else>
            <label
              >上传参考图
              <input type="file" accept="image/png,image/jpeg,image/webp" @change="upload" />
            </label>
            <small>{{
              previewVideo
                ? '视频立绘需要另选静态参考图。'
                : previewUrl
                  ? '将把预览图发送给修图 API。'
                  : '可用生成的立绘或本地 PNG、JPEG、WebP。'
            }}</small>
            <label class="check"
              ><input v-model="api.separateEditor" type="checkbox" />单独配置修图 API</label
            >
          </template>
          <details
            :open="showConnection"
            @toggle="showConnection = ($event.target as HTMLDetailsElement).open"
          >
            <summary>
              {{
                api.useNai ? 'NovelAI' : draft.editing ? '修图 API · OpenAI 兼容' : 'OpenAI Images'
              }}
              · {{ api.saved ? '已保存' : api.configured ? '仅本次使用' : '配置连接' }}
              <template v-if="api.host"> · {{ api.host }}</template>
            </summary>
            <PortraitConnectionFields :api="api" />
          </details>
          <label
            >{{ draft.editing ? '修改要求' : '立绘描述' }}
            <textarea
              v-model="prompt"
              rows="4"
              :placeholder="
                draft.editing ? '写下希望修改的部分' : '填写提示词，或让主 API 根据角色资料拟写'
              "
            />
          </label>
          <details v-if="layout" class="layout-prompt">
            <summary>构图提示词</summary>
            <textarea v-model="layout.prompt" aria-label="构图提示词" rows="7" />
          </details>
          <label v-if="api.useNai">负面提示词（可选）<input v-model="selected.negative" /></label>
          <template v-if="!draft.editing && (draft.slot === 'custom' || library.saved)">
            <div class="prompt-name">
              <label for="portrait-prompt-name">名称</label>
              <input
                id="portrait-prompt-name"
                v-model="selected.name"
                type="text"
                placeholder="提示词名称"
                aria-label="提示词名称"
              />
              <AppButton
                size="sm"
                :disabled="!library.dirty || !(prompt.trim() || selected.negative.trim())"
                @click="library.save()"
                >{{
                  library.saved ? (library.dirty ? '保存修改' : '已保存') : '保存提示词'
                }}</AppButton
              >
            </div>
            <div v-if="library.saved" class="line">
              <AppButton size="sm" variant="ghost" @click="library.toggleDefault">
                {{ library.isDefault ? '取消默认' : '设为默认' }}
              </AppButton>
              <AppButton
                size="sm"
                variant="ghost"
                :disabled="!(prompt.trim() || selected.negative.trim())"
                @click="library.save(true)"
                >另存为</AppButton
              >
              <AppButton size="sm" variant="ghost" @click="library.remove">删除提示词</AppButton>
            </div>
            <small v-if="library.error" role="alert">{{ library.error }}</small>
          </template>
          <div class="line">
            <AppButton
              v-if="main"
              size="sm"
              :disabled="draft.editing && !prompt.trim()"
              @click="assist"
              >主 API 辅助</AppButton
            >
            <AppButton v-else size="sm" @click="ui.openSettings('api')">配置主 API</AppButton>
            <small v-if="main"
              >{{ main.model }} ·
              {{ draft.editing ? '仅发送修改要求' : '发送角色资料、人设和描述' }}</small
            >
          </div>
          <div v-if="suggestion" class="suggestion">
            <p>{{ suggestion }}</p>
            <AppButton
              size="sm"
              @click="
                prompt = suggestion;
                suggestion = '';
              "
              >使用建议</AppButton
            >
          </div>
          <div v-if="!draft.busy" class="line">
            <small>调用 API 可能产生费用</small>
            <AppButton
              variant="primary"
              :disabled="
                !api.configured ||
                !prompt.trim() ||
                (draft.editing && (!previewUrl || previewVideo))
              "
              @click="generate"
            >
              {{ draft.editing ? '开始修图' : '生成立绘' }}
            </AppButton>
          </div>
        </fieldset>
        <div v-if="draft.busy" class="line" role="status">
          正在{{ draft.busy }}…
          <AppButton v-if="draft.busy !== '保存立绘'" size="sm" @click="cancel">取消</AppButton>
        </div>
        <p v-if="error" role="alert">{{ error }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.portrait-step {
  container-type: inline-size;
  max-width: 62rem;
  margin: auto;
}
.studio {
  display: grid;
  grid-template-columns: minmax(10rem, 34%) minmax(0, 1fr);
  align-items: start;
  gap: var(--theme-spacing-xl);
}
.preview,
label,
.controls,
fieldset {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: var(--theme-spacing-sm);
}
.preview {
  position: sticky;
  top: 0;
  align-items: center;
  color: var(--theme-primary);
}
.frame {
  display: grid;
  justify-items: center;
  align-content: center;
  width: 100%;
  aspect-ratio: 2/3;
  max-height: 60vh;
  overflow: hidden;
  border-radius: var(--theme-radius-md);
  border: 1px solid var(--theme-card-border);
  background: var(--theme-card-bg);
  box-shadow: var(--paper-stack);
}
.frame :is(img, video) {
  width: 100%;
  height: 100%;
  min-height: 0;
  object-fit: contain;
}
.frame:has(img, video) {
  grid-template-rows: minmax(0, 1fr);
}
.frame svg {
  width: 50%;
  opacity: 0.65;
}
.frame em {
  font: italic 1rem var(--theme-font-title);
  margin-top: var(--theme-spacing-md);
}
fieldset {
  margin: 0;
  padding: 0;
  border: none;
  gap: var(--theme-spacing-md);
}
label,
small {
  font-size: 0.85rem;
  color: var(--theme-text-secondary);
}
.line,
.check,
.tabs {
  display: flex;
  flex-direction: row;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--theme-spacing-sm);
}
.line {
  justify-content: space-between;
}
.line small {
  overflow-wrap: anywhere;
}
.tabs {
  border-bottom: 1px solid var(--theme-card-border);
}
.tabs button,
summary {
  overflow-wrap: anywhere;
  cursor: pointer;
  min-height: 36px;
  padding: var(--theme-spacing-sm);
  color: var(--theme-text-secondary);
  font: inherit;
  border: none;
  background: none;
}
.tabs button:hover,
summary:hover,
summary {
  color: var(--theme-primary);
}
.tabs button[aria-pressed='true'] {
  color: var(--theme-primary);
  box-shadow: inset 0 -2px currentColor;
}
.layout-prompt textarea {
  margin-bottom: var(--theme-spacing-sm);
}
.prompt-name {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--theme-spacing-sm);
}
.pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--theme-spacing-md);
}
input:not([type='checkbox']),
select,
textarea {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 36px;
  padding: var(--theme-spacing-sm);
  background: var(--theme-content-bg);
  color: var(--theme-text-primary);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-sm);
  font: inherit;
  font-size: 0.95rem;
}
textarea {
  resize: vertical;
  line-height: 1.55;
}
details,
.suggestion {
  background: var(--theme-card-bg);
  border: 1px solid var(--theme-card-border);
  border-radius: var(--theme-radius-md);
  box-shadow: var(--paper-stack);
  padding: 0 var(--theme-spacing-md);
}
.suggestion {
  padding-block: var(--theme-spacing-sm);
}

.suggestion p {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 0 0 var(--theme-spacing-sm);
}
[role='alert'] {
  color: var(--theme-error);
}
@container (max-width: 36rem) {
  .studio {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--theme-spacing-md);
  }
  .preview {
    position: static;
  }
  .frame {
    width: auto;
    height: min(27vh, 15rem);
    max-width: 100%;
  }
}
@container (max-width: 23rem) {
  .pair {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
