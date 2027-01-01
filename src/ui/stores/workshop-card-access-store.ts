import { computed, onScopeDispose, ref, shallowReactive, watch } from 'vue';
import { defineStore } from 'pinia';
import { workshopBookId, workshopRuleId } from '@engine/workshop/workshop-types';
import { loadWorkshopLibraries } from '../lib/workshop-libraries';
import { workshopTemplate } from '../lib/workshop-template';
import { workshopPage } from '../lib/workshop-pages';
import { workshopImageUrls } from '../lib/workshop-card-images';
import {
  WORKSHOP_CARD_ACCESS_PREFIX as prefix,
  onWorkshopCardRevocation,
} from '../lib/workshop-card-permissions';
import { workshopDependencyUrls } from '../lib/workshop-dependencies';
import {
  loadWorkshopResources,
  resourceForRule,
  workshopScriptHash,
  WorkshopResourceError,
  type WorkshopResource,
} from '../lib/workshop-resources';
import { useSettingsStore } from './settings-store';
import { useWorkshopStore } from './workshop-store';
import { useBeautifierStore } from './beautifier-store';

export interface WorkshopCardPermissions {
  scripts: boolean;
  read: boolean;
  images: boolean;
  write?: boolean;
  inventory?: boolean;
  section?: boolean;
  prompts?: boolean;
  resources?: boolean;
  records?: boolean;
}

/** 审批清单只取已安装模板和本地适配过的固定代码。 */
export function workshopScripts(template: string) {
  return workshopTemplate(template).scripts;
}

export { workshopScriptHash };

interface CardAccess {
  permissions: WorkshopCardPermissions;
  hashes: string[][];
  handlers: string[][];
  libraries: string[][];
  resources: WorkshopResource[][];
  fingerprints?: string[];
}

export const useWorkshopCardAccessStore = defineStore('workshop-card-access', () => {
  const workshop = useWorkshopStore();
  const beauty = useBeautifierStore();
  const grants = shallowReactive(new Map<string, CardAccess>());
  const editing = ref<string>();
  const settings = useSettingsStore();
  const pending = shallowReactive(new Map<string, AbortController>());
  const issues = shallowReactive(new Map<string, string>());
  function cancelPending() {
    for (const ticket of pending.values()) ticket.abort();
    pending.clear();
  }

  const enabled = computed(() => new Map(beauty.userRules.map((r) => [r.id, r.enabled])));
  const active = new Map<symbol, ReadonlySet<string>>();
  const inUse = (id: string) => [...active.values()].some((ids) => ids.has(id));

  function scanProjects() {
    // 全局权限与世界书水合、存档勾选独立。重读条目不能打断正在进行的授权。
    return workshop.projects.flatMap((project) => {
      const id = project.id;
      if (!id || project.installState === 'broken') return [];
      const rulePrefix = workshopRuleId(id, '');
      const bound = beauty.userRules.filter(
        (rule) =>
          !rule.isBuiltin &&
          rule.workshopTarget !== 'prompt' &&
          rule.id.startsWith(rulePrefix) &&
          rule.autoEnable?.worldBookIds?.includes(workshopBookId(id)) &&
          (rule.scope === 'maintext' || rule.scope === 'global'),
      );
      const rules = bound.flatMap((rule) => {
        const urls = workshopImageUrls(rule.replacement);
        const dependencies = workshopDependencyUrls(rule.replacement);
        const page = workshopPage(rule, dependencies);
        const { scripts, handlers, libraries } = workshopTemplate(
          page?.kind === 'extension' ? page.template : rule.replacement,
        );
        if (
          !scripts.length &&
          !handlers.length &&
          !urls.length &&
          !dependencies.length &&
          !/<!--[\w:-]+-->/.test(rule.replacement)
        )
          return [];
        const { pattern, flags, replacement, scope } = rule;
        // 单条规则的显示开关只决定本次是否渲染。关闭它不应隐藏全局撤权入口。
        return [
          {
            id: rule.id,
            pattern,
            flags,
            replacement,
            scope,
            page,
            scripts,
            handlers,
            libraries,
            dependencies,
            target: rule.workshopTarget,
            order: rule.order,
            minDepth: rule.minDepth,
            maxDepth: rule.maxDepth,
            urls,
            get enabled() {
              return enabled.value.get(rule.id) === true;
            },
          },
        ];
      });
      if (!rules.length) return [];
      // 安装时按导入顺序追加，刷新后数据库按主键返回。清单、摘要和每条规则的授权必须共用稳定顺序。
      rules.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const urls = new Set(rules.flatMap((r) => r.urls));
      const dependencies = [...new Set(rules.flatMap((r) => r.dependencies))];
      const scripts = rules.some(
        (r) => r.scripts.length || r.handlers.length || r.dependencies.length,
      );
      if (!scripts && !urls.size) return [];
      // 历史的读取范围由同作品显示规则决定。修改纯静态规则同样必须重新核对授权。
      const pages = new Set(rules.filter((r) => r.page).map((r) => r.id));
      const extendsPages = rules.some((r) => r.page?.kind === 'extension');
      const recordRules = extendsPages
        ? bound
            .filter((r) => !pages.has(r.id) && r.workshopTarget !== 'user')
            .map((r) => ({
              ...r,
              get enabled() {
                return enabled.value.get(r.id) === true;
              },
            }))
            .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        : [];
      const recordKey = recordRules.length
        ? JSON.stringify(
            recordRules.map((r) => [
              r.id,
              r.pattern,
              r.flags,
              r.scope,
              r.workshopTarget,
              r.workshopStage,
              r.minDepth,
              r.maxDepth,
              r.order,
              r.replacement,
            ]),
          )
        : '';
      return [
        {
          projectId: id,
          name: project.name || id,
          version: project.installedVersion || project.version || '',
          installedAt: project.installedAt,
          rules,
          pages: !!pages.size,
          extendsPages,
          recordRules,
          recordKey,
          scripts,
          dependencies,
          origins: [...new Set(dependencies.map((url) => new URL(url).hostname))],
          prompts: rules.some((r) => /\bsetExtensionPrompt\b/.test(r.replacement)),
          hosts: [...new Set([...urls].map((url) => new URL(url).hostname))],
          imageCount: urls.size,
        },
      ];
    });
  }
  type Project = ReturnType<typeof scanProjects>[number];
  // 编辑器有时以整行替换规则。比较授权数据而非行对象，不能因修改其他项目或开关重载脚本。
  function sameProject(a: Project, b: Project) {
    return (
      a.projectId === b.projectId &&
      a.version === b.version &&
      a.installedAt === b.installedAt &&
      a.name === b.name &&
      a.recordKey === b.recordKey &&
      a.rules.length === b.rules.length &&
      a.rules.every((r, i) => {
        const other = b.rules[i];
        return (
          r.id === other.id &&
          r.pattern === other.pattern &&
          r.flags === other.flags &&
          r.scope === other.scope &&
          r.target === other.target &&
          r.minDepth === other.minDepth &&
          r.maxDepth === other.maxDepth &&
          r.order === other.order &&
          r.replacement === other.replacement
        );
      })
    );
  }
  const projects = computed<Project[]>((previous) => {
    const list = scanProjects();
    if (!previous) return list;
    const byId = new Map(previous.map((project) => [project.projectId, project]));
    const stable = list.map((p) => {
      const old = byId.get(p.projectId);
      return old && sameProject(old, p) ? old : p;
    });
    return previous.length === stable.length && stable.every((p, i) => p === previous[i])
      ? previous
      : stable;
  });

  // 只信任当前安装内容。旧项目即使沿用版本号，替换模板或重新安装也要重新确认。
  async function update(project: Project, requested?: WorkshopCardPermissions) {
    if (!projects.value.includes(project)) return false;
    const id = project.projectId;
    const key = prefix + id;
    pending.get(id)?.abort();
    const ticket = new AbortController();
    pending.set(id, ticket);
    try {
      const stored = requested ? undefined : JSON.parse(localStorage.getItem(key) || 'null');
      const choice: WorkshopCardPermissions | undefined = requested ?? stored?.permissions;
      const scripts = project.scripts && choice?.scripts === true;
      const read = scripts && choice?.read === true;
      const images = project.imageCount > 0 && choice?.images === true;
      if (!scripts && !images) {
        issues.delete(id);
        grants.delete(id);
        if (requested) localStorage.removeItem(key);
        return true;
      }
      const remote = scripts && choice?.resources === true && project.dependencies.length > 0;
      const permissions: WorkshopCardPermissions = {
        scripts,
        read,
        images,
        ...(scripts && project.pages && choice?.records === true ? { records: true } : {}),
        ...(read && choice?.write === true && project.extendsPages && choice.section === true
          ? { section: true }
          : {}),
        ...(scripts && project.extendsPages && choice?.resources === true && !remote
          ? { resources: true }
          : {}),
        ...(read && choice?.write === true
          ? { write: true, ...(choice.inventory === true ? { inventory: true } : {}) }
          : {}),
        ...(scripts && project.prompts && choice?.prompts === true ? { prompts: true } : {}),
      };
      const fingerprint = await workshopScriptHash(
        JSON.stringify([
          'workshop-bridge-v2',
          id,
          project.version,
          project.installedAt,
          ...(project.recordKey ? [project.recordKey] : []),
          project.rules.map((r) => [
            r.id,
            r.pattern,
            r.flags,
            r.scope,
            r.target,
            r.minDepth,
            r.maxDepth,
            r.order,
            r.replacement,
          ]),
        ]),
      );
      if (!requested && fingerprint !== stored?.fingerprint) return false;
      // 同一模板在升级后可能识别出更多图片。旧版只识别四种后缀，不能沿用旧许可访问新增地址。
      const imageUrls = images ? project.rules.map((rule) => rule.urls) : [];
      const imageFingerprint = images
        ? await workshopScriptHash(JSON.stringify(imageUrls))
        : undefined;
      const changedImages =
        !requested &&
        images &&
        (stored?.imageFingerprint === undefined
          ? imageUrls.some((list) => list.some((url) => !/\.(?:png|jpe?g|webp|gif)$/i.test(url)))
          : stored.imageFingerprint !== imageFingerprint);
      if (changedImages) permissions.images = false;
      if (ticket.signal.aborted) return false;
      let loaded: Awaited<ReturnType<typeof loadWorkshopResources>> | undefined;
      let issue = changedImages ? '图片清单有变更，请核对来源后重新允许图片加载。' : '';
      // 总开关只暂停加载。离线修改其他权限时保留该作品已核验的清单，也允许主动撤回。
      const previous = grants.get(id);
      const remembered: string[] = requested
        ? (previous?.fingerprints ?? [])
        : Array.isArray(stored?.dependencies)
          ? stored.dependencies
          : [];
      if (remote && (!requested || (previous?.permissions.resources && remembered.length)))
        permissions.resources = true;
      if (remote && settings.settings.remoteAssetsEnabled && (requested || inUse(id))) {
        try {
          // 勾选外部资源时才首次固定。修改其他权限不会顺带接受地址相同、内容已换的文件。
          const expected = requested ? previous?.fingerprints : remembered;
          loaded = await loadWorkshopResources(project.dependencies, ticket.signal, expected);
          permissions.resources = true;
        } catch (error) {
          if (ticket.signal.aborted) return false;
          if (requested) throw error;
          delete permissions.resources;
          issue =
            error instanceof WorkshopResourceError ? error.message : '工坊依赖不可用，请重新授权。';
        }
      }
      const dependencies = project.rules.map((rule) =>
        rule.dependencies.flatMap((url) => {
          const file = loaded?.files.get(url);
          return file ? [resourceForRule(file, rule.replacement)] : [];
        }),
      );
      const hashes = scripts
        ? await Promise.all(
            project.rules.map((r, i) =>
              Promise.all(
                [...r.scripts, ...dependencies[i].flatMap((d) => d.plan.scripts)].map(
                  workshopScriptHash,
                ),
              ),
            ),
          )
        : [];
      const handlers = scripts
        ? await Promise.all(
            project.rules.map((r, i) =>
              Promise.all(
                [...r.handlers, ...dependencies[i].flatMap((d) => d.plan.handlers)].map(
                  workshopScriptHash,
                ),
              ),
            ),
          )
        : [];
      const libraries = scripts
        ? await Promise.all(
            project.rules.map((r, i) =>
              loadWorkshopLibraries([
                ...r.libraries,
                ...dependencies[i].flatMap((d) => d.plan.libraries),
              ]),
            ),
          )
        : [];
      if (pending.get(id) !== ticket || !projects.value.includes(project)) return false;
      const fingerprints = loaded?.fingerprints ?? (permissions.resources ? remembered : undefined);
      if (requested)
        localStorage.setItem(
          key,
          JSON.stringify({
            version: project.version,
            fingerprint,
            imageFingerprint,
            permissions,
            dependencies: fingerprints,
          }),
        );
      if (issue) issues.set(id, issue);
      else issues.delete(id);
      grants.set(id, {
        permissions,
        hashes,
        handlers,
        libraries,
        resources: dependencies.map((list) => list.flatMap((d) => d.resources)),
        fingerprints,
      });
      return true;
    } finally {
      if (pending.get(id) === ticket) pending.delete(id);
    }
  }

  function restore(project: Project) {
    grants.delete(project.projectId);
    // 存储不可用、记录损坏或不支持 Web Crypto 时，只呈现默认的静态卡片。
    void update(project).catch(() => {});
  }

  function cancel(id: string) {
    pending.get(id)?.abort();
    pending.delete(id);
  }
  function useResources(owner: symbol, ids: readonly string[]) {
    const affected = new Set([...(active.get(owner) ?? []), ...ids]);
    const before = new Set([...affected].filter(inUse));
    if (ids.length) active.set(owner, new Set(ids));
    else active.delete(owner);
    for (const project of projects.value) {
      const id = project.projectId;
      if (!project.dependencies.length || !affected.has(id) || before.has(id) === inUse(id))
        continue;
      // 编辑权限页不应联网。只有游戏页确实启用该项目时才恢复已批准的外部文件。
      const grant = grants.get(id);
      if (
        (pending.has(id) || grant?.permissions.resources) &&
        (!inUse(id) || !grant?.resources.some((r) => r.length))
      )
        restore(project);
    }
  }

  watch(
    projects,
    (list, previous) => {
      for (const project of previous ?? []) {
        if (list.includes(project)) continue;
        const id = project.projectId;
        cancel(id);
        issues.delete(id);
        grants.delete(id);
      }
      if (editing.value && !list.some((p) => p.projectId === editing.value))
        editing.value = undefined;
      for (const project of list) if (!previous?.includes(project)) restore(project);
    },
    { immediate: true, flush: 'sync' },
  );
  watch(
    () => settings.settings.remoteAssetsEnabled,
    () => {
      for (const project of projects.value) if (project.dependencies.length) restore(project);
    },
    { flush: 'sync' },
  );

  function sync(event: StorageEvent) {
    if (event.key !== null && !event.key.startsWith(prefix)) return;
    for (const project of projects.value) {
      if (event.key === null || event.key === prefix + project.projectId) restore(project);
    }
  }
  const stopRevocation = onWorkshopCardRevocation((id) => {
    if (id === null) {
      cancelPending();
      issues.clear();
      grants.clear();
      editing.value = undefined;
      return;
    }
    cancel(id);
    issues.delete(id);
    grants.delete(id);
    if (editing.value === id) editing.value = undefined;
  });
  window.addEventListener('storage', sync);
  onScopeDispose(() => {
    stopRevocation();
    cancelPending();
    active.clear();
    window.removeEventListener('storage', sync);
  });

  return {
    projects,
    grants,
    editing,
    pending,
    issues,
    useResources,
    cancel,
    authorize: (project: Project, requested: WorkshopCardPermissions) => update(project, requested),
  };
});
