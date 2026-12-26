import { row, safeKey } from './actions/shared';
import type { FloorData } from './floor-store';

export interface TurnVisualProfile {
  raceColor?: string;
  tierColor?: string;
  entranceQuote?: string;
  portraitUrls?: string[];
}

type Profiles = Record<string, TurnVisualProfile>;

function color(value: unknown) {
  if (typeof value !== 'string') return;
  const trimmed = value.trim();
  return /^#[0-9a-f]{6}$/i.test(trimmed) ? trimmed.toUpperCase() : undefined;
}

function named(source: unknown, name: string) {
  const map = row(source);
  return Object.prototype.hasOwnProperty.call(map, name) ? map[name] : undefined;
}

const BUILDER_MARKER_RE = /<%#\s*char-info-ejs-builder:(start|end)(?::v\d+)?\s*%>/g;
const PROFILE_DECL_RE = /\b(?:const|let|var)\s+profile\s*=\s*/g;

function readBalancedObject(src: string, start: number): string | undefined {
  if (src[start] !== '{') return undefined;
  let depth = 0;
  let quote: string | undefined;
  let escaped = false;
  for (let i = start; i < src.length; i += 1) {
    const ch = src[i];
    if (quote !== undefined) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return undefined;
}

function findBuilderRanges(content: string): Array<[number, number, number, number]> {
  const ranges: Array<[number, number, number, number]> = [];
  const re = new RegExp(BUILDER_MARKER_RE.source, 'g');
  let openStart = -1;
  let innerStart = -1;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    if (match[1] === 'start') {
      openStart = match.index;
      innerStart = match.index + match[0].length;
    } else if (openStart >= 0) {
      ranges.push([openStart, innerStart, match.index, match.index + match[0].length]);
      openStart = -1;
      innerStart = -1;
    }
  }
  return ranges;
}

/** 剥离工坊角色条目中的 `char-info-ejs-builder` 脚本块，避免 JS 源码直喂模型。 */
export function stripBuilderBlocks(content: string): string {
  if (!content.includes('char-info-ejs-builder:')) return content;
  const ranges = findBuilderRanges(content);
  if (!ranges.length) return content;
  let out = '';
  let cursor = 0;
  for (const [start, , , end] of ranges) {
    out += content.slice(cursor, start);
    cursor = end;
  }
  out += content.slice(cursor);
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

function sanitizeBuilderUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : undefined;
}

/** 仅静态解析工坊 `char-info-ejs-builder` 的白名单视觉字段，不执行脚本。 */
export function extractBuilderProfiles(content: string): Record<string, Record<string, unknown>> {
  if (!content.includes('char-info-ejs-builder:')) return {};
  const result: Record<string, Record<string, unknown>> = {};
  for (const [, innerStart, innerEnd] of findBuilderRanges(content)) {
    const block = content.slice(innerStart, innerEnd);
    const re = new RegExp(PROFILE_DECL_RE.source, 'g');
    let match: RegExpExecArray | null;
    while ((match = re.exec(block)) !== null) {
      const json = readBalancedObject(block, match.index + match[0].length);
      if (!json) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(json);
      } catch {
        continue;
      }
      const raw = row(parsed);
      const name = typeof raw.characterName === 'string' ? raw.characterName.trim() : '';
      if (!name || !safeKey(name)) continue;
      const raceColor = color(raw.custom_racecolor ?? raw.raceColor);
      const tierColor = color(raw.custom_tiercolor ?? raw.tierColor);
      const quote = raw.登场台词 ?? raw.entranceQuote;
      const entranceQuote = typeof quote === 'string' ? quote.trim() : '';
      const coverUrl = sanitizeBuilderUrl(raw.cover_url ?? raw.avatarUrl);
      const directUrl = sanitizeBuilderUrl(raw.url);
      const gallery = Array.isArray(raw.gallery)
        ? raw.gallery.flatMap<unknown>((item) => {
            if (typeof item === 'string') {
              const url = sanitizeBuilderUrl(item);
              return url ? [url] : [];
            }
            const entry = row(item);
            if (entry.viewer_visible === false || entry.viewerVisible === false) {
              return [{ viewer_visible: false }];
            }
            const sources = Array.isArray(entry.sources)
              ? entry.sources
                  .map(sanitizeBuilderUrl)
                  .filter((url): url is string => url !== undefined)
              : [];
            const url = sanitizeBuilderUrl(entry.url);
            if (sources.length) return [{ sources }];
            if (url) return [{ url }];
            return [];
          })
        : undefined;
      const entry: Record<string, unknown> = {
        ...(raceColor ? { custom_racecolor: raceColor } : {}),
        ...(tierColor ? { custom_tiercolor: tierColor } : {}),
        ...(entranceQuote ? { 登场台词: entranceQuote } : {}),
        ...(directUrl ? { url: directUrl } : {}),
        ...(coverUrl ? { cover_url: coverUrl } : {}),
        ...(gallery && gallery.length ? { gallery } : {}),
      };
      if (Object.keys(entry).length) result[name] = entry;
    }
  }
  return result;
}

export function lookupVisualProfile(profiles: Profiles | undefined, name: string) {
  return profiles && Object.prototype.hasOwnProperty.call(profiles, name)
    ? profiles[name]
    : undefined;
}

/** 只认沙箱内原卡模板写下的显示资料。正文中的图片、URL 和颜色不会成为视觉配置。 */
function project(locals: unknown, name: string): TurnVisualProfile | undefined {
  if (!safeKey(name)) return;
  const vars = row(locals);
  const info = row(vars.char_info);
  const current = named(info.profiles, name);
  const profile = row(current);
  // 4.3 仍有一部分旧角色将配色、台词与图片分别存在两个路径。
  const legacy = row(
    named(vars.char_info_visuals, name) ?? named(info.visual, name) ?? named(info.visuals, name),
  );
  const raceColor = color(profile.custom_racecolor ?? legacy.custom_racecolor);
  const tierColor = color(profile.custom_tiercolor ?? legacy.custom_tiercolor);
  const quote = profile.登场台词 ?? legacy.登场台词;
  const entranceQuote = typeof quote === 'string' ? quote.trim() : '';
  const urls = new Set<string>();
  const add = (source: unknown) => {
    if (typeof source !== 'string') return;
    const url = source.trim();
    if (/^https?:\/\/\S+$/i.test(url)) urls.add(url);
  };
  add(typeof current === 'string' ? current : profile.url);
  const gallery =
    profile.gallery ?? row(named(row(row(vars.status).externalGalleries).partners, name)).images;
  for (const item of Array.isArray(gallery) ? gallery : []) {
    const image = row(item);
    if (image.viewer_visible === false || image.viewerVisible === false) continue;
    if (Array.isArray(image.sources)) image.sources.forEach(add);
    else add(image.url ?? item);
  }
  // 封面不抢立绘位置，亦不能重新暴露已隐藏的图集项。
  if (!Array.isArray(gallery) || !gallery.length) add(profile.cover_url);
  if (!raceColor && !tierColor && !entranceQuote && !urls.size) return;
  return {
    ...(raceColor ? { raceColor } : {}),
    ...(tierColor ? { tierColor } : {}),
    ...(entranceQuote ? { entranceQuote } : {}),
    ...(urls.size ? { portraitUrls: [...urls] } : {}),
  };
}

export function turnVisualProfile(data: Pick<FloorData, 'runtime'> | undefined, name: string) {
  return project(row(data?.runtime.template).locals, name);
}

/** 首个流式片段前快照本轮模板结果，不向 UI 传递其它 locals 或宏。 */
export function promptVisualProfiles(locals: unknown): Profiles {
  const vars = row(locals);
  const info = row(vars.char_info);
  const maps = [info.profiles, vars.char_info_visuals, info.visual, info.visuals];
  const names = new Set(maps.flatMap((source) => Object.keys(row(source))));
  return Object.fromEntries(
    [...names].flatMap((name) => {
      const profile = project(locals, name);
      return profile ? [[name, profile]] : [];
    }),
  );
}

/** 轻量历史行只留本楼登场的角色，不能拿分支末楼的模板覆盖旧楼。空对象表示该楼已投影。 */
export function storyVisualProfiles(runtime: FloorData['runtime'], text: string): Profiles {
  const entries = new Map<string, TurnVisualProfile>();
  for (const block of text.split(/<char_info\b[^>]*>/i).slice(1)) {
    const end = block.search(/<\/char_info\s*>/i);
    if (end < 0) continue;
    const match = /^[ \t]*(?:姓名|名字|名称)[ \t]*[:：][ \t]*([^\r\n]+)/m.exec(block.slice(0, end));
    if (!match) continue;
    const name = match[1]
      .trim()
      .replace(/^["'](.*)["']$/, '$1')
      .trim();
    const profile = turnVisualProfile({ runtime }, name);
    if (profile) entries.set(name, profile);
  }
  return Object.fromEntries(entries);
}
