import { getActivePackPayload } from '@engine/content/pack-runtime';
import { stripStoryBackgrounds } from '@engine/story/story-backgrounds';
import { filterNsfwText } from '@engine/content/nsfw-filter';
import { floorMemories, floorPlot } from '@engine/turn/floor-context';
import { projectPlotThreadSurface } from '@engine/plot/plot-threads';
import { floorThreads } from '@engine/turn/floor-plot-threads';
import { userLore } from '@engine/turn/prompt/user-lore';
import {
  floorWorkshopSelection,
  missingWorkshopEntries,
  workshopCoreUid,
} from '@engine/turn/creation';
import { workshopBookId, workshopRuleId } from '@engine/workshop/workshop-types';
import { workshopPromptRole } from '@engine/workshop/workshop-regex-map';
import { row } from '@engine/turn/actions/shared';
import type { CardPrompt } from '@engine/turn/prompt/types';
import type { TurnClient } from '@engine/turn/session';
import { useSettingsStore } from '../stores/settings-store';
import { useWorldBookStore } from '../stores/worldbook-store';
import { useWorkshopStore } from '../stores/workshop-store';
import { useBeautifierStore } from '../stores/beautifier-store';
import { buildWorkshopEnableOptions, floorWorkshopProjectIds } from './workshop-enable';
import { selectedWorkshopPrompts } from './workshop-prompts';
import { readPluginInputs } from './plugin-run-signals';
import { memoryLine, recallFloorMemories, recallSettings } from './floor-recall';
import { floorEventOffers } from './floor-events';
import { turnScene } from './turn-overview';

const plain = (value: unknown) => filterNsfwText(JSON.stringify(value)).replace(/</g, '\\u003c');

// 单独构造回调，避免保留本轮组装作用域中的楼层与历史记录。
function workshopAuthorization(checks: (() => boolean)[]) {
  return () => checks.every((check) => check());
}

/** 在选定父楼后读取，预览和同条件重抽不额外调用向量服务。 */
export function floorSupplements(
  card: CardPrompt,
  preview = false,
): NonNullable<TurnClient['supplements']> {
  const settings = useSettingsStore().settings;
  const books = useWorldBookStore();
  const workshop = useWorkshopStore();
  const beautifier = useBeautifierStore();
  return async (parent, input, signal, replay) => {
    const floor = parent.floor;
    const meta = row(floor.data.runtime.meta);
    const creation = parent.history[0]?.data.creation;
    const scene = turnScene(floor.data, filterNsfwText);
    const recentText = [
      ...parent.history
        .filter((entry) => entry.kind === 'story')
        .slice(-2)
        .flatMap((entry) => [
          entry.data.input,
          stripStoryBackgrounds(String(row(parent.notes?.rewrites)[entry.id] ?? entry.data.text)),
        ]),
      input,
    ].join('\n');
    const selected = new Set(creation?.extraEntries.map((e) => e.uid));
    for (const entry of [creation?.core, ...(creation?.characters ?? [])])
      if (entry?.content !== undefined) selected.add(entry.uid);
    const workshopEntries = floorWorkshopSelection(creation, parent.notes);
    const workshopBooks = new Set<string>();
    const workshopPromptRules = [];
    if (workshopEntries.length) {
      await workshop.init();
      const options = buildWorkshopEnableOptions(workshop.projects, books.books);
      for (const id of floorWorkshopProjectIds(options, { workshopEntries })) {
        const book = workshopBookId(id);
        workshopBooks.add(book);
        const prefix = workshopRuleId(id, '');
        for (const rule of beautifier.userRules) {
          if (
            rule.enabled &&
            rule.id.startsWith(prefix) &&
            rule.autoEnable?.worldBookIds?.includes(book) &&
            workshopPromptRole(rule)
          )
            workshopPromptRules.push(rule);
        }
      }
      const installedIds = new Set(workshop.projects.map((project) => project.id));
      const missing = missingWorkshopEntries(creation, parent.notes, installedIds);
      if (missing.missingCore || missing.missingEntries.length) {
        console.warn(
          '[floor-supplements] 当前存档引用了本机未安装的创意工坊扩展，已保留存档引用但不注入正文:',
          {
            missingCore: missing.missingCore?.name,
            missingEntries: missing.missingEntries.map((entry) => entry.name || entry.uid),
          },
        );
      }
    }
    const coreUid = creation?.core && workshopCoreUid(creation.core);
    const workshopCoreName =
      coreUid && workshopBooks.has(coreUid)
        ? workshop.projects.find((project) => workshopBookId(project.id) === coreUid)?.name
        : undefined;
    const extra = userLore(
      books.books,
      getActivePackPayload()?.worldBooks ?? [],
      card,
      { location: scene.location, gameTime: scene.time ?? undefined, recentText },
      selected,
      workshopBooks,
      creation?.dlcEntryUids !== undefined,
    );
    const records = floorMemories(meta, floor.saveId);
    const recall = recallSettings();
    const previous = replay ? replay.selection : undefined;
    const byId = new Map(records.map((record) => [record.id, record]));
    const chosen = previous
      ? previous.memoryIds.flatMap((id) => byId.get(id) ?? [])
      : await recallFloorMemories(
          records,
          input,
          preview || replay ? { count: recall.count, candidates: recall.candidates } : recall,
          signal,
        );
    const matches = chosen.map(memoryLine).filter(Boolean);
    signal.throwIfAborted();
    const events: string[] = [];
    if (Array.isArray(meta.plotEvents)) {
      const plot = floorPlot(meta, floor.saveId, creation, floor.data.stat);
      events.push(
        plain({
          剧情进度: plot.events.map(({ title, status }) => ({ 标题: title, 状态: status })),
        }),
      );
    }
    const ongoing = projectPlotThreadSurface(floorThreads(meta, floor.data.stat));
    if (ongoing.length) events.push(plain({ 已揭示的主线进展: ongoing }));
    const random =
      !card.discussion && (!replay || replay.eventState)
        ? floorEventOffers(
            floor,
            settings.randomEventsFrequency ?? 1,
            replay ? replay.eventState : undefined,
            settings.randomEventsEnabled !== false,
          )
        : undefined;
    if (random?.offer.length) events.push(plain({ 候选事件: random.offer }));
    // 重抽仍需原插件处于启用状态，按已发送的队列读取，不挪用下回合的新告知。
    const source = previous
      ? {
          ...parent,
          notes: {
            ...parent.notes,
            pluginNotes: previous.pluginNotes.map((note) => ({ ...note, floorId: floor.id })),
          },
        }
      : parent;
    const {
      notes,
      contexts,
      selected: pluginNotes = [],
    } = card.discussion
      ? { notes: [], contexts: [], selected: [] }
      : readPluginInputs(floor.saveId, source);
    const pluginVars = row(meta.pluginVariables);
    const pluginNews = row(meta.pluginNews);
    const pluginMapTiles = row(row(meta.mapFacts).tiles);
    const pluginFields = row(meta.pluginFields);
    const pluginStatePayload: Record<string, unknown> = {};
    if (Object.keys(pluginVars).length) pluginStatePayload.插件变量 = pluginVars;
    if (Object.keys(pluginNews).length) pluginStatePayload.插件新闻 = pluginNews;
    if (Object.keys(pluginMapTiles).length) pluginStatePayload.插件地块事实 = pluginMapTiles;
    if (Object.keys(pluginFields).length) pluginStatePayload.插件扩展字段 = pluginFields;
    const pluginState =
      !card.discussion && Object.keys(pluginStatePayload).length
        ? plain(pluginStatePayload)
        : undefined;
    // 重抽由会话校验原背景，不能把当前帧的临时背景混进上一次请求。
    const checks: (() => boolean)[] = [];
    const workshopPrompts =
      !card.discussion && !replay && workshopBooks.size
        ? selectedWorkshopPrompts(floor.saveId, parent.history, workshopBooks, checks).map(
            ({ projectId, text, depth }) => ({
              depth,
              source: workshop.projects.find((p) => p.id === projectId)?.name ?? '工坊',
              text,
            }),
          )
        : [];
    return {
      ...extra,
      ...(workshopPrompts.length
        ? { workshopPrompts, workshopAuthorized: workshopAuthorization(checks) }
        : {}),
      ...(workshopPromptRules.length ? { workshopPromptRules } : {}),
      ...(workshopCoreName ? { workshopCoreName } : {}),
      ...(pluginState ? { pluginState } : {}),
      ...(matches.length ? { memories: [plain({ 记忆: matches })] } : {}),
      ...(random ? { eventState: random.state } : {}),
      events,
      plugins: { notes, contexts },
      ...(!card.discussion && !preview
        ? { selection: { memoryIds: chosen.map((m) => m.id), pluginNotes } }
        : {}),
    };
  };
}
