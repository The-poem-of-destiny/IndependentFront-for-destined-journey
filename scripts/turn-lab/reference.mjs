// 仅处理通过固定摘要的离线样本。不要在此添加通用外链加载器。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';

const hashes = {
  card: '5703fe02373dbea1db20fe9f930dd5ee4a2a9b2641b417c7307ea866848eb9cf',
  schema: '894af1bdea35a379fa99136ff38639277495639e514c91615315d092babdf816',
  automation: '7b253935330f04939b61fd9db6e06967c4620a18d4886c878eaa0e2bbd96bcd6',
};
// 只还原旧存档标识。字段顺序属于已保存的 JSON 摘要，不再加载旧预设。
const legacyHashes = {
  card: hashes.card,
  preset: '83ca29e4d2c8f08ccb26ca4e4fed945a63b4f855fa71f55dce16e327c684ff8a',
  schema: hashes.schema,
  automation: hashes.automation,
};
const digest = (b) => createHash('sha256').update(b).digest('hex');
export function presetCatalogPath() {
  return resolve(
    process.env.POEM_CONTENT_DIR || '../fated_poem_independent_assets/data',
    'defaults/turn-presets.json',
  );
}
function readLabPreset() {
  const data = JSON.parse(readFileSync(presetCatalogPath(), 'utf8'));
  const item = data?.items?.find((p) => p.id === data.defaultId);
  if (!item || (item.adapter === 'plugin' && item.plugin?.apiVersion !== 1))
    throw new Error('离线对照需要可用的默认原卡预设');
  const actual = digest(JSON.stringify([item.preset, item.adapter, item.plugin]));
  if (process.env.POD_PRESET_HASH && process.env.POD_PRESET_HASH !== actual)
    throw new Error('预设或插件与指定参考摘要不同');
  return item;
}
function checked(dir, name, key) {
  const b = readFileSync(resolve(dir, name));
  if (digest(b) !== hashes[key]) throw new Error(name + ' 摘要不匹配，请重新审查参考版本');
  return b;
}

function readCard(b) {
  const cards = {};
  for (let i = 8; i + 12 <= b.length;) {
    const n = b.readUInt32BE(i);
    if (b.toString('ascii', i + 4, i + 8) === 'tEXt') {
      const [key, text] = b.toString('utf8', i + 8, i + 8 + n).split('\0');
      if (key === 'chara' || key === 'ccv3')
        cards[key] = JSON.parse(Buffer.from(text, 'base64').toString()).data;
    }
    i += n + 12;
  }
  if (!cards.ccv3 || JSON.stringify(cards.chara) !== JSON.stringify(cards.ccv3))
    throw new Error('卡片数据不一致');
  return cards.ccv3;
}

export function reference({ lab = false } = {}) {
  const ref = process.env.POD_REFERENCE_DIR || '../../POD-Reference';
  const cache = process.env.POD_RULES_DIR || '../turn-data/rules';
  const card = readCard(checked(ref, 'v4.3_character card.png', 'card'));
  // 仅隔离回放固定预设。游戏在读档时按当前内容来源解析。
  const preset = lab ? readLabPreset() : null;
  const presetHash =
    preset && digest(JSON.stringify([preset.preset, preset.adapter, preset.plugin]));
  const schema = checked(cache, 'schema-1.9.26.js', 'schema').toString();
  const automation = checked(cache, 'automation-3.4.6.js', 'automation').toString();
  const entries = card.character_book.entries;
  const entry = (id) => entries.find((e) => e.id === id);
  const initial = parse(entry(547082).content);
  const opening = card.alternate_greetings[1];
  const plan = {
    version: card.character_version,
    hashes: lab ? { ...hashes, preset: presetHash } : hashes,
    ...(lab
      ? { presetId: preset.id, model: process.env.POD_TURN_MODEL || 'gemini-3.8-flash', seed: 125 }
      : {}),
    openingIndex: 1,
    enabled: [567846, 796045, 827154],
    disabled: [282568, 156640],
    projection: 482950,
    init: 547082,
    entries: entries.length,
    adapter: lab ? 4 : 3,
  };
  // 地理加载器只抽取数据字面量，不运行卡内脚本。原文件和酒馆配置均不写入。
  const loader = card.extensions.tavern_helper.scripts.find((s) =>
    s.content.includes('const VARIABLE = "runtime_geo_compact_data"'),
  );
  const geo = JSON.parse(
    loader.content.split('const data = ')[1].split(';\n  insertOrAssignVariables')[0],
  );
  const clean = (text = '') => text.replace(/\r\n?/g, '\n');
  const profile = Object.fromEntries(
    ['description', 'personality', 'scenario']
      .filter((k) => typeof card[k] === 'string' && card[k].trim())
      .map((k) => [k, clean(card[k])]),
  );
  const prompt = {
    ...(Object.keys(profile).length ? { profile } : {}),
    user: '旅人',
    character: card.name,
    preset: '',
    context: 2000000,
    sampling: {
      temperature: 1,
      topP: 1,
      maxTokens: 2048,
      frequencyPenalty: 0,
      presencePenalty: 0,
    },
    blocks: [],
    lore: entries
      .filter((e) => !plan.disabled.includes(e.id) && (e.enabled || plan.enabled.includes(e.id)))
      .map((e) => {
        const x = e.extensions;
        if (
          ![0, 1, 4].includes(x.position) ||
          x.role !== 0 ||
          x.probability !== 100 ||
          x.delay ||
          x.cooldown ||
          x.group ||
          x.scan_depth ||
          x.delay_until_recursion ||
          x.triggers?.length ||
          ![0, 3].includes(x.selectiveLogic)
        )
          throw new Error('世界书条目含未适配规则 ' + e.id);
        return {
          id: e.id,
          order: e.insertion_order,
          constant: !!e.constant,
          keys: e.keys,
          secondary: e.selective ? e.secondary_keys : [],
          all: x.selectiveLogic === 3,
          position: x.position,
          depth: x.depth,
          sticky: x.sticky ?? 0,
          exclude: x.exclude_recursion,
          prevent: x.prevent_recursion,
          content: clean(e.content),
        };
      }),
    regex: card.extensions.regex_scripts
      .filter((r) => r.promptOnly && !r.disabled)
      .map((r) => {
        if (
          r.placement.join() !== '2' ||
          r.minDepth != null ||
          r.maxDepth != null ||
          r.replaceString
        )
          throw new Error('模型历史正则发生变化');
        return r.findRegex;
      }),
    projection: plan.projection,
  };
  const sample = {
    initial,
    opening,
    plan,
    geo,
    prompt,
    contentId: digest(JSON.stringify(plan)),
    compatibleIds: lab ? [] : [digest(JSON.stringify({ ...plan, hashes: legacyHashes }))],
    presetFromPack: !lab,
  };
  // 锁定的两个 ES 模块仅保留 Schema 定义和规则函数，不执行注册、网络导入或页面代码。
  const definitions = schema.slice(schema.indexOf('const t=z'), schema.lastIndexOf('$('));
  const rules = automation.slice(
    automation.indexOf('var e,r,'),
    automation.lastIndexOf(',Nt=async'),
  );
  if (!definitions.startsWith('const t=z') || !rules.startsWith('var e,r,') || !rules.endsWith('}'))
    throw new Error('规则入口已变化');
  const rulesSource = [
    "import * as z from 'zod'; import _ from 'lodash';",
    'export const normalize = (()=>{' + definitions + ' return value=>k.parse(value)})();',
    'export function afterUpdate(host){',
    'const {getLastMessageId,getVariables,insertVariables,insertOrAssignVariables,deleteVariable,uninjectPrompts,injectPrompts,toastr}=host;',
    'const t=structuredClone;',
    rules.replaceAll('Math.random()', 'host.random()'),
    ';return {update:gt,inject:vt}}',
  ].join('\n');
  const moduleSource = [
    rulesSource,
    // 仅在本机入口标记原卡自带的 DLC，避免重命名或已移除的旧条目绕过新档选择。
    'export const pinnedDlcIds = ' +
      JSON.stringify(
        entries.filter((entry) => entry.comment?.startsWith('[DLC]')).map((entry) => entry.id),
      ) +
      ';',
    'export const sample = JSON.parse(' + JSON.stringify(JSON.stringify(sample)) + ');',
    'export const labPreset = JSON.parse(' + JSON.stringify(JSON.stringify(preset)) + ');',
  ].join('\n');
  return { sample, rulesSource, moduleSource };
}
