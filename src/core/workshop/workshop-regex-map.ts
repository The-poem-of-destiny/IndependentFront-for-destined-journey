/**
 * workshop-regex-map.ts — ST 正则 → BeautifierRule（Phase 1 / P1-1，D16）
 *
 * 存储保留原始模板与作者开关，显示、发送和脚本执行权限分别处理。
 * 不剥 `<script>`、不剥 `<style>`、不改写 `replaceString` 一个字节。
 * 已知后果已确认接受，逐条记入 `droppedNotes` 由 UI 如实展示 —— 见文件末尾
 * `noteKnownConsequences()`。
 *
 * ★ 每条 note 带 `kind`（`dropped` / `degraded` / `sideEffect`）。这不是装饰：
 * 「`placement` 不受支持」与「`<script>` 装上了但不执行」曾经合流成同一个数字，UI 报
 * 「34 项内容未导入」，而那些正则装得好好的。**只有 `dropped` 配叫「未导入」。**
 *
 * 三个**实测**的坑（每一个都曾是「看起来显然」的错误假设）:
 *
 * 1. `findRegex` **有两种形态**。实测 6 条里 2 条是裸 pattern（`<yanling_edits\b...`），
 *    4 条是带定界符的 `/pattern/flags`。把 `/.../g` 整串塞进 `new RegExp()` 会得到一个
 *    真的去匹配斜杠字符的正则 —— 能编译、不报错、永不命中。见 `parseFindRegex()`。
 *
 * 2. `substituteRegex` 是**枚举不是布尔**（实测值 0、1 与 2）。它只在
 *    `findRegex` 含上游宏时改变匹配式；完整公共语料的三个非零条目都不含这种宏，
 *    因而不能把惰性元数据误报成兼容性损失。
 *
 * 3. 捕获与宏在使用时展开。安装原样保留 replacement，避免改动脚本授权依据。
 *
 * 纯度约束: 无 I/O、无 Dexie、无 Vue、无浏览器全局。唯一的「副作用」是
 * `new RegExp()` 试编译，用于把编译不过的规则挡在库外（`processRules()` 对
 * 编译失败是静默跳过的，不挡的话用户会看到一条永远不生效却显示「已启用」的规则）。
 *
 * 设计: docs/planning/2026-07-31-creative-workshop-compat-design.md D16
 */

import type { BeautifierRule, WorkshopNote } from '../types/types';
import type { BeautifierRuleDraft, WorkshopSourceRegex } from './workshop-types';
import {
  WORKSHOP_RULE_GROUP_PREFIX,
  WORKSHOP_RULE_ORDER_BASE,
  workshopBookId,
  workshopNote,
  workshopRuleId,
} from './workshop-types';
import { isWorkshopLoadExtension } from './workshop-replacement';

/** JS 正则合法 flag 字符（含 ES2022 的 `d` 与 ES2024 的 `v`） */
const VALID_REGEX_FLAGS = 'dgimsuvy';

/** 脚本模板仍可在授权的显示层运行。安装、编辑或恢复备份后都不能作为请求替换串。 */
const scriptTemplate =
  /<script\b|<[a-z][^<>]*\s(?:(?:on[\w:-]+|srcdoc)\s*=|(?:href|src|action)\s*=\s*["']?\s*javascript:)/i;

/** 仅在有明确阶段依据时允许改写请求。不能按旧规则的显示方向推断其发送意图。 */
export function workshopPromptRole(rule: BeautifierRule) {
  if (
    rule.workshopTarget !== 'prompt' &&
    rule.workshopStage !== 'source' &&
    rule.workshopStage !== 'both'
  )
    return undefined;
  if (
    scriptTemplate.test(rule.replacement) ||
    isWorkshopLoadExtension(rule.pattern, rule.replacement)
  )
    return undefined;
  if (rule.workshopTarget === 'prompt') return rule.workshopPromptPlacement ?? 'assistant';
  return rule.workshopTarget ?? 'assistant';
}

export interface ParsedFindRegex {
  pattern: string;
  flags: string;
  /** 是否解析出了 `/pattern/flags` 定界形态（供测试与诊断） */
  delimited: boolean;
}

/**
 * 解析 ST 的 `findRegex` —— **两种形态都要吃**（D16 坑 1）。
 *
 * - `/<Vera\s+form="([^"]*)">/g` → `{ pattern: '<Vera\\s+form="([^"]*)">', flags: 'g' }`
 * - `<yanling_edits\b[^>]*>` → `{ pattern: '<yanling_edits\\b[^>]*>', flags: '' }`
 *
 * 定界形态的判定条件（全部满足才算）:
 * 1. 首字符是 `/`
 * 2. 存在一个**未被反斜杠转义**的收尾 `/`，且它不是首字符
 * 3. 收尾 `/` 之后的尾串是合法 flag 且无重复
 *
 * 任何一条不满足 → 当作裸 pattern 原样返回。这条兜底很重要:
 * 一个真的以 `/` 开头的裸 pattern（如 `/api/(\w+)` 这种匹配路径的）不会被误拆。
 *
 * ⚠️ 裸形态**不补 `g`**。ST 自己的 `regexFromString()` 对裸串也是
 * `new RegExp(input)`（无 flag），补 `g` 会让「只替换第一处」变成「替换全部」，
 * 是行为改写而不是兼容。
 */
export function parseFindRegex(findRegex: string): ParsedFindRegex {
  const bare: ParsedFindRegex = { pattern: findRegex, flags: '', delimited: false };
  if (findRegex.length < 2 || findRegex[0] !== '/') return bare;

  // 从右往左找第一个未转义的 `/`
  let close = -1;
  for (let i = findRegex.length - 1; i > 0; i--) {
    if (findRegex[i] !== '/') continue;
    let backslashes = 0;
    for (let j = i - 1; j >= 0 && findRegex[j] === '\\'; j--) backslashes++;
    if (backslashes % 2 === 0) {
      close = i;
      break;
    }
  }
  if (close <= 0) return bare;

  const flags = findRegex.slice(close + 1);
  const seen = new Set<string>();
  for (const ch of flags) {
    if (!VALID_REGEX_FLAGS.includes(ch) || seen.has(ch)) return bare;
    seen.add(ch);
  }

  return { pattern: findRegex.slice(1, close), flags, delimited: true };
}

export interface RegexMapContext {
  projectId: string;
  projectName: string;
  /** 规则 order 起始值，默认 `WORKSHOP_RULE_ORDER_BASE` */
  orderBase?: number;
  /**
   * 本批 `entries[0]` 在**整个项目**里的序号，默认 0。
   *
   * ★ 存在的唯一理由: 本函数是**索引敏感**的 —— 未命名正则兜底成
   * `未命名正则 ${序号+1}`，`order` 也按序号递增。装前检视要拿「按条归属」的
   * notes，只能一条一条单独调用，那时批内序号恒为 0；若不把真实序号传进来，
   * 同一条正则会在装前显示「未命名正则 1」、装后显示「未命名正则 3」，
   * 用户会以为是两条不同的规则出了问题。
   *
   * 整批调用（真正安装那次）不传即可，行为与加这个字段之前完全一致。
   */
  indexBase?: number;
}

export interface RegexMapResult {
  rules: BeautifierRuleDraft[];
  /**
   * 处置记录 —— **必须 loud**，静默截断会让用户以为装全了。
   *
   * ⚠️ 每条带 `kind`（见 `WorkshopNote`）。**别把这一整个数组当「未导入」报数**：
   * 只有 `dropped` 是真丢了；`degraded` / `sideEffect` 那条正则是**装了也启用了**的。
   */
  droppedNotes: WorkshopNote[];
}

/**
 * 记录「原样安装」带来的已知后果（D16 已确认接受，但必须如实告知）。
 *
 * ★ 这些**不是丢弃**：规则装上了、`enabled` 按上游、匹配照常发生。它们描述的是
 * 装上之后会怎么表现，所以一律是 `degraded`（自身渲染不完整）或 `sideEffect`
 * （溢出到规则之外）。把它们混进「未导入」的计数，就是本文件曾经在 UI 上说的谎。
 */
function noteKnownConsequences(name: string, replacement: string, notes: WorkshopNote[]): void {
  if (
    /\b(?:window\s*\.\s*(?:parent|top|opener)|parent\s*\.|top\s*\.\s*document|opener\s*\.)/.test(
      replacement,
    ) ||
    /\b(?:SillyTavern|getContext|getVariables|setVariables|setExtensionPrompt|tavern_events|SlashCommandParser|eventSource)\b/.test(
      replacement,
    )
  ) {
    notes.push(
      workshopNote(
        'degraded',
        `「${name}」依赖父页面或酒馆 API。交互卡片可追加行动草稿，读取状态、写入变量或补充对话背景需另行授权。不能直接操作应用页面或调用模型`,
      ),
    );
  }

  if (/\b(?:sessionStorage|indexedDB)\b/.test(replacement)) {
    notes.push(
      workshopNote(
        'degraded',
        `「${name}」使用受限浏览器存储：sessionStorage 仅在当前隔离框内临时有效，IndexedDB 不可用`,
      ),
    );
  }

  const macros = replacement.match(/\{\{(?!(?:match|user)\}\})[^}]+\}\}/gi);
  if (macros && macros.length > 0) {
    notes.push(
      workshopNote(
        'degraded',
        `「${name}」replacement 含 ${macros.length} 处 {{...}} 宏未受支持，将原样输出`,
      ),
    );
  }
}

/**
 * 逐条记录 ST 侧仍可达、但本 renderer 无对应物的字段（D16）。
 *
 * 只在字段**真的改变当前有效路径**时记 note。`runOnEdit` 在没有消息编辑 UI 时不可达；
 * 非零 `substituteRegex` 在 findRegex 没有宏时也是惰性的，为它们刷屏会淹没真正缺口。
 */
function noteDroppedFields(name: string, entry: WorkshopSourceRegex, notes: WorkshopNote[]): void {
  const drop = (text: string): number => notes.push(workshopNote('dropped', text));

  // substituteRegex 只在 findRegex 本身含宏时改变行为。完整公共语料的三个非零值
  // 都没有 pattern 宏；为不可达分支报「丢弃」会误导用户。
  if (entry.substituteRegex !== 0 && /\{\{[^}]+\}\}/.test(entry.findRegex)) {
    drop(`「${name}」丢弃 substituteRegex=${entry.substituteRegex}：findRegex 宏替换尚未接线`);
  }
  if (entry.trimStrings.length > 0) {
    drop(`「${name}」丢弃 trimStrings（${entry.trimStrings.length} 项）：本引擎无裁剪串环节`);
  }
}

/**
 * ST 正则条目 → 美化规则（D16 字段映射表）。
 *
 * | ST | → BeautifierRule |
 * | --- | --- |
 * | `findRegex` | `pattern` + `flags`（两种形态，见 `parseFindRegex`） |
 * | `replaceString` | `replacement`（**原样**，不转写捕获组、不剥标签） |
 * | `disabled` | `enabled`（取反） |
 * | `scriptName` | `name` |
 * | `markdownOnly` / `promptOnly` | 单勾限定阶段，双勾分别处理显示与发送，均不勾则先处理两者的原文副本 |
 * | `placement` | 1 为用户，2 为助手，同时出现时两侧共用同一条规则 |
 * | `minDepth` / `maxDepth` | `minDepth` / `maxDepth`（零基、含边界） |
 * | — | `isBuiltin: false` · `group: '创意工坊 · <项目名>'` |
 * | — | `autoEnable.worldBookIds: ['workshop:<projectId>']`（装了才启用，卸载即失效） |
 *
 * **整条跳过**的情况:
 * - 没有可支持的消息位置，或试图把脚本模板作为提示词发送
 * - `pattern` 编译失败 —— `processRules()` 对编译失败静默跳过，装进来会显示
 *   「已启用」却永不生效
 */
export function mapWorkshopRegexes(
  entries: WorkshopSourceRegex[],
  ctx: RegexMapContext,
): RegexMapResult {
  const rules: BeautifierRuleDraft[] = [];
  const droppedNotes: WorkshopNote[] = [];
  const orderBase = ctx.orderBase ?? WORKSHOP_RULE_ORDER_BASE;
  const indexBase = ctx.indexBase ?? 0;

  entries.forEach((entry, localIndex) => {
    // 项目内的真实序号：单条调用时靠 indexBase 补回来，整批调用时 indexBase=0
    const index = indexBase + localIndex;
    const name = entry.scriptName.trim() || `未命名正则 ${index + 1}`;

    const { pattern, flags } = parseFindRegex(entry.findRegex);
    if (!pattern) {
      droppedNotes.push(workshopNote('dropped', `「${name}」整条未导入：findRegex 为空`));
      return;
    }
    try {
      new RegExp(pattern, flags);
    } catch {
      droppedNotes.push(
        workshopNote(
          'dropped',
          `「${name}」整条未导入：正则编译失败（${entry.findRegex.slice(0, 40)}…）`,
        ),
      );
      return;
    }

    const user = entry.placement.includes(1);
    const assistant = entry.placement.includes(2);
    if (!user && !assistant) {
      droppedNotes.push(
        workshopNote(
          'dropped',
          `「${name}」整条未导入：placement=[${entry.placement.join(',')}] 不含用户或助手消息`,
        ),
      );
      return;
    }

    const promptOnly = entry.promptOnly && !entry.markdownOnly;
    const stage =
      entry.markdownOnly === entry.promptOnly
        ? entry.markdownOnly
          ? 'both'
          : 'source'
        : undefined;
    const blocked =
      (promptOnly || !!stage) &&
      (scriptTemplate.test(entry.replaceString) ||
        isWorkshopLoadExtension(pattern, entry.replaceString));
    if (blocked) {
      if (promptOnly) {
        droppedNotes.push(workshopNote('dropped', `「${name}」整条未导入：提示词规则不得包含脚本`));
        return;
      }
      droppedNotes.push(
        workshopNote('degraded', `「${name}」模板含脚本，仅用于显示，不改写发给模型的消息`),
      );
    }
    const placement = user ? (assistant ? 'both' : 'user') : undefined;
    rules.push({
      id: workshopRuleId(ctx.projectId, entry.id),
      name,
      scope: 'maintext',
      ...(promptOnly
        ? { workshopTarget: 'prompt', workshopPromptPlacement: placement }
        : placement && { workshopTarget: placement }),
      ...(stage && !blocked && { workshopStage: stage }),
      pattern,
      flags,
      // 捕获与宏仅在使用时展开。
      replacement: entry.replaceString,
      enabled: !entry.disabled,
      order: orderBase + index,
      isBuiltin: false,
      minDepth: entry.minDepth ?? undefined,
      maxDepth: entry.maxDepth ?? undefined,
      autoEnable: { worldBookIds: [workshopBookId(ctx.projectId)] },
      group: `${WORKSHOP_RULE_GROUP_PREFIX}${ctx.projectName}`,
    });

    noteDroppedFields(name, entry, droppedNotes);
    noteKnownConsequences(name, entry.replaceString, droppedNotes);
  });

  return { rules, droppedNotes };
}
