/**
 * beautifier.test.ts —— 美化器核心纯函数（autoEnable 解析 + 信号提取）
 *
 * 🔴 2026-08-02 回归防护：`resolveAutoEnable` 三维匹配契约钉死。
 * 注意：**游戏内激活信号按「启用的世界书条目」**（useBeautify 只传 worldBookIds/
 * worldBookEntryUids，不传 characterNames）——角色是否在场不影响规则激活。
 * characterNames 维度仍保留为引擎函数能力（部分角色标签美化规则同时绑了 uid），
 * 但消费方（useBeautify）不依赖它做游戏内判断。
 */
import { describe, it, expect } from 'vitest';
import {
  resolveAutoEnable,
  collectActiveSignalsFromEntries,
  mergeRules,
  processRules,
  getBuiltinRules,
  DIALOGUE_CARD_RULE_ID,
  DIALOGUE_CARD_PATTERN,
  DIALOGUE_CARD_FLAGS,
  plainDialogue,
} from '../../../src/core/story/beautifier';
import type { BeautifierRule } from '../../../src/core/types/types';

function rule(over: Partial<BeautifierRule>): BeautifierRule {
  return {
    id: 'r1',
    name: '测试规则',
    scope: 'maintext',
    pattern: 'x',
    flags: 'g',
    replacement: 'y',
    enabled: false,
    order: 0,
    isBuiltin: true,
    locked: false,
    ...over,
  };
}

// ========== collectActiveSignalsFromEntries ==========

describe('collectActiveSignalsFromEntries', () => {
  it('完整 UID 提取分区，保留命名空间以避免跨来源碰撞', () => {
    const r = collectActiveSignalsFromEntries([
      'fated:system_core/dalian',
      'workshop.demo:creative_workshop/rule',
    ]);
    expect(r.activeEntryUids.has('fated:system_core/dalian')).toBe(true);
    expect(r.activeEntryUids.has('workshop.demo:creative_workshop/rule')).toBe(true);
    expect(r.activeEntryUids.has('placeholder:system_core/dalian')).toBe(false);
    expect(r.activeWorldBookIds.has('system_core')).toBe(true);
    expect(r.activeWorldBookIds.has('creative_workshop')).toBe(true);
  });

  it('非法与旧数字 token 被忽略', () => {
    const r = collectActiveSignalsFromEntries([
      'invalid',
      'system_core:413',
      'fated:system_core/dalian',
    ]);
    expect(r.activeEntryUids.size).toBe(1);
    expect(r.activeEntryUids.has('fated:system_core/dalian')).toBe(true);
  });

  it('空数组 → 空集合', () => {
    const r = collectActiveSignalsFromEntries([]);
    expect(r.activeEntryUids.size).toBe(0);
    expect(r.activeWorldBookIds.size).toBe(0);
  });

  it('P2-11: 支持 workshop:<projectId> 书引用以及自定义/重命名书 ID 进入 activeWorldBookIds', () => {
    const r = collectActiveSignalsFromEntries(
      ['workshop:pure-regex', 'user:world_setting/a'],
      [
        {
          id: 'custom_reassigned_2',
          builtIn: false,
          partition: 'world_setting',
          entries: [{ uid: 'user:world_setting/a', enabled: true } as any],
        },
        {
          id: 'custom_enabled_only',
          builtIn: false,
          partition: 'world_setting',
          entries: [{ uid: 'user:world_setting/b', enabled: true } as any],
        },
      ],
    );
    expect(r.activeWorldBookIds.has('workshop:pure-regex')).toBe(true);
    expect(r.activeWorldBookIds.has('custom_reassigned_2')).toBe(true);
    expect(r.activeWorldBookIds.has('custom_enabled_only')).toBe(true);
  });
});

// ========== resolveAutoEnable 三维匹配 ==========

describe('resolveAutoEnable — worldBookEntryUids 维度', () => {
  it('命中 uid → enabled + locked', () => {
    const r = rule({ autoEnable: { worldBookEntryUids: ['fated:system_core/dalian'] } });
    const [out] = resolveAutoEnable(
      [r],
      new Set(),
      new Set(['fated:system_core/dalian']),
      new Set(),
    );
    expect(out.enabled).toBe(true);
    expect(out.locked).toBe(true);
  });

  it('未命中 → 保持 disabled', () => {
    const r = rule({ autoEnable: { worldBookEntryUids: ['fated:system_core/dalian'] } });
    const [out] = resolveAutoEnable(
      [r],
      new Set(),
      new Set(['placeholder:system_core/dalian']),
      new Set(),
    );
    expect(out.enabled).toBe(false);
  });
});

describe('resolveAutoEnable — characterNames 维度（🔴 修复核心）', () => {
  it('命中角色名 → enabled + locked（如 <dalian> 规则靠妲丽安激活）', () => {
    const r = rule({ autoEnable: { characterNames: ['妲丽安'] } });
    const [out] = resolveAutoEnable([r], new Set(), new Set(), new Set(['妲丽安']));
    expect(out.enabled).toBe(true);
    expect(out.locked).toBe(true);
  });

  it('角色名未在场 → 保持 disabled', () => {
    const r = rule({ autoEnable: { characterNames: ['妲丽安'] } });
    const [out] = resolveAutoEnable([r], new Set(), new Set(), new Set(['艾莉亚']));
    expect(out.enabled).toBe(false);
  });
});

describe('resolveAutoEnable — worldBookIds 维度', () => {
  it('命中世界书 id → enabled + locked', () => {
    const r = rule({ autoEnable: { worldBookIds: ['system_core'] } });
    const [out] = resolveAutoEnable([r], new Set(['system_core']), new Set(), new Set());
    expect(out.enabled).toBe(true);
  });

  it('未命中 → 保持 disabled', () => {
    const r = rule({ autoEnable: { worldBookIds: ['system_core'] } });
    const [out] = resolveAutoEnable([r], new Set(['dlc']), new Set(), new Set());
    expect(out.enabled).toBe(false);
  });
});

describe('resolveAutoEnable — 三维 OR 匹配', () => {
  it('规则同时绑 uid + 角色名，任一命中即激活', () => {
    // 与真实 dalian 规则同构：worldBookEntryUids + characterNames 都有
    const r = rule({
      autoEnable: { worldBookEntryUids: ['fated:system_core/dalian'], characterNames: ['妲丽安'] },
    });
    // 只命中角色名（uid 未命中）也激活
    const [byName] = resolveAutoEnable(
      [r],
      new Set(),
      new Set(['fated:system_core/other']),
      new Set(['妲丽安']),
    );
    expect(byName.enabled).toBe(true);
    // 只命中 uid（角色不在场）也激活
    const [byUid] = resolveAutoEnable(
      [r],
      new Set(),
      new Set(['fated:system_core/dalian']),
      new Set(['艾莉亚']),
    );
    expect(byUid.enabled).toBe(true);
  });

  it('无 autoEnable 的规则不受影响', () => {
    const r = rule({});
    const [out] = resolveAutoEnable([r], new Set(), new Set(), new Set());
    expect(out.enabled).toBe(false);
    expect(out.locked).toBe(false);
  });
});

describe('mergeRules — 手动翻转内置默认状态', () => {
  it('同一份兼容 ID 列表可关闭默认开启规则并开启默认关闭规则', () => {
    const enabledByDefault = rule({ id: 'on', enabled: true });
    const disabledByDefault = rule({ id: 'off', enabled: false });
    const merged = mergeRules(
      [enabledByDefault, disabledByDefault],
      [],
      ['on', 'off'],
      new Set(),
      new Set(),
      new Set(),
    );

    expect(merged.find(({ id }) => id === 'on')?.enabled).toBe(false);
    expect(merged.find(({ id }) => id === 'off')?.enabled).toBe(true);
  });

  it('auto-enabled locked rules cannot be flipped off', () => {
    const preset = rule({
      id: 'auto',
      enabled: false,
      autoEnable: { worldBookEntryUids: ['fated:system_core/dalian'] },
    });
    const [merged] = mergeRules(
      [preset],
      [],
      ['auto'],
      new Set(),
      new Set(['fated:system_core/dalian']),
      new Set(),
    );

    expect(merged).toMatchObject({ enabled: true, locked: true });
  });

  // ===================================================================
  // F15: 文档契约「同名 ID 用户优先」—— 旧实现把同 ID 用户规则静默丢弃、预设原样保留
  // ===================================================================
  it('用户规则同 ID 命中原槽位 → 整条替换预设（非追加、保留槽位顺序）', () => {
    const presetA = rule({ id: 'a', pattern: 'preset-a', order: 1, isBuiltin: true });
    const presetB = rule({ id: 'b', pattern: 'preset-b', order: 2, isBuiltin: true });
    const userA = rule({ id: 'a', pattern: 'user-a', order: 99, isBuiltin: false });

    const merged = mergeRules([presetA, presetB], [userA], [], new Set(), new Set(), new Set());

    expect(merged).toHaveLength(2);
    // 槽位顺序保持：a 仍在 b 之前
    expect(merged.map((r) => r.id)).toEqual(['a', 'b']);
    // 同 ID 项被用户规则替换（pattern 与 isBuiltin 都来自用户）
    expect(merged[0]).toMatchObject({ id: 'a', pattern: 'user-a', isBuiltin: false, order: 99 });
    expect(merged[1]?.id).toBe('b');
  });

  it('独有用户规则仍按用户顺序追加，未触碰的预设原样保留', () => {
    const preset = rule({ id: 'preset', pattern: 'preset-x', isBuiltin: true });
    const userA = rule({ id: 'user-a', pattern: 'ua', isBuiltin: false });
    const userB = rule({ id: 'user-b', pattern: 'ub', isBuiltin: false });

    const merged = mergeRules([preset], [userA, userB], [], new Set(), new Set(), new Set());

    expect(merged.map((r) => r.id)).toEqual(['preset', 'user-a', 'user-b']);
    expect(merged[0]).toMatchObject({ id: 'preset', pattern: 'preset-x', isBuiltin: true });
  });

  it('用户规则重复 ID → 后到覆盖，不产生重复 ID', () => {
    const userA1 = rule({ id: 'u', pattern: 'first', isBuiltin: false });
    const userA2 = rule({ id: 'u', pattern: 'second', isBuiltin: false });

    const merged = mergeRules([], [userA1, userA2], [], new Set(), new Set(), new Set());

    expect(merged).toHaveLength(1);
    expect(merged[0]?.pattern).toBe('second');
  });

  it('locked 预设不可被同 ID 用户规则替换（受保护）', () => {
    const preset = rule({ id: 'sys', pattern: 'preset', isBuiltin: true, locked: true });
    const user = rule({ id: 'sys', pattern: 'user', isBuiltin: false });

    const merged = mergeRules([preset], [user], [], new Set(), new Set(), new Set());

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ id: 'sys', pattern: 'preset', locked: true });
  });

  it('输入对象不被就地修改（返回新鲜对象）', () => {
    const preset = rule({ id: 'p', pattern: 'preset-p', isBuiltin: true });
    const user = rule({ id: 'p', pattern: 'user-p', isBuiltin: false });

    const merged = mergeRules([preset], [user], [], new Set(), new Set(), new Set());

    expect(preset.pattern).toBe('preset-p');
    expect(user.pattern).toBe('user-p');
    expect(merged).toHaveLength(1);
  });

  it('P1-7: 禁止用户规则原位覆盖内置/官方保留规则 ID，且不得借 isBuiltin: true 混入内置规则', () => {
    const dialogue = rule({
      id: DIALOGUE_CARD_RULE_ID,
      pattern: DIALOGUE_CARD_PATTERN,
      isBuiltin: true,
      locked: false,
    });
    const hijack = rule({
      id: DIALOGUE_CARD_RULE_ID,
      pattern: 'evil-override',
      isBuiltin: false,
    });
    const forged = rule({
      id: 'user-forged-builtin',
      pattern: 'forged',
      isBuiltin: true,
    });

    const merged = mergeRules([dialogue], [hijack, forged], [], new Set(), new Set(), new Set());

    expect(merged.find((r) => r.id === DIALOGUE_CARD_RULE_ID)?.pattern).toBe(DIALOGUE_CARD_PATTERN);
    expect(merged.filter((r) => r.id === DIALOGUE_CARD_RULE_ID)).toHaveLength(1);
    expect(merged.find((r) => r.id === 'user-forged-builtin')?.isBuiltin).toBe(false);
  });
});

// ========== processRules ==========

describe('processRules — 原文匹配 + 占位符保护 (2026-08-02 回归)', () => {
  function tagRule(over: Partial<BeautifierRule> = {}): BeautifierRule {
    return rule({
      pattern: '<dalian name="(.*?)" mood="(.*?)">\\s*([\\s\\S]*?)\\s*<\\/dalian>',
      replacement: '<div class="phantom">$1-$2-$3</div>',
      enabled: true,
      ...over,
    });
  }

  it('🔴 回归: 依赖字面尖括号的标签规则必须匹配（先整体 escape 会让它失效）', () => {
    // 2026-08-02: d185286 的 P1-01 在 processRules 开头 escapeHtmlBasic(text)，
    // `<dalian>` 变 `&lt;dalian&gt;` → 22 条规则里 13 条标签规则全部失配。
    const out = processRules('<dalian name="妲丽安" mood="思考"> 你好。 </dalian>', 'maintext', [
      tagRule(),
    ]);
    expect(out).toContain('<div class="phantom">');
    expect(out).toContain('妲丽安-思考-你好。');
    // 原始标签应被消费掉，不再出现
    expect(out).not.toContain('<dalian');
    expect(out).not.toContain('&lt;dalian');
  });

  it('捕获组按原生 JS replace 语义原样代入，交由隔离渲染面承载', () => {
    const r = tagRule();
    const out = processRules('<dalian name="<x>" mood="m"> 文本 </dalian>', 'maintext', [r]);
    expect(out).toContain('<x>');
    expect(out).toContain('<div class="phantom">');
    expect(out).toContain('<x>-m-文本');
  });

  it('🔴 未匹配的原文恶意片段必须被转义成纯文本实体（P1-01 XSS 防线不降级）', () => {
    const out = processRules('<img src=x onerror=alert(1)>', 'maintext', [tagRule()]);
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(out).not.toContain('<img');
  });

  it('正常正文原样保留（无匹配时不被误伤）', () => {
    const out = processRules('夜色渐深。', 'maintext', [tagRule()]);
    expect(out).toBe('夜色渐深。');
  });

  it('对话卡片规则（方括号格式）在原文匹配下正常工作', () => {
    const r = rule({
      pattern: '\\[([^\\]]+)\\](?:\\{([^}]*)\\})?\\("([^"]*)"\\)',
      replacement: '<div class="dialogue-card">$1: $3</div>',
      enabled: true,
    });
    const out = processRules('[妲丽安]{思考}("你来了")', 'maintext', [r]);
    expect(out).toContain('<div class="dialogue-card">');
    expect(out).toContain('妲丽安: 你来了');
  });

  it('多条规则按 order 升序执行（先小 order 后大 order）', () => {
    // 同 pattern 两条规则，先跑的那条消费原文 → 断言低 order 的先执行
    const r1 = rule({ pattern: '危险', replacement: '警示', enabled: true, order: 1 });
    const r2 = rule({ pattern: '危险', replacement: '警告', enabled: true, order: 2 });
    const out = processRules('前方危险！', 'maintext', [r2, r1]); // 传入顺序打乱
    expect(out).toBe('前方警示！'); // order 1 先消费原文，order 2 失配
  });
});

// ========== item_info / task_info 卡片放行 (2026-08-02) ==========

describe('processRules — item_info/task_info 卡片', () => {
  it('🔴 回归: <item_info> 内 HTML 放行渲染（不再转义成 &lt;item_info&gt; 文本）', () => {
    const html = `<item_info>
<div style="background:linear-gradient(135deg,#1a1a2e,#16213e);border-radius:8px;padding:12px;">
<div style="font-weight:bold;color:#7eb3ff;">🎒 初始行囊</div>
<div><b style="color:#b8d4ff;">📜 法师长袍</b> <span style="color:#9acd32;">◆ 优良</span></div>
</div>
</item_info>`;
    const out = processRules(`正文前。\n\n${html}\n\n正文后。`, 'maintext', []);
    // 卡片 HTML 原样渲染（含内联样式），标签不再漏出
    expect(out).toContain('linear-gradient(135deg,#1a1a2e');
    expect(out).toContain('🎒 初始行囊');
    expect(out).toContain('法师长袍');
    expect(out).not.toContain('&lt;item_info&gt;');
    expect(out).not.toContain('</item_info>');
  });

  it('🔴 回归: <task_info> 同样放行', () => {
    const html = `<task_info><div style="color:#fff;">📖 主线委托</div></task_info>`;
    const out = processRules(html, 'maintext', []);
    expect(out).toContain('📖 主线委托');
    expect(out).not.toContain('&lt;task_info&gt;');
  });

  it('保留 <script> 结构，由 UI opaque iframe 隔离执行', () => {
    const html = `<item_info><div>安全内容</div><script>alert(1)</script></item_info>`;
    const out = processRules(html, 'maintext', []);
    expect(out).toContain('安全内容');
    expect(out).toContain('<script>alert(1)</script>');
  });

  it('保留事件属性，由 UI opaque iframe 隔离执行', () => {
    const html = `<item_info><img src=x onerror=alert(1)><div onclick="steal()">卡</div></item_info>`;
    const out = processRules(html, 'maintext', []);
    expect(out).toContain('onerror=alert(1)');
    expect(out).toContain('onclick="steal()"');
    expect(out).toContain('卡');
  });

  it('保留 URL 结构，但不把它放进应用 DOM', () => {
    const html = `<item_info><a href="javascript:alert(1)">点我</a></item_info>`;
    const out = processRules(html, 'maintext', []);
    expect(out).toContain('javascript:alert(1)');
    expect(out).toContain('点我');
  });

  it('未闭合 <item_info>（AI 漏写闭合标签）→ 保持原文转义，不崩溃', () => {
    const out = processRules('<item_info>没闭合的卡片', 'maintext', []);
    // 不崩溃，未匹配原文被转义成纯文本
    expect(typeof out).toBe('string');
    expect(out).toContain('&lt;item_info&gt;');
  });
});

// ========== 对话卡片 pattern ==========

describe('对话卡片 pattern（DIALOGUE_CARD_PATTERN）', () => {
  it('纯文本保留动作和换行，流式尾部只在收到闭合符后补上右引号', () => {
    const text = '[甲]{轻声}("看，\n是他。")\n[乙]("嗯（点头）';
    const expected = '甲（轻声）：「看，\n是他。」\n乙：「嗯（点头）';
    expect(plainDialogue(text, true)).toBe(expected);
    expect(plainDialogue(text + '"', true)).toBe(expected);
    expect(plainDialogue(text + '")', true)).toBe(expected + '」');
    expect(plainDialogue(text + '")')).toBe(expected + '」');
    expect(plainDialogue('![图]("路径") [1]("注释")')).toBe('![图]("路径") [1]("注释")');
  });

  const dialogueRegex = () => new RegExp(DIALOGUE_CARD_PATTERN, DIALOGUE_CARD_FLAGS);

  it('内置规则引用同一组常量', () => {
    const card = getBuiltinRules().find((r) => r.id === DIALOGUE_CARD_RULE_ID);
    expect(card).toBeDefined();
    expect(card?.pattern).toBe(DIALOGUE_CARD_PATTERN);
    expect(card?.flags).toBe(DIALOGUE_CARD_FLAGS);
  });

  const hits: Array<{ text: string; name: string; mood?: string; body: string }> = [
    { text: '[约翰]("你好。")', name: '约翰', body: '你好。' },
    { text: '[约翰](“你好。”)', name: '约翰', body: '你好。' },
    { text: '[约翰]（"你好。"）', name: '约翰', body: '你好。' },
    { text: '[约翰] ("你好")', name: '约翰', body: '你好' },
    { text: '**[约翰]**("你好")', name: '约翰', body: '你好' },
    { text: '[约翰]{愤怒}("你好")', name: '约翰', mood: '愤怒', body: '你好' },
    { text: '[约翰]｛低声｝（「你好」）', name: '约翰', mood: '低声', body: '你好' },
    { text: '［约翰］(『你好』)', name: '约翰', body: '你好' },
    { text: '[灰刃·科尔]("他说"走吧"。")', name: '灰刃·科尔', body: '他说"走吧"。' },
  ];

  it.each(hits)('命中：$text', ({ text, name, mood, body }) => {
    const matches = [...text.matchAll(dialogueRegex())];
    expect(matches).toHaveLength(1);
    const m = matches[0]!;
    // 整段文本是一张卡
    expect(m[0]).toBe(text);
    expect(m[1]).toBe(name);
    expect(m[2]).toBe(mood);
    expect(m[3]).toBe(body);
  });

  const misses = [
    '[链接](http://x)',
    '[约翰]："你好"',
    '【约翰】("你好")',
    '[约\n翰]("你好")',
    '[约翰]\n("你好")',
    '[约翰]("你好\n\n后文没有闭合',
    // CRLF 的空行同样是段落边界
    '[约翰]("你好\r\n\r\n下一段才闭合")',
    '[约翰]("你好\r\n  \r\n下一段才闭合")',
    // Markdown 图片不是对话卡片
    '![图](“说明”)',
    '![约翰]("你好")',
    // 纯数字 / 空白的「名字」是脚注引文
    '[1]("引文")',
    '[ 12 ]("引文")',
    '［３］("引文")',
  ];

  it('CRLF 单换行仍可跨行，名字不吞 \\r', () => {
    const m = [...'[约翰]("第一行\r\n第二行")'.matchAll(dialogueRegex())];
    expect(m).toHaveLength(1);
    expect(m[0]![1]).toBe('约翰');
    expect(m[0]![3]).toBe('第一行\r\n第二行');
  });

  it.each(['\n[诺亚]("好。")', '\n\u3000[诺亚]("好。")', '\r\n  **［诺亚］**｛点头｝（「好。」）'])(
    '遗漏闭合符时保留下一位的独立对白 %j',
    (next) => {
      const matches = [...('[伊芙琳]("断句' + next).matchAll(dialogueRegex())];
      expect(matches).toHaveLength(1);
      expect(matches[0]![1]).toBe('诺亚');
      expect(matches[0]![3]).toBe('好。');
    },
  );

  it('名字里有数字但不全是数字照样命中', () => {
    const m = [...'[卫兵2]("站住")'.matchAll(dialogueRegex())];
    expect(m).toHaveLength(1);
    expect(m[0]![1]).toBe('卫兵2');
  });

  it.each(misses)('不命中：%j', (text) => {
    expect(dialogueRegex().test(text)).toBe(false);
  });

  it('性能护栏：20 万字无匹配文本与未闭合样本都能快速完成', () => {
    const plain = '风吹过荒原，[旧地图]上没有标出这条路。'.repeat(10_000).slice(0, 200_000);
    const unclosed = ('[约翰]("' + '他迟疑了一下，'.repeat(20) + '\n').repeat(1_000);

    for (const text of [plain, unclosed]) {
      const start = performance.now();
      const count = [...text.matchAll(dialogueRegex())].length;
      const elapsed = performance.now() - start;
      expect(count).toBe(0);
      // 护栏只拦灾难性回溯（秒级到分钟级），阈值放宽到 10 秒免得慢 CI 抖红
      expect(elapsed).toBeLessThan(10_000);
    }
  });
});
