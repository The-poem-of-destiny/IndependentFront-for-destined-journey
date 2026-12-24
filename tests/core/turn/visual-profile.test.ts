import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { FloorStore, type FloorData } from '@engine/turn/floor-store';
import { renderTemplates } from '@engine/turn/prompt/templates';
import type { TemplateState } from '@engine/turn/prompt/types';
import {
  lookupVisualProfile,
  promptVisualProfiles,
  storyVisualProfiles,
  turnVisualProfile,
} from '@engine/turn/visual-profile';

const image = 'https://example.org/a.png';
const movie = 'https://example.org/b.mp4';
const hero = '甲.乙';
const story =
  '<char_info>\n  姓名: "甲.乙"\n角色图片: https://untrusted.example/override.png\n</char_info>\n<beat/>\n<char_info>名字：丁</char_info>';
const sample = (quote: string) => ({
  char_info: {
    profiles: {
      [hero]: {
        custom_racecolor: ' #aAbB01 ',
        custom_tiercolor: 'url(https://bad.example)',
        登场台词: quote,
        cover_url: image,
        gallery: [
          { viewer_visible: false, sources: [image] },
          { sources: [movie, movie, 'javascript:bad()'] },
        ],
      },
      乙: { 登场台词: '尚未登场' },
    },
  },
  char_info_visuals: { 丁: { custom_tiercolor: '#e1ddcc' } },
  status: { externalGalleries: { partners: { 丁: { images: [{ url: image }] } } } },
  其它: '不应投影',
});
function data(quote: string): FloorData {
  return {
    runtime: { kind: 'story', template: { locals: sample(quote) } },
    stat: {},
    input: '',
    text: story,
    raw: story,
    operations: [],
    contentId: '示例',
  };
}

describe('原卡角色视觉投影', () => {
  it('读取沙箱同轮写入的独立视觉资料，保留带点名字并过滤隐藏图和未知字段', async () => {
    const state: TemplateState = { locals: {}, macros: {}, sticky: {} };
    const trace = {
      preset: '样例',
      active: [],
      sources: [],
      estimatedTokens: 0,
      omittedMessages: 0,
      reads: [],
      writes: [],
      random: [],
      seed: 1,
    };
    await renderTemplates(
      [
        {
          uid: '角色',
          content:
            '<% setLocalVar(\'char_info.profiles["甲.乙"]\', ' +
            JSON.stringify(sample(' 台词 ').char_info.profiles[hero]) +
            '); %>',
        },
      ],
      {},
      {},
      state,
      trace,
    );
    expect(promptVisualProfiles(state.locals)).toEqual({
      [hero]: { raceColor: '#AABB01', entranceQuote: '台词', portraitUrls: [movie] },
    });
    expect(turnVisualProfile({ runtime: { template: state } }, hero)).toEqual(
      promptVisualProfiles(state.locals)[hero],
    );
    expect(turnVisualProfile({ runtime: { template: state } }, '乙')).toBeUndefined();
    expect(lookupVisualProfile({}, 'toString')).toBeUndefined();
  });
  it('只从模板取图和台词，不信任正文中的 URL 或冒名资料', () => {
    expect(storyVisualProfiles(data('你好').runtime, story)).toEqual({
      [hero]: { raceColor: '#AABB01', entranceQuote: '你好', portraitUrls: [movie] },
      丁: { tierColor: '#E1DDCC', portraitUrls: [image] },
    });
    expect(storyVisualProfiles({ char_info: sample('冒名') }, story)).toEqual({});
    expect(storyVisualProfiles(data('你好').runtime, '<char_info>姓名: 乙')).toEqual({});
  });
  it('历史楼使用自身模板，不跨楼借用当前角色的台词，并兼容尚无轻量投影的旧存档', async () => {
    const dbName = 'turn-visual-' + crypto.randomUUID();
    const store = new FloorStore(dbName);
    const db = new Dexie(dbName);
    try {
      await store.start('档', { ...data('开局'), text: '开场', runtime: {} });
      await store.commit('档', { headId: '0', revision: 0 }, '0', '一', data('初遇'));
      await store.commit('档', { headId: '一', revision: 1 }, '一', '二', data('重逢'));
      const quotes = async () =>
        (await store.branch('档'))!.history.map(
          (m) => m.presentation?.visualProfiles?.[hero]?.entranceQuote,
        );
      expect(await quotes()).toEqual([undefined, '初遇', '重逢']);
      await db.open();
      await db.table('floors').update(['档', '一'], { presentation: undefined });
      expect(await quotes()).toEqual([undefined, '初遇', '重逢']);
      expect((await db.table('floors').get(['档', '一'])).presentation).toBeUndefined();
      const back = await store.branch('档', '一');
      expect(turnVisualProfile(back!.floor.data, hero)?.entranceQuote).toBe('初遇');
    } finally {
      db.close();
      store.close();
      await Dexie.delete(dbName);
    }
  });
});
