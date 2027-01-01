import {
  computed,
  inject,
  onScopeDispose,
  provide,
  shallowReactive,
  watch,
  type InjectionKey,
} from 'vue';
import { storeToRefs } from 'pinia';
import { floorWorkshopSelection } from '@engine/turn/creation';
import { row } from '@engine/turn/actions/shared';
import { useSettingsStore } from '../stores/settings-store';
import { useWorldBookStore } from '../stores/worldbook-store';
import { useWorkshopStore } from '../stores/workshop-store';
import { useWorkshopCardAccessStore } from '../stores/workshop-card-access-store';
import { useNsfwText } from '../composables/useNsfwText';
import { buildWorkshopEnableOptions, floorWorkshopProjectIds } from './workshop-enable';
import { createWorkshopImageCache } from './workshop-card-images';
import { commitWorkshopVariables, workshopVariables } from './workshop-card-variables';
import { workshopVisibleState } from './workshop-card-projection';
import { composeWorkshopCards, type WorkshopLayer } from './workshop-composition';
import type { WorkshopFramePolicy } from './workshop-card-bridge';
import type { WorkshopResource } from './workshop-resources';
import { creationPagePattern, type WorkshopPage } from './workshop-pages';
import { workshopPageRecords, type WorkshopPageRecord } from './workshop-page-records';
import { activeConfirm } from './confirm-dialog';
import { registerWorkshopPrompt } from './workshop-prompts';
import type { FloorUI } from './floor-ui';

/** 只投影玩家可见的主角和点数。绝不把整个楼层、提示词或待发送输入交给规则。 */
export function workshopStat(
  stat: FloorUI['stat'],
  filter: (text: string) => string,
  createdName?: string,
) {
  // 有些存档只在建档记录里保存称呼。只补给只读投影，不能混入可提交的变量副本。
  const hero = row(stat.主角);
  const useCreated = createdName?.trim() && !(typeof hero.姓名 === 'string' && hero.姓名.trim());
  const snapshot = {
    主角: workshopVisibleState(useCreated ? { ...hero, 姓名: createdName } : stat.主角, filter),
    命运点数: workshopVisibleState(stat.命运点数, filter),
  };
  const json = JSON.stringify(snapshot, (_, value) =>
    typeof value === 'string' ? filter(value) : value,
  );
  return json.length <= 256 * 1024 ? json : '{}';
}

export interface WorkshopCard {
  projectId: string;
  hashes: string[];
  handlers?: string[];
  libraries?: string[];
  variables?: () => string;
  commit?: (
    messageId: string,
    before: string,
    after: string,
    current: () => boolean,
    draft?: string,
  ) => Promise<void>;
  requestWrite?: () => void;
  messageIndex?: (messageId: string) => number;
  resources?: WorkshopResource[];
  page?: WorkshopPage;
  records?: (messageId: string) => WorkshopPageRecord[];
  replacement?: string;
  extensionMatch?: WorkshopFramePolicy['match'];
  prompt?: (owner: symbol, messageId: string, key: string, text: string, depth: number) => void;
  stat?: () => string;
  images?: (
    send: (url: string, blob?: Blob) => void,
  ) => void | { decode: (url: string) => void; stop: () => void };
  imageUrls?: readonly string[];
  configure?: () => void;
  draft?: (text: string) => boolean;
}

const key: InjectionKey<ReturnType<typeof createWorkshopCards>> = Symbol('workshop-cards');

function promptPermission(signal: AbortSignal, rule: { enabled: boolean }) {
  return () => !signal.aborted && rule.enabled;
}

/** 全局授权只描述可信的作品版本。状态副本、图片请求和行动回填入口只属于当前游戏页。 */
export function createWorkshopCards(floor: FloorUI, hasGift: () => boolean) {
  const access = useWorkshopCardAccessStore();
  const { editing, projects: installed } = storeToRefs(access);
  const settings = useSettingsStore().settings;
  const books = useWorldBookStore();
  const workshop = useWorkshopStore();
  const choices = computed(() => buildWorkshopEnableOptions(workshop.projects, books.books));
  const filter = useNsfwText();
  const stat = computed(() => workshopStat(floor.stat, filter, floor.creation?.name));
  const projects = computed(() => {
    if (!floor.saveId || !settings.beautifierEnabled) return [];
    const ids = floorWorkshopProjectIds(choices.value, {
      workshopEntries: floorWorkshopSelection(floor.creation, floor.notes),
    });
    return access.projects.filter((p) => ids.includes(p.projectId));
  });

  type Project = (typeof projects.value)[number];
  type Access = NonNullable<ReturnType<typeof access.grants.get>>;
  const runtime = shallowReactive(
    new Map<
      string,
      {
        project: Project;
        grant?: Access;
        controller: AbortController;
        permission: AbortController;
        cards: WorkshopCard[];
      }
    >(),
  );
  let cache = createWorkshopImageCache();

  function reset() {
    for (const entry of runtime.values()) {
      entry.controller.abort();
      entry.permission.abort();
    }
    runtime.clear();
    cache.dispose();
  }

  function activate(project: Project, grant?: Access, permission = new AbortController()) {
    const { projectId } = project;
    const controller = new AbortController();
    const { signal } = controller;
    const variables = computed(() => workshopVariables(floor, projectId, filter));
    const configure = () => {
      if (!signal.aborted && !floor.blocked && editing.value === undefined)
        editing.value = projectId;
    };
    const appendDraft = (text: string) => {
      if (signal.aborted || !floor.active || floor.blocked || hasGift() || activeConfirm.value)
        return false;
      if (!text.trim() || text.length > 4096) return false;
      floor.fill(text);
      return true;
    };
    const cards = project.rules.map((rule, i): WorkshopCard => {
      const hashes = grant?.hashes[i] ?? [];
      const handlers = grant?.handlers?.[i] ?? [];
      const interactive = !!(hashes.length || handlers.length);
      const opening = rule.page?.kind === 'entry' && rule.page.pattern === creationPagePattern;
      const writable =
        interactive && !opening && grant?.permissions.write && grant?.permissions.read;
      // 原请求重抽复核作品授权。仅切换分支会销毁当前帧，但不撤销同档原请求的授权。
      const promptAuthorized = promptPermission(permission.signal, rule);
      const images =
        settings.remoteAssetsEnabled !== false && grant?.permissions.images && rule.urls.length;
      // 按固定清单并发下载、逐张交付。授权对象不保留图片数据。
      const load: NonNullable<WorkshopCard['images']> = (send) => {
        if (signal.aborted) return;
        const page = !!(
          interactive &&
          grant?.permissions.resources &&
          grant.resources[i]?.some((file) => file.kind === 'html')
        );
        const session = page ? new AbortController() : undefined;
        const active = session?.signal ?? signal;
        const stop = () => {
          signal.removeEventListener('abort', stop);
          session?.abort();
        };
        if (session) signal.addEventListener('abort', stop, { once: true });
        for (const url of rule.urls) {
          void cache.load(url, active, page ? 'on-demand' : false).then((blob) => {
            if (!active.aborted) send(url, blob);
          });
        }
        if (session)
          return {
            stop,
            decode(url) {
              if (!active.aborted && rule.urls.includes(url)) cache.decodePage(url);
            },
          };
      };
      return {
        projectId,
        hashes,
        handlers,
        libraries: interactive ? grant?.libraries?.[i] : undefined,
        requestWrite: interactive && !writable && !opening ? configure : undefined,
        messageIndex: (id) => floor.view?.history.findIndex((entry) => entry.id === id) ?? -1,
        resources: interactive ? grant?.resources?.[i] : undefined,
        page: rule.page,
        records:
          interactive && rule.page && grant?.permissions.records
            ? (id) => {
                if (
                  signal.aborted ||
                  !rule.enabled ||
                  access.grants.get(projectId) !== grant ||
                  rule.page?.kind !== 'extension'
                )
                  return [];
                return workshopPageRecords(floor, project.recordRules, id, filter);
              }
            : undefined,
        prompt:
          interactive && grant?.permissions.prompts
            ? (owner, messageId, key, text, depth) => {
                if (!promptAuthorized() || access.grants.get(projectId) !== grant || !floor.saveId)
                  return;
                let index = (floor.view?.history.length ?? 0) - 1;
                while (index >= 0 && floor.view?.history[index]?.kind === 'local') index--;
                if (index < 0 || floor.view?.history[index]?.id !== messageId) return;
                registerWorkshopPrompt({
                  owner,
                  projectId,
                  saveId: floor.saveId,
                  messageId,
                  key,
                  text: filter(text),
                  depth,
                  branch: signal,
                  authorized: promptAuthorized,
                });
              }
            : undefined,
        configure: !interactive && (rule.scripts.length || !images) ? configure : undefined,
        images: images ? load : undefined,
        imageUrls: images ? rule.urls : undefined,
        stat:
          interactive && grant?.permissions.read
            ? () => (signal.aborted ? '{}' : stat.value)
            : undefined,
        variables:
          interactive && grant?.permissions.read
            ? () => (signal.aborted ? '' : variables.value)
            : undefined,
        commit: writable
          ? async (messageId, before, after, current, draft) => {
              if (signal.aborted || floor.blocked || hasGift() || activeConfirm.value)
                throw new Error('现在无法保存，请稍后重试');
              const saveId = floor.saveId;
              await commitWorkshopVariables({
                floor,
                projectId,
                projectName: project.name,
                messageId,
                before,
                after,
                filter,
                inventory: grant.permissions.inventory,
                section: rule.page?.kind === 'extension' && grant.permissions.section,
                authorized: () =>
                  !signal.aborted &&
                  current() &&
                  rule.enabled &&
                  access.grants.get(projectId) === grant,
              });
              // 保存产生本地楼，旧卡可能因深度变化被卸载。交付已确认的草稿仍要核对原存档及授权。
              if (
                draft?.trim() &&
                floor.saveId === saveId &&
                rule.enabled &&
                access.grants.get(projectId) === grant
              )
                appendDraft(draft);
            }
          : undefined,
        draft: interactive ? appendDraft : undefined,
      };
    });
    runtime.set(projectId, { project, grant, controller, permission, cards });
  }

  const owner = Symbol('workshop-resources');
  watch(
    () =>
      projects.value
        .filter((p) => p.rules.some((r) => r.enabled && r.dependencies.length))
        .map((p) => p.projectId),
    (ids) => access.useResources(owner, ids),
    { immediate: true, flush: 'sync' },
  );
  onScopeDispose(() => access.useResources(owner, []));

  // 向前追加楼层、普通笔记或别的作品改授权时保留已有帧。
  watch(
    [
      projects,
      access.grants,
      () => floor.saveId,
      () => settings.remoteAssetsEnabled,
      () => floor.floorId,
    ],
    ([list, , saveId, remote, head], before) => {
      if (before.length && (saveId !== before[2] || remote !== before[3])) {
        reset();
        cache = createWorkshopImageCache();
      }
      // 本地操作不占消息深度，回退或切到兄弟分支后可能仍渲染同一条正文。
      const previous = before[4];
      const checkout =
        previous && previous !== head && !floor.view?.history.some((row) => row.id === previous);
      for (const [id, entry] of runtime) {
        if (list.includes(entry.project) && access.grants.get(id) === entry.grant) {
          if (checkout) {
            entry.controller.abort();
            activate(entry.project, entry.grant, entry.permission);
          }
          continue;
        }
        entry.controller.abort();
        entry.permission.abort();
        runtime.delete(id);
      }
      for (const project of list) {
        if (!runtime.has(project.projectId))
          activate(project, access.grants.get(project.projectId));
      }
    },
    { immediate: true, flush: 'sync' },
  );
  onScopeDispose(reset);

  const cards = computed(() => {
    const layers: WorkshopLayer[] = [];
    for (const entry of runtime.values()) {
      entry.project.rules.forEach((r, i) => {
        if (r.enabled)
          layers.push({
            rule: r,
            card: entry.cards[i],
            independent: r.page?.kind === 'extension' && entry.grant?.permissions.section,
            linked:
              !!entry.grant?.permissions.resources &&
              (!!entry.cards[i].resources?.length || r.page?.kind === 'extension'),
          });
      });
    }
    return composeWorkshopCards(layers);
  });
  const interactive = computed(
    () =>
      new Set(
        [...cards.value].filter(([, c]) => c.hashes.length || c.handlers?.length).map(([id]) => id),
      ),
  );
  // 静态正文只向玩家自己显示称呼。已执行脚本的卡片必须有主角读取权。
  function workshopUser(ruleId: string) {
    if (interactive.value.has(ruleId) && !cards.value.get(ruleId)?.stat) return '玩家';
    const hero = row(floor.stat.主角);
    if (hero._隐藏) return '玩家';
    const name = hero.姓名;
    return filter(typeof name === 'string' && name.trim() ? name : floor.creation?.name) || '玩家';
  }
  return { installed, projects, editing, cards, interactive, workshopUser };
}

export function provideWorkshopCards(floor: FloorUI, hasGift: () => boolean) {
  const cards = createWorkshopCards(floor, hasGift);
  provide(key, cards);
  return cards;
}

export function useWorkshopCards() {
  return inject(key, undefined);
}
