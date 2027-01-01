import { describe, expect, it, vi } from 'vitest';
import { composeWorkshopCards, type WorkshopLayer } from '@ui/lib/workshop-composition';

function layer(
  id: string,
  order: number,
  replacement: string,
  pattern = '固定占位',
  projectId = 'a',
): WorkshopLayer {
  return {
    rule: { id, order, replacement, pattern, scope: 'maintext', flags: 'g' },
    card: {
      projectId,
      hashes: [id],
      libraries: ['共同库', id],
      handlers: [id],
      draft: vi.fn(),
      variables: () => id,
      stat: () => id,
      commit: vi.fn(),
      prompt: vi.fn(),
      requestWrite: vi.fn(),
      images: vi.fn(),
    },
    linked: true,
  };
}

describe('已安装模板之间的规则串联', () => {
  const owner = () =>
    layer('主体', 1, '<body><p>$1</p><!--PANEL--><script>show("<!--PANEL-->")</script></body>');
  const slot = () =>
    layer('面板', 2, '<button>展开</button><script>attach()</script>', '<!--PANEL-->');
  const end = () => layer('状态栏', 1, '<body><!--PANEL--><script>draw("panel")</script></body>');
  const extension = () =>
    layer(
      '联动',
      1,
      '$1\n<script type="module">load("$2")</script>',
      '(draw\\("(panel)"\\)<\\/script>)(?=\\s*<\\/body>)',
      'b',
    );
  it('只替换同一作品的真实注释，正文槽位保持数据，脚本中的同名字符串不动', () => {
    const first = owner();
    const second = slot();
    const card = composeWorkshopCards([first, second]).get('主体')!;
    expect(card.replacement).toContain('<p>$1</p><button>展开</button><script>attach()</script>');
    expect(card.replacement).toContain('show("<!--PANEL-->")');
    expect(card.hashes).toEqual(['主体', '面板']);
    expect(card.handlers).toEqual(['主体', '面板']);
    expect(card.libraries).toEqual(['共同库', '主体', '面板']);
    expect(card.variables?.()).toBe('主体');
    const send = vi.fn();
    card.images?.(send);
    expect(first.card.images).toHaveBeenCalledWith(send);
    expect(second.card.images).toHaveBeenCalledWith(send);
    expect(first.rule.replacement).not.toContain('attach()');
  });
  it('不同深度和角色、未授权、次序相反或含捕获的插槽保持单条原义', () => {
    const first = owner();
    for (const alter of [
      (r: WorkshopLayer) => {
        r.rule.maxDepth = 2;
      },
      (r: WorkshopLayer) => {
        r.rule.minDepth = 1;
      },
      (r: WorkshopLayer) => {
        r.rule.target = 'user';
      },
      (r: WorkshopLayer) => {
        r.card.projectId = 'b';
      },
      (r: WorkshopLayer) => {
        r.card.hashes = [];
        r.card.handlers = [];
      },
      (r: WorkshopLayer) => {
        r.rule.order = 0;
      },
      (r: WorkshopLayer) => {
        r.rule.replacement += '$1';
      },
    ]) {
      const next = slot();
      alter(next);
      expect(composeWorkshopCards([first, next]).get('主体')).toBe(first.card);
    }
  });
  it('尾脚本扩展支持不同整段引用而不放宽转义和分组判据', () => {
    for (const marker of ['$0', '{{MATCH}}', '$&', '$$0', '$01']) {
      const a = end(),
        b = extension();
      b.rule.replacement = marker + b.rule.replacement.slice(2);
      const card = composeWorkshopCards([a, b]).get(a.rule.id)!;
      if (marker === '$$0' || marker === '$01') expect(card).toBe(a.card);
      else {
        expect(card.replacement).toContain('globalThis.__workshopCapture("2")');
        expect(card.extensionMatch?.source).toBe('draw("panel")</script>');
      }
    }
  });
  it('两边分别获准后才可追加尾脚本，获准的脚本源码恒定，捕获作为独立数据', () => {
    const a = end(),
      b = extension();
    const card = composeWorkshopCards([a, b]).get('状态栏')!;
    expect(card.hashes).toEqual(['状态栏', '联动']);
    expect(card.extensionMatch?.captures[1]).toBe('panel');
    expect(card.replacement).toContain('globalThis.__workshopCapture("2")');
    expect(card.replacement).not.toContain('load("panel")');
    expect(card.stat).toBe(a.card.stat);
    for (const unlinked of [a, b]) {
      unlinked.linked = false;
      expect(composeWorkshopCards([a, b]).get('状态栏')).toBe(a.card);
      unlinked.linked = true;
    }
    a.rule.replacement = '<p>$1</p>' + a.rule.replacement;
    expect(composeWorkshopCards([a, b]).get('状态栏')).toBe(a.card);
  });
  it('组合顺序不影响权限交集，任何同作品插槽都不能重新引入私有数据或写入', () => {
    const a = end(),
      b = extension(),
      c = slot();
    b.card.stat = undefined;
    for (const layers of [
      [a, b, c],
      [b, a, c],
      [a, c, b],
    ]) {
      const card = composeWorkshopCards(layers).get('状态栏')!;
      expect(card.hashes).toEqual(['状态栏', '面板', '联动']);
      for (const key of [
        'variables',
        'commit',
        'prompt',
        'requestWrite',
        'stat',
        'images',
      ] as const)
        expect(card[key]).toBeUndefined();
    }
  });
});
