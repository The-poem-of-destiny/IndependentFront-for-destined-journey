/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import type { BeautifierRule } from '@engine/types/types';
import { compileBeautifierSegments } from '@engine/story/beautifier';
import { CUSTOM_START_GREETING } from '@engine/turn/creation';
import { workshopRuleId } from '@engine/workshop/workshop-types';
import {
  workshopPage,
  statusPageMarker,
  creationPagePattern,
  currentWorkshopPage,
} from '@ui/lib/workshop-pages';
import { composeWorkshopCards, type WorkshopLayer } from '@ui/lib/workshop-composition';
import { floorRenderableRules } from '@ui/composables/useBeautify';
import { turnChatMessages, type TurnChatBinding } from '@ui/lib/turn-chat';
import { workshopTemplate } from '@ui/lib/workshop-template';
import { workshopDependencyUrls } from '@ui/lib/workshop-dependencies';
import { combinePageRecords } from '@ui/lib/workshop-page-records';
import { narrativeParts } from '@ui/lib/narrative-parts';
import { novelLines } from '@ui/lib/novel-pages';
import {
  createStagePlayback,
  deriveStagePlayback,
  stepStagePlayback,
} from '@ui/lib/stage-playback';

const url = 'https://assets.example.org/v3/status/index.html';
const source = (location: string) =>
  "<body>\n<script>\n$('body').load('" + location + "')\n</script>\n</body>";
function rule(name: string, patch: Partial<BeautifierRule> = {}): BeautifierRule {
  return {
    id: workshopRuleId(name, 'panel'),
    name,
    enabled: true,
    isBuiltin: false,
    order: 1,
    scope: 'maintext',
    flags: '',
    pattern: "\\.load\\('([^']+)'\\)",
    replacement: ".load('$1', function(){ paint('固定'); })",
    maxDepth: 2,
    ...patch,
  };
}
function entry(name = '入口', location = url) {
  return rule(name, {
    pattern: source(location).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'),
    replacement: source(location),
  });
}
function layer(r: BeautifierRule, projectId = r.name): WorkshopLayer & { rule: BeautifierRule } {
  const deps = workshopDependencyUrls(r.replacement);
  return {
    rule: r,
    linked: true,
    card: {
      projectId,
      page: workshopPage(r, deps),
      hashes: [r.name],
      variables: () => r.name,
      stat: () => '{}',
      records: () => [],
      resources: deps.map((url) => ({ kind: 'html', url, source: '<p>正文</p>' })),
    },
  };
}
function render(rules: BeautifierRule[], layers = rules.map((r) => layer(r))) {
  const cards = composeWorkshopCards(layers);
  const active = new Set([...cards].filter(([, c]) => c.hashes.length).map(([id]) => id));
  const projected = floorRenderableRules(rules, active, cards);
  const hits = (text: string, depth = 0) =>
    compileBeautifierSegments(text, 'maintext', projected, {
      depth,
      escapeCaptures: active,
      protectTags: true,
    }).filter((s) => s.kind === 'match');
  return { cards, projected, hits };
}

describe('旧页面的固定载入协议', () => {
  it('只接受完整原卡调用与已获准的同一入口，原文不得充当加载器', () => {
    const r = entry();
    const input = layer(r);
    expect(input.card.page).toEqual({ kind: 'entry', url, pattern: statusPageMarker, maxDepth: 2 });
    const { hits } = render([r], [input]);
    expect(hits(statusPageMarker, 2)[0].ruleId).toBe(r.id);
    expect(hits(statusPageMarker, 3)).toEqual([]);
    expect(hits(source(url))).toEqual([]);
    expect(hits(source('https://elsewhere.example.org/index.html'))).toEqual([]);
    input.card.resources = [];
    expect(render([r], [input]).projected).toEqual([]);
    expect(workshopPage(r, [url.replace('v3', 'v4')])).toBeUndefined();
    expect(workshopPage({ ...r, workshopTarget: 'user' }, [url])).toBeUndefined();
    expect(workshopPage({ ...r, pattern: '[load' }, [url])).toBeUndefined();
  });
  it('开局只在原始角色创建行按可见内容和深度展示，保留摘要和原始数据', () => {
    const r = entry('开局', url.replace('status', 'custom_start'));
    const { cards, projected, hits } = render([r]);
    expect(projected[0]).toMatchObject({ pattern: creationPagePattern, maxDepth: 1 });
    const history = [
      {
        id: 'start',
        saveId: 's',
        parentId: null,
        kind: 'opening',
        data: {
          raw: CUSTOM_START_GREETING,
          text: '角色摘要',
          input: '',
          contentId: 'demo',
          creation: {},
        },
      },
    ] as TurnChatBinding['history'];
    const display = (rules = projected, text = '角色摘要', edit?: Record<string, string>) =>
      currentWorkshopPage(history, rules, cards, () => text, edit);
    expect(
      turnChatMessages(history, (s) => s ?? '', undefined, undefined, projected)[0].content,
    ).toBe('角色摘要');
    expect(display()?.matches[0].source).toBe(CUSTOM_START_GREETING);
    expect(hits(CUSTOM_START_GREETING, 1)).toHaveLength(1);
    expect(hits(CUSTOM_START_GREETING, 2)).toHaveLength(0);
    expect(display([])).toBeUndefined();
    expect(display(projected, '已过滤')).toBeUndefined();
    expect(display(projected, '角色摘要', { start: '改写' })).toBeUndefined();
    expect(history[0].data.text).toBe('角色摘要');
    history[0].data.raw = '被编辑的开局';
    expect(display()).toBeUndefined();
  });
  it('无旧标记时仅在最新已采纳楼提供页面，不能重复、触发普通正则或混入原文', () => {
    const first = rule('外观', { pattern: statusPageMarker, replacement: '<p>普通</p>' });
    const ext = rule('追加');
    const { cards, projected } = render([first, ext]);
    const story = {
      id: 'a',
      kind: 'story',
      data: { text: '正文', raw: '<gametxt>正文</gametxt>' },
    };
    const history = [
      story,
      { id: 'b', kind: 'local', data: { text: '操作' } },
    ] as TurnChatBinding['history'];
    const now = () => currentWorkshopPage(history, projected, cards, (s) => s);
    expect(now()?.matches.map((m) => m.ruleId)).toEqual([ext.id]);
    expect(now()?.id).toBe('a');
    expect(story.data.raw).toBe('<gametxt>正文</gametxt>');
    const settlement = '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
    story.data.raw += statusPageMarker + settlement;
    expect(
      turnChatMessages(history, (x) => x ?? '', undefined, undefined, projected).find(
        (line) => line.id === 'a',
      )?.content,
    ).toContain(statusPageMarker);
    expect(now()).toBeUndefined();
    for (const hidden of [
      '<!--' +
        statusPageMarker +
        '--><gametxt>正文</gametxt><summary>' +
        statusPageMarker +
        '</summary><options>' +
        statusPageMarker +
        '</options>',
      '<gametxt>正文</gametxt><StatusPlaceHolderImpl />',
      '<gametxt>正文</gametxt><statusplaceholderimpl/>',
    ]) {
      story.data.raw = hidden + settlement;
      expect(now()?.matches.map((m) => m.ruleId)).toEqual([ext.id]);
    }
    story.data.raw = '<gametxt>正文</gametxt>';
    cards.delete(ext.id);
    expect(now()).toBeUndefined();
  });
  it('保留加载完成回调及后继语句，只编译批准后的固定脚本', () => {
    const a = rule('甲');
    const b = rule('乙', {
      flags: 'g',
      pattern: "(\\.load\\('([^']+)'\\))",
      replacement: '$1;(function(){renderList()})();',
    });
    const { hits } = render([a, b]);
    const both = hits(statusPageMarker);
    expect(both.map((h) => h.ruleId)).toEqual([a.id, b.id]);
    expect(both[0].replacement).toContain('paint(');
    expect(both[1].replacement).toContain('renderList()');
    for (const h of both) {
      expect(h.replacement).not.toContain(statusPageMarker);
      expect(h.replacement).not.toContain('workshop:status');
      expect(workshopTemplate(h.replacement).scripts).toHaveLength(1);
    }
    expect(floorRenderableRules([a, b])).toEqual([]);
    for (const replacement of [
      ".load('else', function(){})",
      ".load('$1',readValue())",
      ".load('$1')",
      ".load('$1');</script><script>unsafe()</script>",
    ])
      expect(workshopPage({ ...a, replacement }, [])).toBeUndefined();
  });
  it('同时授权才跨作品挂载，撤权、单独编辑以及不同有效深度保留独立入口', () => {
    const host = entry(),
      ext = rule('扩展');
    const h = layer(host),
      e = layer(ext);
    const { cards, hits } = render([host, ext], [h, e]);
    expect(hits(statusPageMarker)).toHaveLength(1);
    expect(cards.get(host.id)?.hashes).toEqual(['入口', '扩展']);
    expect(cards.get(host.id)?.replacement).toContain('__workshopPageReady');
    expect(cards.get(host.id)?.variables).toBeUndefined();
    e.linked = false;
    expect(render([host, ext], [h, e]).hits(statusPageMarker)).toHaveLength(2);
    e.linked = true;
    e.independent = true;
    e.card.projectId = h.card.projectId;
    expect(render([host, ext], [h, e]).hits(statusPageMarker)).toHaveLength(2);
    e.independent = false;
    host.maxDepth = 0;
    const split = render([host, ext], [h, e]);
    expect(split.hits(statusPageMarker)).toHaveLength(2);
    expect(split.hits(statusPageMarker, 1).map((x) => x.ruleId)).toEqual([ext.id]);
    e.card.hashes = [];
    expect(render([host, ext], [h, e]).hits(statusPageMarker, 1)).toHaveLength(0);
  });
  it.each(['', 'g', 'gi'])('直连状态页保留作者标志 %j，未授权联动与独立编辑各显示一次', (flags) => {
    const host = rule('主页', { pattern: statusPageMarker, flags, replacement: source(url) });
    const detached = rule('未联动');
    const editor = rule('编辑');
    const attached = rule('已联动');
    const layers = [
      layer(host),
      { ...layer(detached), linked: false },
      { ...layer(editor), independent: true },
      layer(attached),
    ];
    for (const ordered of [layers, [...layers].reverse()]) {
      const { cards, projected, hits } = render(
        ordered.map((l) => l.rule),
        ordered,
      );
      const extras = ordered
        .filter((l) => l.rule === detached || l.rule === editor)
        .map((l) => l.rule.id);
      const expected = [host.id, ...extras];
      expect(cards.get(host.id)?.hashes).toEqual([host.name, attached.name]);
      expect(projected.find((r) => r.id === host.id)?.flags).toBe(flags);
      expect(hits(statusPageMarker).map((m) => m.ruleId)).toEqual(expected);
      expect(hits(statusPageMarker + statusPageMarker).map((m) => m.ruleId)).toEqual(
        flags ? [...expected, host.id] : expected,
      );
      expect(hits(statusPageMarker, 3)).toEqual([]);
      const story = {
        id: 'a',
        kind: 'story',
        data: { text: '正文', raw: '<gametxt>正文</gametxt>' },
      };
      const current = () =>
        currentWorkshopPage([story] as TurnChatBinding['history'], projected, cards, (s) => s);
      expect(current()?.matches.map((m) => m.ruleId)).toEqual(expected);
      story.data.raw +=
        statusPageMarker + '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
      expect(current()).toBeUndefined();
      story.data.raw = story.data.raw.replace(statusPageMarker, statusPageMarker.toLowerCase());
      const inline = hits(statusPageMarker.toLowerCase()).map((m) => m.ruleId);
      expect(inline).toEqual(flags.includes('i') ? [host.id] : []);
      expect([...inline, ...(current()?.matches.map((m) => m.ruleId) ?? [])]).toEqual(expected);
    }
  });
  it('插画隔开的正文各自匹配主页，独立扩展只在本次渲染的首次命中出现', () => {
    const host = rule('主页', { pattern: statusPageMarker, flags: 'g', replacement: source(url) });
    const editor = rule('编辑');
    const { projected } = render(
      [editor, host],
      [{ ...layer(editor), independent: true }, layer(host)],
    );
    const parts = () =>
      narrativeParts({
        text: statusPageMarker + '<scene_image>插画</scene_image>' + statusPageMarker,
        floor: true,
        streaming: false,
        depth: 0,
        rules: projected,
      }).flatMap((p) =>
        p.kind === 'prose' ? p.segments.flatMap((s) => (s.kind === 'match' ? [s.ruleId] : [])) : [],
      );
    expect(parts()).toEqual([host.id, editor.id, host.id]);
    expect(parts()).toEqual([host.id, editor.id, host.id]);
  });
  it('视觉小说按整条消息去重独立入口，重新阅读和后续消息仍可各显示一次', () => {
    const host = rule('主页', { pattern: statusPageMarker, flags: 'g', replacement: source(url) });
    const editor = rule('编辑');
    const { projected } = render(
      [editor, host],
      [{ ...layer(editor), independent: true }, layer(host)],
    );
    const first = statusPageMarker + '前'.repeat(30) + '\n\n';
    const content = first + statusPageMarker;
    const state = createStagePlayback({
      content,
      breaks: [first.length],
      enters: [],
      closed: true,
    });
    const view = deriveStagePlayback(stepStagePlayback(state, { type: 'advance' }));
    expect(view.revealedCount).toBe(2);
    const read = (id: string) =>
      novelLines(
        {
          id,
          saveId: 's',
          content,
          depth: 0,
          view,
          draft: false,
          streaming: false,
          handoff: false,
        },
        projected,
        () => false,
      ).flatMap(({ rich }) =>
        rich?.kind === 'prose'
          ? rich.segments.flatMap((s) => (s.kind === 'match' ? [s.ruleId] : []))
          : [],
      );
    for (const id of ['m1', 'm1', 'm2']) expect(read(id)).toEqual([host.id, editor.id, host.id]);
  });
  it('合帧只能交付双方都允许的历史和主页自己的图片，不能叠加历史额度', () => {
    const h = layer(entry()),
      e = layer(rule('扩展'));
    const r = { messageId: 0, source: '正文', html: '<p>正文</p>' };
    e.card.records = () => [r];
    h.card.imageUrls = ['主页图片'];
    e.card.imageUrls = ['其他图片'];
    const merged = () => composeWorkshopCards([h, e]).get(h.rule.id)!;
    expect(merged().records?.('0')).toEqual([r]);
    expect(merged().imageUrls).toEqual(['主页图片']);
    h.card.records = undefined;
    expect(merged().records).toBeUndefined();
    const list = Array.from({ length: 24 }, (_, i) => ({ ...r, messageId: i }));
    const result = combinePageRecords(list, [r, { ...r, messageId: 24 }]);
    expect(result.map((x) => x.messageId)).toEqual(list.map((x) => x.messageId + 1));
    expect(combinePageRecords([r, r], [{ ...r, html: 'x'.repeat(262144) }])).toEqual([r]);
  });
});
